/**
 * The church's public page: announcements, upcoming events, giving details, a visitor card
 * and event sign-up. No sign-in. Only things marked public are shown, and forms are rate-limited.
 */
import { z } from 'zod';
import { tidyPhone } from '../../shared/model.js';
import { audit } from '../audit.js';
import type { Db } from '../db.js';
import { tx } from '../db.js';
import { fail, route, type Ctx } from '../http.js';
import { addAttendee } from './events.js';
import { insertPerson } from './people.js';

const pub = { auth: 'public' as const, maxBody: 20_000 };
const text = (max = 200) => z.string().trim().max(max);
const opt = <T extends z.ZodType>(s: T) => s.nullish();

async function limit(q: Db, bucket: string, max: number) {
  const [r] = await q.query<{ count: number }>(
    `INSERT INTO rate_limits (bucket, minute, count) VALUES ($1, date_trunc('minute', now()), 1)
     ON CONFLICT (bucket, minute) DO UPDATE SET count = rate_limits.count + 1 RETURNING count`,
    [bucket],
  );
  if (r.count === 1) await q.query(`DELETE FROM rate_limits WHERE minute < now() - interval '1 hour'`);
  if (r.count > max) fail(429, 'Too many tries. Please wait a minute.');
}

async function publicSettings(q: Db) {
  const rows = await q.query<{ key: string; value: Record<string, unknown> }>(`SELECT key, value FROM settings WHERE key IN ('church', 'public_page')`);
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return { church: (s.church ?? {}) as Record<string, unknown>, page: (s.public_page ?? {}) as Record<string, unknown> };
}

route('GET', '/api/public', async (ctx) => {
  const { church, page } = await publicSettings(ctx.q);
  const base = { church: { name: church.name, short_name: church.short_name } };
  if (!page.enabled) return { ...base, enabled: false };
  const [announcements, events] = await Promise.all([
    page.show_announcements !== false
      ? ctx.q.query(`SELECT id, title, body, publish_from::text FROM announcements WHERE public AND publish_from <= current_date AND (publish_until IS NULL OR publish_until >= current_date) ORDER BY pinned DESC, publish_from DESC LIMIT 10`)
      : [],
    page.show_events !== false
      ? ctx.q.query(
          `SELECT title, kind, starts_at, ends_at, location, description, slug, registration_open,
             (capacity IS NOT NULL AND (SELECT count(*) FROM event_attendees a WHERE a.event_id = e.id AND a.registered) >= capacity) AS full
           FROM events e WHERE public AND starts_at >= current_date ORDER BY starts_at LIMIT 12`,
        )
      : [],
  ]);
  return {
    enabled: true,
    church: {
      name: church.name, short_name: church.short_name, address: church.address, digital_address: church.digital_address, phone: church.phone,
      email: church.email, website: church.website, map_url: church.map_url, service_times: church.service_times ?? [],
    },
    welcome: page.welcome ?? '',
    giving: page.giving ?? [],
    visitor_form: page.visitor_form !== false,
    announcements,
    events,
  };
}, pub);

route('GET', '/api/public/events/:slug', async (ctx) => {
  const { page } = await publicSettings(ctx.q);
  const [e] = await ctx.q.query(
    `SELECT title, kind, starts_at, ends_at, location, description, slug, registration_open, registration_fields,
       (capacity IS NOT NULL AND (SELECT count(*) FROM event_attendees a WHERE a.event_id = e.id AND a.registered) >= capacity) AS full
     FROM events e WHERE slug = $1 AND (public OR registration_open)`,
    [ctx.params.slug],
  );
  if (!e) fail(404, 'Event not found');
  return { event: e, church: (await publicSettings(ctx.q)).church.name, pageEnabled: !!page.enabled };
}, pub);

