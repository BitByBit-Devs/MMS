/**
 * Importing the old spreadsheets. The browser reads the files and sends the cleaned records here
 * section by section (people first). Each record remembers which spreadsheet line it came from,
 * so running the import again updates instead of duplicating.
 */
import { z } from 'zod';
import { cleanName, nameTokens, sameName } from '../../shared/legacy.js';
import { tidyPhone } from '../../shared/model.js';
import { audit } from '../audit.js';
import { need } from '../auth.js';
import { tx, type Db } from '../db.js';
import { fail, route, type Ctx } from '../http.js';
import { insertPerson } from './people.js';

const MAX = 4_000_000;
const STATUS_RANK: Record<string, number> = { contact: 0, visitor: 1, potential: 2, new: 3, member: 4, inactive: 4, moved: 4, deceased: 5 };

// ------------------------------------------------------------------ name matching
/** Couples, families, groups and "anonymous" are kept as written, and not reported as unmatched. */
const NOT_A_PERSON = /\b(and|mr\.? ?& ?mrs|family|arthurs|anonymous|team|offering|church)\b|&/i;
interface Known {
  id: string;
  full: string;
  first: string;
  pref: string;
  status: string;
  phones: string[];
  aliases: string[];
}

class Directory {
  list: Known[] = [];
  unmatched = new Map<string, number>();
  private cache = new Map<string, string | null>();

  static async load(q: Db) {
    const d = new Directory();
    const rows = await q.query<{ id: string; first_name: string; last_name: string; preferred_name: string | null; status: string; phone: string | null; phone2: string | null; aliases: string[] | null }>(
      `SELECT p.id, p.first_name, p.last_name, p.preferred_name, p.status, p.phone, p.phone2, (SELECT array_agg(alias) FROM person_aliases a WHERE a.person_id = p.id) AS aliases
       FROM people p WHERE p.archived_at IS NULL`,
    );
    for (const r of rows) d.add(r.id, r.first_name, r.last_name, r.preferred_name, r.status, [r.phone, r.phone2], r.aliases ?? []);
    return d;
  }
  add(id: string, first: string, last: string, pref: string | null, status: string, phones: (string | null)[], aliases: string[]) {
    this.list.push({ id, full: `${first} ${last}`.trim().toLowerCase(), first: first.toLowerCase(), pref: (pref ?? '').toLowerCase(), status, phones: phones.filter(Boolean) as string[], aliases: aliases.map((a) => a.toLowerCase()) });
    this.cache.clear();
  }
  byPhone(phone: string | null | undefined) {
    const p = tidyPhone(phone);
    return p ? this.list.find((k) => k.phones.includes(p)) ?? null : null;
  }
  /** Finds who a written name refers to. Returns null when unsure. */
  find(raw: string | null | undefined, opts: { count?: boolean } = {}): string | null {
    if (!raw) return null;
    const name = cleanName(raw);
    const n = name.toLowerCase().replace(/\s+/g, ' ');
    if (!n) return null;
    if (this.cache.has(n)) {
      const hit = this.cache.get(n)!;
      if (!hit && opts.count !== false && !NOT_A_PERSON.test(name)) this.unmatched.set(name, (this.unmatched.get(name) ?? 0) + 1);
      return hit;
    }
    const toks = nameTokens(name);
    const rev = toks.length >= 2 ? [...toks.slice(1), toks[0]].join(' ') : '';
    let hit: Known | undefined =
      this.list.find((k) => k.full === n || k.aliases.includes(n)) ??
      (rev ? this.list.find((k) => k.full === rev) : undefined);
    if (!hit && toks.length >= 2) {
      const c = this.list.filter((k) => sameName(k.full, name) || k.aliases.some((a) => sameName(a, name)));
      if (c.length === 1) hit = c[0];
      else if (c.length > 1) {
        // prefer the one whose words match exactly
        const exactish = c.filter((k) => nameTokens(k.full).join(' ') === toks.join(' '));
        if (exactish.length === 1) hit = exactish[0];
      }
    }
    if (!hit && toks.length === 1) {
      // a first name or nickname: only if exactly one person goes by it
      const c = this.list.filter((k) => k.first === toks[0] || k.first.split(/[\s-]/)[0] === toks[0] || k.pref === toks[0] || k.aliases.includes(toks[0]));
      const active = c.filter((k) => STATUS_RANK[k.status] >= 2);
      if (c.length === 1) hit = c[0];
      else if (active.length === 1) hit = active[0];
    }
    const id = hit?.id ?? null;
    this.cache.set(n, id);
    if (!id && opts.count !== false && !NOT_A_PERSON.test(name)) this.unmatched.set(name, (this.unmatched.get(name) ?? 0) + 1);
    return id;
  }
}

