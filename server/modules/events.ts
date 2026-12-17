/** Services and events: who did what, attendance, registrations and check-in, the rota, announcements. */
import { z } from 'zod';
import { EVENT_KINDS, tidyPhone } from '../../shared/model.js';
import { audit, diff } from '../audit.js';
import { can, need } from '../auth.js';
import { fail, route, type Ctx } from '../http.js';
import { insertPerson } from './people.js';

const text = (max = 200) => z.string().trim().max(max);
const opt = <T extends z.ZodType>(s: T) => s.nullish();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const kinds = EVENT_KINDS.map((k) => k.value) as [string, ...string[]];

const EventInput = z.object({
  kind: z.enum(kinds).default('sunday_service'),
  title: text(160).min(2),
  starts_at: z.iso.datetime({ offset: true }),
  ends_at: opt(z.iso.datetime({ offset: true })),
  location: opt(text(200)),
  description: opt(text(5000)),
  message_title: opt(text(200)),
  preacher_id: opt(z.uuid()),
  preacher_name: opt(text(120)),
  special_activities: opt(text(300)),
  special_visitor: opt(text(200)),
  notes: opt(text(3000)),
  public: z.boolean().default(false),
  registration_open: z.boolean().default(false),
  registration_fields: z.array(z.object({ key: text(40), label: text(80), type: z.enum(['text', 'number', 'select', 'yesno']), options: z.array(text(60)).optional(), required: z.boolean().optional() })).max(15).default([]),
  capacity: opt(z.number().int().min(1).max(100000)),
});

function slugify(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'event';
}

route('GET', '/api/events', async (ctx) => {
  need(ctx, 'services.view');
  const from = ctx.query.get('from') ?? '1900-01-01';
  const to = ctx.query.get('to') ?? '2999-12-31';
  const kind = ctx.query.getAll('kind').filter(Boolean);
  const rows = await ctx.q.query(
    `SELECT e.id, e.kind, e.title, e.starts_at, e.ends_at, e.location, e.message_title, e.public, e.registration_open, e.slug,
       coalesce(pr.first_name || ' ' || pr.last_name, e.preacher_name) AS preacher,
       a.men, a.women, a.children, a.first_timers, (a.men + a.women + a.children) AS total,
       (SELECT count(*) FROM event_attendees x WHERE x.event_id = e.id AND x.registered)::int AS registered,
       (SELECT count(*) FROM event_attendees x WHERE x.event_id = e.id AND x.present)::int AS checked_in,
       (SELECT count(*) FROM event_roles r WHERE r.event_id = e.id)::int AS roles
     FROM events e LEFT JOIN attendance_counts a ON a.event_id = e.id LEFT JOIN people pr ON pr.id = e.preacher_id
     WHERE e.starts_at >= $1::date AND e.starts_at < ($2::date + 1) AND (cardinality($3::text[]) = 0 OR e.kind = ANY($3))
     ORDER BY e.starts_at DESC LIMIT 500`,
    [from, to, kind],
  );
  return { events: rows };
});

route('GET', '/api/events/:id', async (ctx) => {
  need(ctx, 'services.view');
  const [e] = await ctx.q.query<Record<string, unknown>>(`SELECT * FROM events WHERE id = $1`, [ctx.params.id]);
  if (!e) fail(404, 'Event not found');
  const contact = can(ctx, 'people.contact');
  const [roles, attendance, attendees] = await Promise.all([
    ctx.q.query(
      `SELECT er.id, er.role, er.duty_role_id, dr.group_name, er.person_id, coalesce(p.first_name || ' ' || p.last_name, er.name) AS name, er.sort
       FROM event_roles er LEFT JOIN people p ON p.id = er.person_id LEFT JOIN duty_roles dr ON dr.id = er.duty_role_id
       WHERE er.event_id = $1 ORDER BY er.sort, er.role`,
      [ctx.params.id],
    ),
    ctx.q.query(`SELECT men, women, children, first_timers, breakdown, notes FROM attendance_counts WHERE event_id = $1`, [ctx.params.id]),
    ctx.q.query(
      `SELECT ea.id, ea.person_id, ea.name, ${contact ? 'ea.phone, ea.email' : 'NULL AS phone, NULL AS email'}, ea.registered, ea.present, ea.first_time, ea.answers, p.status
       FROM event_attendees ea LEFT JOIN people p ON p.id = ea.person_id WHERE ea.event_id = $1 ORDER BY lower(ea.name)`,
      [ctx.params.id],
    ),
  ]);
  let money: unknown = null;
  if (can(ctx, 'finance.view'))
    money = await ctx.q.query(
      `SELECT c.name AS category, t.kind, sum(t.amount * t.fx_rate)::float AS total, count(*)::int AS n FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.event_id = $1 AND t.status = 'posted' GROUP BY 1, 2 ORDER BY 2, 1`,
      [ctx.params.id],
    );
  return { event: e, roles, attendance: attendance[0] ?? null, attendees, money };
});