route('POST', '/api/public/events/:slug/register', async (ctx) => {
  await limit(ctx.q, `reg:${ctx.ip}`, 6);
  const b = await ctx.body(
    z.object({
      name: text(160).min(2, 'Please give your name'),
      phone: text(40).min(9, 'Please give a phone number'),
      email: opt(z.union([z.email(), z.literal('')])),
      answers: z.record(z.string().max(40), z.union([text(500), z.number(), z.boolean(), z.null()])).default({}),
      website: opt(z.string().max(0)), // honeypot: people never fill this in
    }),
  );
  const phone = tidyPhone(b.phone);
  if (!phone) fail(400, 'That phone number doesn’t look right.');
  return tx(async (q) => {
    const [e] = await q.query<{ id: string; title: string; capacity: number | null; registration_fields: { key: string; required?: boolean; label: string }[]; registration_open: boolean; starts_at: Date }>(
      `SELECT id, title, capacity, registration_fields, registration_open, starts_at FROM events WHERE slug = $1 FOR UPDATE`,
      [ctx.params.slug],
    );
    if (!e || !e.registration_open) fail(404, 'Registration for this event is closed.');
    if (new Date(e.starts_at).getTime() < Date.now() - 864e5) fail(400, 'This event has passed.');
    for (const f of e.registration_fields ?? []) if (f.required && (b.answers[f.key] == null || b.answers[f.key] === '')) fail(400, `Please answer: ${f.label}`);
    const keys = new Set((e.registration_fields ?? []).map((f) => f.key));
    const answers = Object.fromEntries(Object.entries(b.answers).filter(([k]) => keys.has(k)));
    const [taken] = await q.query<{ n: string }>(`SELECT count(*) AS n FROM event_attendees WHERE event_id = $1 AND registered`, [e.id]);
    if (e.capacity && Number(taken.n) >= e.capacity) fail(409, 'Sorry, this event is full.');
    const [already] = await q.query(`SELECT 1 FROM event_attendees WHERE event_id = $1 AND phone = $2`, [e.id, phone]);
    if (already) return { ok: true, already: true };
    // link to the person if we know the number; never reveal whether we did
    const [person] = await q.query<{ id: string }>(`SELECT id FROM people WHERE (phone = $1 OR phone2 = $1) AND archived_at IS NULL LIMIT 1`, [phone]);
    await addAttendee(null, q, e.id, { person_id: person?.id ?? null, name: b.name, phone, email: b.email || null, registered: true, present: false, first_time: false, answers, save_as_visitor: false });
    await audit(q, { ip: ctx.ip } as Ctx, 'register', 'events', e.id, `${b.name} signed up for ${e.title} online`);
    return { ok: true };
  });
}, pub);

/** "I'm new here" card on the public page. Creates a visitor and a follow-up for the team. */
route('POST', '/api/public/visitor', async (ctx) => {
  await limit(ctx.q, `visitor:${ctx.ip}`, 4);
  const { page } = await publicSettings(ctx.q);
  if (!page.enabled || page.visitor_form === false) fail(404, 'Not available');
  const b = await ctx.body(
    z.object({
      first_name: text(80).min(1, 'Please give your first name'),
      last_name: text(120).default(''),
      phone: text(40).min(9, 'Please give a phone number'),
      email: opt(z.union([z.email(), z.literal('')])),
      area: opt(text(120)),
      how_heard: opt(text(120)),
      prayer: opt(text(1000)),
      wants_visit: z.boolean().default(false),
      website: opt(z.string().max(0)),
    }),
  );
  const phone = tidyPhone(b.phone);
  if (!phone) fail(400, 'That phone number doesn’t look right.');
  return tx(async (q) => {
    const [known] = await q.query<{ id: string }>(`SELECT id FROM people WHERE (phone = $1 OR phone2 = $1) AND archived_at IS NULL LIMIT 1`, [phone]);
    const today = new Date().toISOString().slice(0, 10);
    const id = known?.id ?? (await insertPerson(q, null, { first_name: b.first_name, last_name: b.last_name, phone, email: b.email || null, address: b.area ?? null, status: 'visitor', first_visit_on: today, how_joined: b.how_heard ?? null, source: 'public_form' } as never));
    const lines = [b.how_heard && `Heard about us: ${b.how_heard}`, b.area && `Area: ${b.area}`, b.prayer && `Prayer request: ${b.prayer}`, b.wants_visit && 'Would like a visit'].filter(Boolean).join('\n');
    await q.query(
      `INSERT INTO interactions (person_id, kind, summary, details, due_on, source) VALUES ($1, 'follow_up', $2, $3, current_date + 2, 'public_form')`,
      [id, known ? 'Filled in the visitor card again' : 'New visitor card – call to welcome them', lines || null],
    );
    await audit(q, { ip: ctx.ip } as Ctx, 'create', 'people', id, `Visitor card from ${b.first_name} ${b.last_name}`.trim());
    return { ok: true };
  });
}, pub);