async function keys(q: Db, list: string[]) {
  if (!list.length) return new Map<string, string>();
  const rows = await q.query<{ key: string; id: string }>(`SELECT key, id FROM legacy_keys WHERE key = ANY($1)`, [list]);
  return new Map(rows.map((r) => [r.key, r.id]));
}
async function remember(q: Db, key: string, entity: string, id: string) {
  await q.query(`INSERT INTO legacy_keys (key, entity, id) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET id = EXCLUDED.id`, [key, entity, id]);
}
const unmatchedList = (d: Directory) => [...d.unmatched.entries()].map(([name, times]) => ({ name, times }));

// ------------------------------------------------------------------ schemas (loose: the browser built them)
const s = z.string().max(2000);
const ns = s.nullish();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const PersonItem = z.object({
  key: s, first_name: s, last_name: s.default(''), phone: ns, phone2: ns, email: ns, address: ns,
  birth_day: z.number().int().min(1).max(31).nullish(), birth_month: z.number().int().min(1).max(12).nullish(), birth_year: z.number().int().nullish(),
  status: z.enum(['contact', 'visitor', 'potential', 'new', 'member']), first_visit_on: date.nullish(), how_joined: ns, occupation: ns, notes: ns,
  labels: z.array(z.string().max(40)).max(10).optional(), derived: z.boolean().optional(), aliases: z.array(z.string().max(120)).max(20).optional(), source: s,
});