route('POST', '/api/events', async (ctx) => {
  need(ctx, 'services.edit');
  const b = await ctx.body(EventInput);
  let slug: string | null = null;
  if (b.public || b.registration_open) {
    slug = `${slugify(b.title)}-${b.starts_at.slice(0, 10)}`;
    const taken = await ctx.q.query(`SELECT 1 FROM events WHERE slug = $1`, [slug]);
    if (taken.length) slug += '-' + Math.random().toString(36).slice(2, 6);
  }
  const [row] = await ctx.q.query<{ id: string }>(
    `INSERT INTO events (kind, title, starts_at, ends_at, location, description, message_title, preacher_id, preacher_name, special_activities, special_visitor, notes,
       public, slug, registration_open, registration_fields, capacity, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING id`,
    [b.kind, b.title, b.starts_at, b.ends_at ?? null, b.location ?? null, b.description ?? null, b.message_title ?? null, b.preacher_id ?? null, b.preacher_name ?? null,
      b.special_activities ?? null, b.special_visitor ?? null, b.notes ?? null, b.public, slug, b.registration_open, JSON.stringify(b.registration_fields), b.capacity ?? null, ctx.user!.id],
  );
  await audit(ctx.q, ctx, 'create', 'events', row.id, `Created ${b.title} on ${b.starts_at.slice(0, 10)}`);
  return { id: row.id, slug };
});

route('PATCH', '/api/events/:id', async (ctx) => {
  need(ctx, 'services.edit');
  const b = await ctx.body(EventInput.partial());
  const [before] = await ctx.q.query<Record<string, unknown>>(`SELECT * FROM events WHERE id = $1`, [ctx.params.id]);
  if (!before) fail(404, 'Event not found');
  const fields = Object.entries(b).filter(([, v]) => v !== undefined);
  if (!fields.length) return { ok: true };
  const vals: unknown[] = [ctx.params.id];
  const sets = fields.map(([k, v]) => {
    vals.push(k === 'registration_fields' ? JSON.stringify(v) : v);
    return `${k} = $${vals.length}`;
  });
  let [after] = await ctx.q.query<Record<string, unknown>>(`UPDATE events SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`, vals);
  if ((after.public || after.registration_open) && !after.slug) {
    [after] = await ctx.q.query(`UPDATE events SET slug = $2 WHERE id = $1 RETURNING *`, [ctx.params.id, `${slugify(String(after.title))}-${String(after.id).slice(0, 6)}`]);
  }
  await audit(ctx.q, ctx, 'update', 'events', ctx.params.id, `Edited ${after.title}`, diff(before, after));
  return { ok: true };
});

route('DELETE', '/api/events/:id', async (ctx) => {
  need(ctx, 'services.edit');
  const money = await ctx.q.query(`SELECT 1 FROM transactions WHERE event_id = $1 AND status <> 'void' LIMIT 1`, [ctx.params.id]);
  if (money.length) fail(409, 'Money is recorded against this event. Move or void those entries first.');
  const [e] = await ctx.q.query<{ title: string; starts_at: Date }>(`DELETE FROM events WHERE id = $1 RETURNING title, starts_at`, [ctx.params.id]);
  if (!e) fail(404, 'Event not found');
  await audit(ctx.q, ctx, 'delete', 'events', ctx.params.id, `Deleted ${e.title} (${new Date(e.starts_at).toISOString().slice(0, 10)})`);
  return { ok: true };
});