route('POST', '/api/import/people', async (ctx) => {
  need(ctx, 'import.run', 'people.edit');
  const b = await ctx.body(z.object({ items: z.array(PersonItem).max(600) }));
  return tx(async (q) => {
    const dir = await Directory.load(q);
    const known = await keys(q, b.items.map((p) => p.key));
    let created = 0, matched = 0;
    for (const p of b.items) {
      if (!p.first_name.trim()) continue;
      const phone = tidyPhone(p.phone), phone2 = tidyPhone(p.phone2);
      let id = known.get(p.key) ?? dir.byPhone(phone)?.id ?? dir.byPhone(phone2)?.id ?? null;
      if (!id) {
        const name = `${p.first_name} ${p.last_name}`.trim();
        // people with a phone number only match on an exact name; made-up ones match loosely
        if (p.derived) id = dir.find(name, { count: false }) ?? p.aliases?.map((a) => dir.find(a, { count: false })).find(Boolean) ?? null;
        else if (!phone) id = dir.list.find((k) => k.full === name.toLowerCase() && !k.phones.length)?.id ?? null;
      }
      if (id) {
        matched++;
        const [cur] = await q.query<{ status: string }>(`SELECT status FROM people WHERE id = $1`, [id]);
        // people who tithe or serve at services are members, even if an older list had them as a contact
        const upgrade = cur && STATUS_RANK[p.status] > STATUS_RANK[cur.status] && (!p.derived || STATUS_RANK[cur.status] <= STATUS_RANK.potential);
        await q.query(
          `UPDATE people SET
             phone = coalesce(phone, $2), phone2 = CASE WHEN phone2 IS NULL AND $3::text IS DISTINCT FROM phone THEN $3 ELSE phone2 END,
             email = coalesce(email, $4), address = coalesce(address, $5), birth_day = coalesce(birth_day, $6), birth_month = coalesce(birth_month, $7), birth_year = coalesce(birth_year, $8),
             first_visit_on = CASE WHEN first_visit_on IS NULL OR first_visit_on > $9::date THEN coalesce($9::date, first_visit_on) ELSE first_visit_on END,
             how_joined = coalesce(how_joined, $10), occupation = coalesce(occupation, $11), notes = coalesce(notes, $12),
             status = CASE WHEN $13::boolean THEN $14 ELSE status END, updated_at = now()
           WHERE id = $1`,
          [id, phone, phone2, p.email ?? null, p.address ?? null, p.birth_day ?? null, p.birth_month ?? null, p.birth_year ?? null, p.first_visit_on ?? null, p.how_joined ?? null, p.occupation ?? null, p.notes ?? null, !!upgrade, p.status],
        );
      } else {
        id = await insertPerson(q, ctx, {
          first_name: p.first_name.trim(), last_name: p.last_name.trim(), phone, phone2, email: p.email ?? null, address: p.address ?? null,
          birth_day: p.birth_day ?? null, birth_month: p.birth_month ?? null, birth_year: p.birth_year ?? null, status: p.status, first_visit_on: p.first_visit_on ?? null,
          how_joined: p.how_joined ?? null, occupation: p.occupation ?? null, notes: p.notes ?? null, labels: p.labels ?? [], source: p.source, external_ids: { legacy: p.key },
        } as never);
        dir.add(id, p.first_name.trim(), p.last_name.trim(), null, p.status, [phone, phone2], []);
        created++;
      }
      for (const a of p.aliases ?? []) if (a.toLowerCase() !== `${p.first_name} ${p.last_name}`.trim().toLowerCase()) await q.query(`INSERT INTO person_aliases (person_id, alias) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [id, a]);
      await remember(q, p.key, 'people', id);
    }
    await audit(q, ctx, 'import', 'people', null, `Imported people from the old sheets: ${created} added, ${matched} matched to existing records`);
    return { created, matched };
  });
}, { maxBody: MAX });

route('POST', '/api/import/interactions', async (ctx) => {
  need(ctx, 'import.run', 'people.edit');
  const b = await ctx.body(z.object({ items: z.array(z.object({ key: s, person_key: s, kind: z.enum(['visit', 'note', 'follow_up']), summary: s, details: ns, occurred_on: date })).max(1000) }));
  return tx(async (q) => {
    const ids = await keys(q, b.items.map((i) => i.person_key));
    let n = 0;
    for (const i of b.items) {
      const pid = ids.get(i.person_key);
      if (!pid) continue;
      await q.query(
        `INSERT INTO interactions (person_id, kind, summary, details, occurred_at, done_at, source, external_id, created_by) VALUES ($1, $2, $3, $4, $5, $5, 'import', $6, $7)
         ON CONFLICT (source, external_id) WHERE external_id IS NOT NULL DO UPDATE SET summary = EXCLUDED.summary, details = EXCLUDED.details`,
        [pid, i.kind, i.summary, i.details ?? null, `${i.occurred_on}T12:00:00Z`, i.key, ctx.user!.id],
      );
      n++;
    }
    return { saved: n };
  });
}, { maxBody: MAX });

route('POST', '/api/import/occupations', async (ctx) => {
  need(ctx, 'import.run', 'people.edit');
  const b = await ctx.body(z.object({ items: z.array(z.object({ name: s, occupation: s })).max(1000) }));
  return tx(async (q) => {
    const dir = await Directory.load(q);
    let n = 0;
    for (const i of b.items) {
      const id = dir.find(i.name);
      if (!id) continue;
      await q.query(`UPDATE people SET occupation = coalesce(occupation, $2) WHERE id = $1`, [id, i.occupation.slice(0, 120)]);
      n++;
    }
    return { saved: n, unmatched: unmatchedList(dir) };
  });
}, { maxBody: MAX });

// ------------------------------------------------------------------ services and events
const EventItem = z.object({
  key: s, kind: z.enum(['sunday_service', 'midweek_service', 'special_service', 'event']), title: s, date, start: ns, end: ns, message_title: ns, preacher: ns,
  special_activities: ns, special_visitor: ns, notes: ns,
  roles: z.array(z.object({ role: s, duty: z.object({ group: s, name: s }).optional(), names: z.array(s) })).max(80),
  attendance: z.object({ men: z.number().int().min(0), women: z.number().int().min(0), children: z.number().int().min(0), first_timers: z.number().int().min(0), breakdown: z.record(z.string(), z.number()), notes: ns }).optional(),
  attendees: z.array(z.object({ name: s, phone: ns, email: ns, person_key: ns, registered: z.boolean(), present: z.boolean(), answers: z.record(z.string(), z.union([z.string(), z.number()])).optional() })).max(2000).optional(),
  dateUnknown: z.boolean().optional(),
});

route('POST', '/api/import/events', async (ctx) => {
  need(ctx, 'import.run', 'services.edit');
  const b = await ctx.body(z.object({ items: z.array(EventItem).max(400) }));
  return tx(async (q) => {
    const dir = await Directory.load(q);
    const duties = await q.query<{ id: string; name: string; group_name: string | null }>(`SELECT id, name, group_name FROM duty_roles`);
    const dutyId = async (g: string, n: string) => {
      let d = duties.find((x) => (x.group_name ?? '').toLowerCase() === g.toLowerCase() && x.name.toLowerCase() === n.toLowerCase());
      if (!d) {
        const [r] = await q.query<{ id: string }>(`INSERT INTO duty_roles (name, group_name, sort, active) VALUES ($1, $2, 200, false) RETURNING id`, [n, g]);
        d = { id: r.id, name: n, group_name: g };
        duties.push(d);
      }
      return d.id;
    };
    const personKeys = await keys(q, b.items.flatMap((e) => (e.attendees ?? []).map((a) => a.person_key).filter(Boolean) as string[]));
    let n = 0;
    for (const e of b.items) {
      const starts = `${e.date}T${e.start ?? (e.kind === 'midweek_service' ? '18:30' : '07:30')}:00Z`;
      const ends = e.end ? `${e.date}T${e.end}:00Z` : null;
      const preacherId = dir.find(e.preacher, { count: false });
      const [ev] = await q.query<{ id: string }>(
        `INSERT INTO events (kind, title, starts_at, ends_at, message_title, preacher_id, preacher_name, special_activities, special_visitor, notes, legacy_key, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (legacy_key) DO UPDATE SET starts_at = EXCLUDED.starts_at, ends_at = coalesce(EXCLUDED.ends_at, events.ends_at), message_title = coalesce(EXCLUDED.message_title, events.message_title),
           preacher_id = coalesce(EXCLUDED.preacher_id, events.preacher_id), preacher_name = coalesce(EXCLUDED.preacher_name, events.preacher_name),
           special_activities = coalesce(EXCLUDED.special_activities, events.special_activities), special_visitor = coalesce(EXCLUDED.special_visitor, events.special_visitor),
           notes = coalesce(EXCLUDED.notes, events.notes), updated_at = now()
         RETURNING id`,
        [e.kind, e.title, starts, ends, e.message_title ?? null, preacherId, preacherId ? null : e.preacher ? cleanName(e.preacher) : null, e.special_activities ?? null, e.special_visitor ? cleanName(e.special_visitor) : null, e.notes ?? null, e.key, ctx.user!.id],
      );
      if (e.roles.length) {
        await q.query(`DELETE FROM event_roles WHERE event_id = $1`, [ev.id]);
        let sort = 0;
        for (const r of e.roles) {
          const did = r.duty ? await dutyId(r.duty.group, r.duty.name) : null;
          for (const nm of r.names) {
            const pid = dir.find(nm);
            await q.query(`INSERT INTO event_roles (event_id, duty_role_id, role, person_id, name, sort) VALUES ($1, $2, $3, $4, $5, $6)`, [ev.id, did, r.role, pid, pid ? null : cleanName(nm), sort++]);
          }
        }
      }
      if (e.attendance) {
        const a = e.attendance;
        await q.query(
          `INSERT INTO attendance_counts (event_id, men, women, children, first_timers, breakdown, notes, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (event_id) DO UPDATE SET men = EXCLUDED.men, women = EXCLUDED.women, children = EXCLUDED.children, first_timers = EXCLUDED.first_timers, breakdown = EXCLUDED.breakdown, notes = EXCLUDED.notes`,
          [ev.id, a.men, a.women, a.children, a.first_timers, JSON.stringify(a.breakdown), a.notes ?? null, ctx.user!.id],
        );
      }
      if (e.attendees) {
        await q.query(`DELETE FROM event_attendees WHERE event_id = $1`, [ev.id]);
        for (const at of e.attendees) {
          const pid = (at.person_key && personKeys.get(at.person_key)) || dir.byPhone(at.phone)?.id || dir.find(at.name, { count: false });
          if (pid && at.email) await q.query(`UPDATE people SET email = coalesce(email, $2) WHERE id = $1`, [pid, at.email]);
          await q.query(
            `INSERT INTO event_attendees (event_id, person_id, name, phone, email, registered, present, answers) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [ev.id, pid, cleanName(at.name), tidyPhone(at.phone), at.email ?? null, at.registered, at.present, JSON.stringify(at.answers ?? {})],
          );
        }
      }
      n++;
    }
    return { saved: n, unmatched: unmatchedList(dir) };
  });
}, { maxBody: MAX });

route('POST', '/api/import/teams', async (ctx) => {
  need(ctx, 'import.run', 'groups.manage');
  const b = await ctx.body(z.object({ items: z.array(z.object({ department: s, members: z.array(z.object({ name: s, role: z.enum(['leader', 'member']), title: ns })) })).max(100) }));
  return tx(async (q) => {
    const dir = await Directory.load(q);
    let n = 0;
    for (const t of b.items) {
      await q.query(`INSERT INTO departments (name, kind) VALUES ($1, 'team') ON CONFLICT DO NOTHING`, [t.department]);
      const [d] = await q.query<{ id: string }>(`SELECT id FROM departments WHERE lower(name) = lower($1)`, [t.department]);
      for (const m of t.members) {
        const pid = dir.find(m.name);
        if (!pid) continue;
        await q.query(
          `INSERT INTO department_members (department_id, person_id, role, title) VALUES ($1, $2, $3, $4)
           ON CONFLICT (department_id, person_id) DO UPDATE SET role = CASE WHEN EXCLUDED.role = 'leader' THEN 'leader' ELSE department_members.role END, title = coalesce(department_members.title, EXCLUDED.title)`,
          [d.id, pid, m.role, m.title ?? null],
        );
        n++;
      }
    }
    await audit(q, ctx, 'import', 'departments', null, `Imported ministry teams (${n} members)`);
    return { saved: n, unmatched: unmatchedList(dir) };
  });
}, { maxBody: MAX });