/** Saves the service record in one go: who did what, and the headcount. */
route('PUT', '/api/events/:id/record', async (ctx) => {
  need(ctx, 'services.edit');
  const b = await ctx.body(
    z.object({
      roles: z.array(z.object({ role: text(80).min(1), duty_role_id: opt(z.uuid()), person_id: opt(z.uuid()), name: opt(text(120)) })).max(80).optional(),
      attendance: z
        .object({
          men: z.number().int().min(0).max(100000),
          women: z.number().int().min(0).max(100000),
          children: z.number().int().min(0).max(100000),
          first_timers: z.number().int().min(0).max(100000).default(0),
          breakdown: z.record(z.string(), z.number().int().min(0)).default({}),
          notes: opt(text(1000)),
        })
        .optional(),
    }),
  );
  const [e] = await ctx.q.query<{ title: string; starts_at: Date }>(`SELECT title, starts_at FROM events WHERE id = $1`, [ctx.params.id]);
  if (!e) fail(404, 'Event not found');
  const changes: Record<string, unknown> = {};
  if (b.roles) {
    const before = await ctx.q.query(`SELECT role, person_id, name FROM event_roles WHERE event_id = $1 ORDER BY sort`, [ctx.params.id]);
    await ctx.q.query(`DELETE FROM event_roles WHERE event_id = $1`, [ctx.params.id]);
    let i = 0;
    for (const r of b.roles) {
      if (!r.person_id && !r.name) continue;
      await ctx.q.query(`INSERT INTO event_roles (event_id, duty_role_id, role, person_id, name, sort) VALUES ($1, $2, $3, $4, $5, $6)`, [ctx.params.id, r.duty_role_id ?? null, r.role, r.person_id ?? null, r.person_id ? null : r.name, i++]);
    }
    changes.roles = [before, b.roles];
  }
  if (b.attendance) {
    const a = b.attendance;
    const [before] = await ctx.q.query(`SELECT men, women, children, first_timers FROM attendance_counts WHERE event_id = $1`, [ctx.params.id]);
    await ctx.q.query(
      `INSERT INTO attendance_counts (event_id, men, women, children, first_timers, breakdown, notes, updated_by, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
       ON CONFLICT (event_id) DO UPDATE SET men = EXCLUDED.men, women = EXCLUDED.women, children = EXCLUDED.children, first_timers = EXCLUDED.first_timers,
         breakdown = EXCLUDED.breakdown, notes = EXCLUDED.notes, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [ctx.params.id, a.men, a.women, a.children, a.first_timers, JSON.stringify(a.breakdown), a.notes ?? null, ctx.user!.id],
    );
    changes.attendance = [before ?? null, { men: a.men, women: a.women, children: a.children, first_timers: a.first_timers }];
  }
  await audit(ctx.q, ctx, 'update', 'events', ctx.params.id, `Recorded ${e.title} (${new Date(e.starts_at).toISOString().slice(0, 10)})`, changes);
  return { ok: true };
});

// ------------------------------------------------------------------ attendees, registration, check-in
const AttendeeInput = z.object({
  person_id: opt(z.uuid()),
  name: opt(text(160)),
  phone: opt(text(40)),
  email: opt(text(160)),
  registered: z.boolean().default(false),
  present: z.boolean().default(true),
  first_time: z.boolean().default(false),
  answers: z.record(z.string(), z.union([z.string().max(500), z.number(), z.boolean(), z.null()])).default({}),
  /** create a visitor record for someone new */
  save_as_visitor: z.boolean().default(false),
});

export async function addAttendee(ctx: Ctx | null, q: Ctx['q'], eventId: string, b: z.infer<typeof AttendeeInput>) {
  let personId = b.person_id ?? null;
  let name = b.name ?? '';
  if (personId) {
    const [p] = await q.query<{ first_name: string; last_name: string }>(`SELECT first_name, last_name FROM people WHERE id = $1`, [personId]);
    if (!p) fail(404, 'Person not found');
    name = `${p.first_name} ${p.last_name}`.trim();
  } else if (b.save_as_visitor && name) {
    const phone = tidyPhone(b.phone);
    const existing = phone ? await q.query<{ id: string }>(`SELECT id FROM people WHERE (phone = $1 OR phone2 = $1) AND archived_at IS NULL LIMIT 1`, [phone]) : [];
    if (existing[0]) personId = existing[0].id;
    else {
      const [e] = await q.query<{ starts_at: Date }>(`SELECT starts_at FROM events WHERE id = $1`, [eventId]);
      const [first, ...rest] = name.split(/\s+/);
      personId = await insertPerson(q, ctx, { first_name: first, last_name: rest.join(' '), phone, email: b.email ?? null, status: 'visitor', first_visit_on: e ? new Date(e.starts_at).toISOString().slice(0, 10) : null, source: 'event' } as never);
    }
  }
  if (!name) fail(400, 'Give a name or pick a person.');
  if (personId) {
    const dup = await q.query<{ id: string }>(`SELECT id FROM event_attendees WHERE event_id = $1 AND person_id = $2`, [eventId, personId]);
    if (dup[0]) {
      await q.query(`UPDATE event_attendees SET present = present OR $2, registered = registered OR $3, answers = answers || $4 WHERE id = $1`, [dup[0].id, b.present, b.registered, JSON.stringify(b.answers)]);
      return dup[0].id;
    }
  }
  const [row] = await q.query<{ id: string }>(
    `INSERT INTO event_attendees (event_id, person_id, name, phone, email, registered, present, first_time, answers) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [eventId, personId, name, tidyPhone(b.phone) ?? b.phone ?? null, b.email ?? null, b.registered, b.present, b.first_time, JSON.stringify(b.answers)],
  );
  return row.id;
}

route('POST', '/api/events/:id/attendees', async (ctx) => {
  need(ctx, 'services.edit');
  const b = await ctx.body(AttendeeInput);
  if (b.save_as_visitor) need(ctx, 'people.edit');
  const id = await addAttendee(ctx, ctx.q, ctx.params.id, b);
  await audit(ctx.q, ctx, 'create', 'event_attendees', id, `${b.present ? 'Checked in' : 'Registered'} ${b.name ?? 'a member'}`);
  return { id };
});

route('PATCH', '/api/attendees/:id', async (ctx) => {
  need(ctx, 'services.edit');
  const b = await ctx.body(z.object({ present: z.boolean().optional(), registered: z.boolean().optional(), person_id: opt(z.uuid()), answers: z.record(z.string(), z.unknown()).optional() }));
  await ctx.q.query(
    `UPDATE event_attendees SET present = coalesce($2, present), registered = coalesce($3, registered), person_id = CASE WHEN $4::boolean THEN $5::uuid ELSE person_id END,
       answers = CASE WHEN $6::jsonb IS NULL THEN answers ELSE answers || $6::jsonb END WHERE id = $1`,
    [ctx.params.id, b.present ?? null, b.registered ?? null, b.person_id !== undefined, b.person_id ?? null, b.answers ? JSON.stringify(b.answers) : null],
  );
  return { ok: true };
});

route('DELETE', '/api/attendees/:id', async (ctx) => {
  need(ctx, 'services.edit');
  const [row] = await ctx.q.query<{ name: string }>(`DELETE FROM event_attendees WHERE id = $1 RETURNING name`, [ctx.params.id]);
  if (row) await audit(ctx.q, ctx, 'delete', 'event_attendees', ctx.params.id, `Removed ${row.name} from an event list`);
  return { ok: true };
});

/** Weekly attendance for charts and reports. */
route('GET', '/api/attendance', async (ctx) => {
  need(ctx, 'services.view');
  const from = ctx.query.get('from') ?? new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
  const to = ctx.query.get('to') ?? '2999-12-31';
  return {
    services: await ctx.q.query(
      `SELECT e.id, e.kind, e.title, e.starts_at::date::text AS day, a.men, a.women, a.children, a.first_timers, (a.men + a.women + a.children) AS total
       FROM events e JOIN attendance_counts a ON a.event_id = e.id WHERE e.starts_at >= $1::date AND e.starts_at < ($2::date + 1) ORDER BY e.starts_at`,
      [from, to],
    ),
  };
});

// ------------------------------------------------------------------ rota
route('GET', '/api/duty-roles', async (ctx) => {
  need(ctx, 'services.view');
  return {
    duties: await ctx.q.query(
      `SELECT dr.*, d.name AS department FROM duty_roles dr LEFT JOIN departments d ON d.id = dr.department_id ORDER BY dr.sort, dr.group_name, dr.name`,
    ),
  };
});

route('PUT', '/api/duty-roles', async (ctx) => {
  need(ctx, 'services.edit');
  const b = await ctx.body(
    z.object({ duties: z.array(z.object({ id: opt(z.uuid()), name: text(60).min(1), group_name: opt(text(60)), department_id: opt(z.uuid()), service_kinds: z.array(z.enum(kinds)).min(1), active: z.boolean() })).max(80) }),
  );
  let sort = 0;
  const keep: string[] = [];
  for (const d of b.duties) {
    if (d.id) {
      await ctx.q.query(`UPDATE duty_roles SET name = $2, group_name = $3, department_id = $4, service_kinds = $5, active = $6, sort = $7 WHERE id = $1`, [d.id, d.name, d.group_name ?? null, d.department_id ?? null, d.service_kinds, d.active, sort++]);
      keep.push(d.id);
    } else {
      const [r] = await ctx.q.query<{ id: string }>(`INSERT INTO duty_roles (name, group_name, department_id, service_kinds, active, sort) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`, [d.name, d.group_name ?? null, d.department_id ?? null, d.service_kinds, d.active, sort++]);
      keep.push(r.id);
    }
  }
  await ctx.q.query(`DELETE FROM duty_roles WHERE NOT (id = ANY($1::uuid[]))`, [keep]);
  await audit(ctx.q, ctx, 'update', 'duty_roles', null, `Changed the rota duties (${b.duties.length})`);
  return { ok: true };
});

route('GET', '/api/rota', async (ctx) => {
  need(ctx, 'services.view');
  const from = ctx.query.get('from') ?? new Date().toISOString().slice(0, 10);
  const to = ctx.query.get('to') ?? new Date(Date.now() + 56 * 864e5).toISOString().slice(0, 10);
  const [duties, services, assignments] = await Promise.all([
    ctx.q.query(`SELECT id, name, group_name, department_id, service_kinds FROM duty_roles WHERE active ORDER BY sort`),
    ctx.q.query(`SELECT id, kind, title, starts_at FROM events WHERE kind IN ('sunday_service', 'midweek_service', 'special_service') AND starts_at >= $1::date AND starts_at < ($2::date + 1) ORDER BY starts_at`, [from, to]),
    ctx.q.query(
      `SELECT er.event_id, er.duty_role_id, er.person_id, coalesce(p.first_name || ' ' || p.last_name, er.name) AS name
       FROM event_roles er JOIN events e ON e.id = er.event_id LEFT JOIN people p ON p.id = er.person_id
       WHERE er.duty_role_id IS NOT NULL AND e.starts_at >= $1::date AND e.starts_at < ($2::date + 1)`,
      [from, to],
    ),
  ]);
  return { duties, services, assignments };
});

route('PUT', '/api/rota/:eventId', async (ctx) => {
  need(ctx, 'services.edit');
  const b = await ctx.body(z.object({ assignments: z.array(z.object({ duty_role_id: z.uuid(), person_id: opt(z.uuid()), name: opt(text(120)) })).max(80) }));
  const duties = new Map((await ctx.q.query<{ id: string; name: string; group_name: string | null; sort: number }>(`SELECT id, name, group_name, sort FROM duty_roles`)).map((d) => [d.id, d]));
  await ctx.q.query(`DELETE FROM event_roles WHERE event_id = $1 AND duty_role_id IS NOT NULL`, [ctx.params.eventId]);
  for (const a of b.assignments) {
    const d = duties.get(a.duty_role_id);
    if (!d || (!a.person_id && !a.name)) continue;
    await ctx.q.query(`INSERT INTO event_roles (event_id, duty_role_id, role, person_id, name, sort) VALUES ($1, $2, $3, $4, $5, $6)`, [ctx.params.eventId, d.id, d.group_name ? `${d.group_name} – ${d.name}` : d.name, a.person_id ?? null, a.person_id ? null : a.name, 100 + d.sort]);
  }
  await audit(ctx.q, ctx, 'update', 'rota', ctx.params.eventId, `Rota changed (${b.assignments.length} duties)`);
  return { ok: true };
});

/**
 * Fills the rota for the coming services. Each duty goes to someone in its team, fairly:
 * whoever has done that duty least recently. One musician keeps the same instrument for the whole
 * service (praise, ministration, offertory), and nobody gets two different jobs on one day if it can be avoided.
 */
route('POST', '/api/rota/generate', async (ctx) => {
  need(ctx, 'services.edit');
  const b = await ctx.body(
    z.object({ from: date, to: date, kind: z.enum(['sunday_service', 'midweek_service']).default('sunday_service'), time: z.string().regex(/^\d{2}:\d{2}$/).default('07:30'), overwrite: z.boolean().default(false) }),
  );
  const start = new Date(b.from + 'T00:00:00Z'), end = new Date(b.to + 'T00:00:00Z');
  if (end < start || (end.getTime() - start.getTime()) / 864e5 > 120) fail(400, 'Pick up to 4 months at a time.');
  const weekday = b.kind === 'sunday_service' ? 0 : 3;
  const title = b.kind === 'sunday_service' ? 'Sunday service' : 'Midweek service';
  // 1. make sure there's a service on each day
  const days: string[] = [];
  for (let d = new Date(start); d <= end; d = new Date(d.getTime() + 864e5)) if (d.getUTCDay() === weekday) days.push(d.toISOString().slice(0, 10));
  const tz = '+00:00'; // Ghana is UTC all year
  const services: { id: string; day: string }[] = [];
  for (const day of days) {
    let [e] = await ctx.q.query<{ id: string }>(`SELECT id FROM events WHERE kind = $1 AND starts_at::date = $2::date ORDER BY starts_at LIMIT 1`, [b.kind, day]);
    if (!e) [e] = await ctx.q.query<{ id: string }>(`INSERT INTO events (kind, title, starts_at, created_by) VALUES ($1, $2, $3, $4) RETURNING id`, [b.kind, title, `${day}T${b.time}:00${tz}`, ctx.user!.id]);
    services.push({ id: e.id, day });
  }
  // 2. who can do each duty, and when they last did it
  const duties = await ctx.q.query<{ id: string; name: string; group_name: string | null; department_id: string | null; sort: number }>(
    `SELECT id, name, group_name, department_id, sort FROM duty_roles WHERE active AND $1 = ANY(service_kinds) AND department_id IS NOT NULL ORDER BY sort`,
    [b.kind],
  );
  const team = new Map<string, string[]>();
  for (const d of duties) {
    if (team.has(d.department_id!)) continue;
    const ms = await ctx.q.query<{ person_id: string }>(
      `SELECT dm.person_id FROM department_members dm JOIN people p ON p.id = dm.person_id WHERE dm.department_id = $1 AND p.archived_at IS NULL AND p.status NOT IN ('moved', 'deceased', 'inactive')`,
      [d.department_id],
    );
    team.set(d.department_id!, ms.map((m) => m.person_id));
  }
  const history = await ctx.q.query<{ duty_role_id: string; person_id: string; day: string }>(
    `SELECT er.duty_role_id, er.person_id, e.starts_at::date::text AS day FROM event_roles er JOIN events e ON e.id = er.event_id
     WHERE er.duty_role_id IS NOT NULL AND er.person_id IS NOT NULL AND e.starts_at > now() - interval '180 days'`,
  );
  const last = new Map<string, string>(); // `${duty name}|${person}` → last day
  const nameOf = new Map(duties.map((d) => [d.id, d.name]));
  for (const h of history) {
    const k = `${nameOf.get(h.duty_role_id) ?? h.duty_role_id}|${h.person_id}`;
    if (!last.has(k) || last.get(k)! < h.day) last.set(k, h.day);
  }
  // 3. fill
  let filled = 0;
  for (const s of services) {
    const existing = await ctx.q.query<{ duty_role_id: string; person_id: string | null }>(`SELECT duty_role_id, person_id FROM event_roles WHERE event_id = $1 AND duty_role_id IS NOT NULL`, [s.id]);
    if (b.overwrite) await ctx.q.query(`DELETE FROM event_roles WHERE event_id = $1 AND duty_role_id IS NOT NULL`, [s.id]);
    const taken = new Map<string, string>(); // person → duty name today
    const byInstrument = new Map<string, string>(); // `${dept}|${name}` → person
    if (!b.overwrite) for (const x of existing) if (x.person_id) taken.set(x.person_id, nameOf.get(x.duty_role_id) ?? '');
    const done = new Set(b.overwrite ? [] : existing.map((x) => x.duty_role_id));
    for (const d of duties) {
      if (done.has(d.id)) continue;
      const pool = team.get(d.department_id!) ?? [];
      if (!pool.length) continue;
      const instrumentKey = `${d.department_id}|${d.name}`;
      let pick = byInstrument.get(instrumentKey);
      if (!pick) {
        const ranked = [...pool].sort((a, c) => {
          const busyA = taken.has(a) && taken.get(a) !== d.name ? 1 : 0;
          const busyC = taken.has(c) && taken.get(c) !== d.name ? 1 : 0;
          if (busyA !== busyC) return busyA - busyC;
          const la = last.get(`${d.name}|${a}`) ?? '', lc = last.get(`${d.name}|${c}`) ?? '';
          return la.localeCompare(lc) || (a < c ? -1 : 1);
        });
        pick = ranked[0];
        byInstrument.set(instrumentKey, pick);
      }
      taken.set(pick, d.name);
      last.set(`${d.name}|${pick}`, s.day);
      await ctx.q.query(`INSERT INTO event_roles (event_id, duty_role_id, role, person_id, sort) VALUES ($1, $2, $3, $4, $5)`, [s.id, d.id, d.group_name ? `${d.group_name} – ${d.name}` : d.name, pick, 100 + d.sort]);
      filled++;
    }
  }
  const missingTeams = duties.filter((d) => !(team.get(d.department_id!) ?? []).length).map((d) => `${d.group_name ?? ''} ${d.name}`.trim());
  await audit(ctx.q, ctx, 'create', 'rota', null, `Generated the rota for ${services.length} services (${filled} duties)`);
  return { services: services.length, filled, emptyTeams: [...new Set(missingTeams)] };
});

// ------------------------------------------------------------------ announcements
const AnnouncementInput = z.object({
  title: text(160).min(2),
  body: text(5000).default(''),
  publish_from: date.optional(),
  publish_until: opt(date),
  pinned: z.boolean().default(false),
  public: z.boolean().default(true),
});

route('GET', '/api/announcements', async (ctx) => {
  need(ctx, 'services.view');
  return { announcements: await ctx.q.query(`SELECT * FROM announcements ORDER BY pinned DESC, publish_from DESC LIMIT 200`) };
});
route('POST', '/api/announcements', async (ctx) => {
  need(ctx, 'announcements.edit');
  const b = await ctx.body(AnnouncementInput);
  const [r] = await ctx.q.query<{ id: string }>(
    `INSERT INTO announcements (title, body, publish_from, publish_until, pinned, public, created_by) VALUES ($1, $2, coalesce($3::date, current_date), $4, $5, $6, $7) RETURNING id`,
    [b.title, b.body, b.publish_from ?? null, b.publish_until ?? null, b.pinned, b.public, ctx.user!.id],
  );
  await audit(ctx.q, ctx, 'create', 'announcements', r.id, `Announcement: ${b.title}`);
  return { id: r.id };
});
route('PATCH', '/api/announcements/:id', async (ctx) => {
  need(ctx, 'announcements.edit');
  const b = await ctx.body(AnnouncementInput.partial());
  await ctx.q.query(
    `UPDATE announcements SET title = coalesce($2, title), body = coalesce($3, body), publish_from = coalesce($4::date, publish_from),
       publish_until = CASE WHEN $5::boolean THEN $6::date ELSE publish_until END, pinned = coalesce($7, pinned), public = coalesce($8, public), updated_at = now() WHERE id = $1`,
    [ctx.params.id, b.title ?? null, b.body ?? null, b.publish_from ?? null, b.publish_until !== undefined, b.publish_until ?? null, b.pinned ?? null, b.public ?? null],
  );
  await audit(ctx.q, ctx, 'update', 'announcements', ctx.params.id, `Edited announcement`);
  return { ok: true };
});
route('DELETE', '/api/announcements/:id', async (ctx) => {
  need(ctx, 'announcements.edit');
  const [r] = await ctx.q.query<{ title: string }>(`DELETE FROM announcements WHERE id = $1 RETURNING title`, [ctx.params.id]);
  if (r) await audit(ctx.q, ctx, 'delete', 'announcements', ctx.params.id, `Deleted announcement ${r.title}`);
  return { ok: true };
});