// ------------------------------------------------------------------ money
route('POST', '/api/import/accounts', async (ctx) => {
  need(ctx, 'import.run', 'finance.approve');
  const b = await ctx.body(z.object({
    accounts: z.array(z.object({ key: s, name: s, kind: z.enum(['cash', 'bank', 'investment', 'memo']), holder: ns, details: ns, active: z.boolean() })).max(50),
    loans: z.array(z.object({ key: s, lender: s, principal: z.number().positive(), taken_on: date, purpose: ns })).max(200).default([]),
  }));
  return tx(async (q) => {
    const dir = await Directory.load(q);
    for (const a of b.accounts) {
      const holder = dir.find(a.holder);
      await q.query(
        `INSERT INTO accounts (name, kind, holder_id, details, active, legacy_key, sort) VALUES ($1, $2, $3, $4, true, $5, (SELECT coalesce(max(sort), 0) + 1 FROM accounts))
         ON CONFLICT (legacy_key) DO UPDATE SET holder_id = coalesce(accounts.holder_id, EXCLUDED.holder_id)`,
        [a.name, a.kind, holder, a.details ?? null, a.key],
      );
    }
    for (const l of b.loans) {
      const pid = dir.find(l.lender);
      await q.query(
        `INSERT INTO loans (direction, person_id, party_name, principal, taken_on, purpose, legacy_key, created_by) VALUES ('borrowed', $1, $2, $3, $4, $5, $6, $7) ON CONFLICT (legacy_key) DO NOTHING`,
        [pid, pid ? null : l.lender, l.principal, l.taken_on, l.purpose ?? null, l.key, ctx.user!.id],
      );
    }
    return { ok: true, unmatched: unmatchedList(dir) };
  });
}, { maxBody: MAX });

const TxnItem = z.object({
  key: s, date, kind: z.enum(['income', 'expense', 'transfer']), amount: z.number().positive().max(1e10), currency: z.string().max(3).optional(), category: ns,
  account: s, to_account: ns, person: ns, description: s, notes: ns, review: ns, loan: ns,
});

route('POST', '/api/import/transactions', async (ctx) => {
  need(ctx, 'import.run', 'finance.approve');
  const b = await ctx.body(z.object({ items: z.array(TxnItem).max(800) }));
  return tx(async (q) => {
    const dir = await Directory.load(q);
    const accounts = new Map((await q.query<{ legacy_key: string; id: string }>(`SELECT legacy_key, id FROM accounts WHERE legacy_key IS NOT NULL`)).map((a) => [a.legacy_key, a.id]));
    const loans = new Map((await q.query<{ legacy_key: string; id: string }>(`SELECT legacy_key, id FROM loans WHERE legacy_key IS NOT NULL`)).map((a) => [a.legacy_key, a.id]));
    const cats = await q.query<{ id: string; name: string; direction: string }>(`SELECT id, name, direction FROM categories`);
    const catId = async (name: string, direction: string) => {
      let c = cats.find((x) => x.direction === direction && x.name.toLowerCase() === name.toLowerCase());
      if (!c) {
        const [r] = await q.query<{ id: string }>(`INSERT INTO categories (name, direction, group_name, sort) VALUES ($1, $2, 'Finance', 990) ON CONFLICT DO NOTHING RETURNING id`, [name, direction]);
        const id = r?.id ?? (await q.query<{ id: string }>(`SELECT id FROM categories WHERE direction = $1 AND lower(name) = lower($2)`, [direction, name]))[0].id;
        c = { id, name, direction };
        cats.push(c);
      }
      return c.id;
    };
    const rows = [];
    for (const t of b.items) {
      const account = accounts.get(t.account);
      if (!account) fail(400, `Unknown account in the import (${t.account}). Import the accounts first.`);
      const to = t.to_account ? accounts.get(t.to_account) : null;
      if (t.kind === 'transfer' && !to) fail(400, `Unknown account in the import (${t.to_account}).`);
      const giving = t.kind === 'income' && /tithe|seed|thanksgiving|loan/i.test(t.category ?? '');
      const pid = t.person ? dir.find(t.person, { count: giving }) : null;
      rows.push({
        legacy_key: t.key, occurred_on: t.date, kind: t.kind, amount: t.amount, currency: t.currency ?? 'GHS',
        category_id: t.kind === 'transfer' ? null : await catId(t.category || (t.kind === 'income' ? 'Other income' : 'General expense'), t.kind),
        account_id: account, to_account_id: t.kind === 'transfer' ? to : null, person_id: pid, party_name: pid ? null : t.person ? cleanName(t.person) : null,
        description: t.description.slice(0, 300), notes: [t.notes, t.review].filter(Boolean).join(' · ') || null, needs_review: !!t.review, loan_id: t.loan ? loans.get(t.loan) ?? null : null,
      });
    }
    const res = await q.query<{ inserted: boolean }>(
      `INSERT INTO transactions (legacy_key, occurred_on, kind, amount, currency, category_id, account_id, to_account_id, person_id, party_name, description, notes, needs_review, loan_id,
         status, source, created_by, approved_by, approved_at)
       SELECT x.legacy_key, x.occurred_on, x.kind, x.amount, x.currency, x.category_id, x.account_id, x.to_account_id, x.person_id, x.party_name, x.description, x.notes, x.needs_review, x.loan_id,
         'posted', 'import', $2, $2, now()
       FROM jsonb_to_recordset($1::jsonb) AS x(legacy_key text, occurred_on date, kind text, amount numeric, currency text, category_id uuid, account_id uuid, to_account_id uuid,
         person_id uuid, party_name text, description text, notes text, needs_review boolean, loan_id uuid)
       ON CONFLICT (legacy_key) DO UPDATE SET person_id = coalesce(transactions.person_id, EXCLUDED.person_id),
         party_name = CASE WHEN coalesce(transactions.person_id, EXCLUDED.person_id) IS NULL THEN transactions.party_name ELSE NULL END
       RETURNING (xmax = 0) AS inserted`,
      [JSON.stringify(rows), ctx.user!.id],
    );
    const inserted = res.filter((r) => r.inserted).length;
    return { saved: inserted, updated: res.length - inserted, unmatched: unmatchedList(dir) };
  });
}, { maxBody: MAX });

route('POST', '/api/import/gifts-assets', async (ctx) => {
  need(ctx, 'import.run', 'finance.record');
  const b = await ctx.body(z.object({
    gifts: z.array(z.object({ key: s, date, giver: s, item: s, quantity: z.number().nullish(), value: z.number().nullish(), notes: ns })).max(500),
    assets: z.array(z.object({ key: s, name: s, model: ns, serial_no: ns, acquired_on: date.nullish() })).max(500),
  }));
  return tx(async (q) => {
    const dir = await Directory.load(q);
    for (const g of b.gifts) {
      const pid = dir.find(g.giver);
      await q.query(
        `INSERT INTO in_kind_gifts (given_on, person_id, giver_name, item, quantity, estimated_value, notes, legacy_key, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (legacy_key) DO UPDATE SET person_id = coalesce(in_kind_gifts.person_id, EXCLUDED.person_id)`,
        [g.date, pid, pid ? null : g.giver, g.item, g.quantity ?? null, g.value ?? null, g.notes ?? null, g.key, ctx.user!.id],
      );
    }
    for (const a of b.assets)
      await q.query(`INSERT INTO assets (name, model, serial_no, acquired_on, condition, legacy_key) VALUES ($1, $2, $3, $4, 'good', $5) ON CONFLICT (legacy_key) DO NOTHING`, [a.name, a.model ?? null, a.serial_no ?? null, a.acquired_on ?? null, a.key]);
    return { ok: true, unmatched: unmatchedList(dir) };
  });
}, { maxBody: MAX });

/** Last step: close accounts that are only history, and log the import. */
route('POST', '/api/import/finish', async (ctx) => {
  need(ctx, 'import.run');
  const b = await ctx.body(z.object({ closeAccounts: z.array(s).max(50), summary: z.string().max(2000) }));
  await ctx.q.query(`UPDATE accounts SET active = false WHERE legacy_key = ANY($1)`, [b.closeAccounts]);
  await audit(ctx.q, ctx, 'import', 'records', null, `Imported the old spreadsheets: ${b.summary}`);
  const [counts] = await ctx.q.query(
    `SELECT (SELECT count(*) FROM people WHERE archived_at IS NULL)::int AS people, (SELECT count(*) FROM events)::int AS events,
       (SELECT count(*) FROM transactions)::int AS transactions, (SELECT count(*) FROM transactions WHERE needs_review AND status <> 'void')::int AS to_review,
       (SELECT count(*) FROM people WHERE 'Check details' = ANY(labels))::int AS to_check`,
  );
  return { counts };
});

/** Shown before importing: is there anything already? */
route('GET', '/api/import/status', async (ctx: Ctx) => {
  need(ctx, 'import.run');
  const [r] = await ctx.q.query(`SELECT (SELECT count(*) FROM legacy_keys)::int AS imported_before, (SELECT max(created_at) FROM legacy_keys) AS last_import, (SELECT count(*) FROM people)::int AS people, (SELECT count(*) FROM transactions)::int AS transactions`);
  return r;
});
