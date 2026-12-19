/** People: members, visitors and contacts, their groups, notes and follow-ups. */
import { z } from 'zod';
import { STATUSES, tidyPhone } from '../../shared/model.js';
import { audit, diff, snapshot } from '../audit.js';
import { can, need } from '../auth.js';
import type { Db } from '../db.js';
import { fail, route, type Ctx } from '../http.js';
import { maskContact, paging, Params, peopleScope } from '../scope.js';

const opt = <T extends z.ZodType>(s: T) => s.nullish();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2025-03-30');
const text = (max = 200) => z.string().trim().max(max);

export const PersonInput = z.object({
  title: opt(text(20)),
  first_name: text(80).min(1, 'First name is needed'),
  last_name: text(120).default(''),
  preferred_name: opt(text(80)),
  gender: opt(z.enum(['male', 'female'])),
  birth_day: opt(z.number().int().min(1).max(31)),
  birth_month: opt(z.number().int().min(1).max(12)),
  birth_year: opt(z.number().int().min(1900).max(2100)),
  marital_status: opt(z.enum(['single', 'married', 'widowed', 'divorced', 'separated'])),
  phone: opt(text(40)),
  phone2: opt(text(40)),
  email: opt(z.union([z.email(), z.literal('')])),
  address: opt(text(300)),
  digital_address: opt(text(20)),
  occupation: opt(text(120)),
  status: z.enum(STATUSES.map((s) => s.value) as [string, ...string[]]).default('member'),
  joined_on: opt(date),
  first_visit_on: opt(date),
  baptized_on: opt(date),
  how_joined: opt(text(80)),
  invited_by: opt(z.uuid()),
  family_id: opt(z.uuid()),
  family_role: opt(text(40)),
  emergency_name: opt(text(120)),
  emergency_phone: opt(text(40)),
  notes: opt(text(5000)),
  labels: z.array(text(40)).max(30).default([]),
  custom: z.record(z.string(), z.union([z.string().max(500), z.number(), z.boolean(), z.null()])).default({}),
});
export type PersonInputT = z.infer<typeof PersonInput>;

const FIELDS = Object.keys(PersonInput.shape) as (keyof PersonInputT)[];

function clean(b: Partial<PersonInputT>): Partial<PersonInputT> {
  const out: Record<string, unknown> = { ...b };
  for (const k of ['phone', 'phone2', 'emergency_phone'] as const) if (typeof out[k] === 'string') out[k] = tidyPhone(out[k]) ?? ((out[k] as string).trim() || null);
  if (out.email === '') out.email = null;
  if (typeof out.digital_address === 'string') out.digital_address = (out.digital_address as string).toUpperCase().replace(/\s+/g, '') || null;
  for (const [k, v] of Object.entries(out)) if (v === '') out[k] = null;
  if (out.last_name === null) out.last_name = '';
  return out as Partial<PersonInputT>;
}

/** Gives members a number (FFIM-0001) the first time they become a member. */
async function ensureMemberNo(q: Db, id: string) {
  await q.query(
    `UPDATE people SET member_no = (SELECT coalesce((SELECT value->>'short_name' FROM settings WHERE key = 'church'), 'MEM') || '-' || lpad(nextval('member_no_seq')::text, 4, '0'))
     WHERE id = $1 AND member_no IS NULL AND status IN ('new', 'member', 'inactive')`,
    [id],
  );
}

export async function insertPerson(q: Db, ctx: Ctx | null, b: Partial<PersonInputT> & { source?: string; external_ids?: Record<string, string> }) {
  const c = clean(b);
  const cols = FIELDS.filter((f) => c[f] !== undefined);
  const p = new Params();
  const vals = cols.map((f) => p.add(f === 'custom' ? JSON.stringify(c[f]) : c[f]));
  const [row] = await q.query<{ id: string }>(
    `INSERT INTO people (${[...cols, 'source', 'external_ids', 'created_by', 'updated_by'].join(', ')})
     VALUES (${[...vals, p.add(b.source ?? 'manual'), p.add(JSON.stringify(b.external_ids ?? {})), p.add(ctx?.user?.id ?? null), p.add(ctx?.user?.id ?? null)].join(', ')})
     RETURNING id`,
    p.values,
  );
  await ensureMemberNo(q, row.id);
  return row.id;
}

/** Possible duplicates: same phone, or same first and last name. */
export async function findDuplicates(q: Db, b: { first_name?: string; last_name?: string; phone?: string | null; phone2?: string | null }, excludeId?: string) {
  const phones = [b.phone, b.phone2].map((x) => tidyPhone(x)).filter(Boolean);
  return q.query<{ id: string; first_name: string; last_name: string; status: string; member_no: string | null; phone: string | null }>(
    `SELECT id, first_name, last_name, status, member_no, phone FROM people
     WHERE archived_at IS NULL AND ($4::uuid IS NULL OR id <> $4)
       AND ((cardinality($1::text[]) > 0 AND (phone = ANY($1) OR phone2 = ANY($1)))
         OR (lower(first_name) = lower($2) AND lower(last_name) = lower($3) AND $2 <> ''))
     LIMIT 5`,
    [phones, b.first_name ?? '', b.last_name ?? '', excludeId ?? null],
  );
}

async function loadPerson(ctx: Ctx, id: string) {
  const p = new Params();
  const scope = peopleScope(ctx, p);
  const [row] = await ctx.q.query<Record<string, unknown>>(`SELECT p.* FROM people p WHERE p.id = ${p.add(id)} AND ${scope}`, p.values);
  if (!row) fail(404, 'Person not found');
  return row;
}

// ------------------------------------------------------------------ list & search
route('GET', '/api/people', async (ctx) => {
  need(ctx, 'people.view');
  const { limit, offset } = paging(ctx, 500);
  const p = new Params();
  const where = [peopleScope(ctx, p)];
  const s = ctx.query.get('q')?.trim();
  if (s) {
    const like = p.add(`%${s.toLowerCase()}%`);
    const digits = s.replace(/\D/g, '');
    where.push(`(lower(p.first_name || ' ' || p.last_name) LIKE ${like} OR lower(coalesce(p.preferred_name, '')) LIKE ${like}
      OR lower(coalesce(p.member_no, '')) LIKE ${like} OR EXISTS (SELECT 1 FROM person_aliases a WHERE a.person_id = p.id AND lower(a.alias) LIKE ${like})
      ${digits.length >= 4 && can(ctx, 'people.contact') ? `OR replace(coalesce(p.phone, '') || coalesce(p.phone2, ''), ' ', '') LIKE ${p.add(`%${digits.slice(-9)}%`)}` : ''})`);
  }
  const statuses = ctx.query.getAll('status').filter(Boolean);
  if (statuses.length) where.push(`p.status = ANY(${p.add(statuses)})`);
  const dept = ctx.query.get('department');
  if (dept) where.push(`EXISTS (SELECT 1 FROM department_members dm WHERE dm.person_id = p.id AND dm.department_id = ${p.add(dept)})`);
  const cell = ctx.query.get('cell');
  if (cell === 'none') where.push(`NOT EXISTS (SELECT 1 FROM cell_members cm WHERE cm.person_id = p.id)`);
  else if (cell) where.push(`EXISTS (SELECT 1 FROM cell_members cm WHERE cm.person_id = p.id AND cm.cell_id = ${p.add(cell)})`);
  const label = ctx.query.get('label');
  if (label) where.push(`${p.add(label)} = ANY(p.labels)`);
  const missing = ctx.query.get('missing');
  if (missing === 'phone') where.push(`p.phone IS NULL`);
  if (missing === 'birthday') where.push(`p.birth_month IS NULL`);
  if (missing === 'joined') where.push(`p.joined_on IS NULL`);
  if (missing === 'gender') where.push(`p.gender IS NULL`);
  if (missing === 'department') where.push(`NOT EXISTS (SELECT 1 FROM department_members dm WHERE dm.person_id = p.id)`);
  where.push(ctx.query.get('archived') === '1' ? `p.archived_at IS NOT NULL` : `p.archived_at IS NULL`);
  const sort = ctx.query.get('sort');
  const order =
    sort === 'joined' ? 'p.joined_on DESC NULLS LAST' : sort === 'recent' ? 'p.created_at DESC' : sort === 'birthday' ? 'p.birth_month NULLS LAST, p.birth_day' : 'lower(p.first_name), lower(p.last_name)';

  const rows = await ctx.q.query<Record<string, unknown>>(
    `SELECT p.id, p.member_no, p.title, p.first_name, p.last_name, p.preferred_name, p.gender, p.status, p.phone, p.email, p.address,
            p.birth_day, p.birth_month, p.joined_on, p.labels, p.archived_at, p.created_at,
            (SELECT coalesce(json_agg(json_build_object('id', d.id, 'name', d.name, 'role', dm.role) ORDER BY d.name), '[]')
               FROM department_members dm JOIN departments d ON d.id = dm.department_id WHERE dm.person_id = p.id) AS departments,
            (SELECT c.name FROM cell_members cm JOIN cells c ON c.id = cm.cell_id WHERE cm.person_id = p.id) AS cell,
            count(*) OVER () AS total
     FROM people p WHERE ${where.join(' AND ')}
     ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`,
    p.values,
  );
  const pc = new Params();
  const counts = await ctx.q.query<{ status: string; n: string }>(
    `SELECT p.status, count(*) AS n FROM people p WHERE p.archived_at IS NULL AND ${peopleScope(ctx, pc)} GROUP BY p.status`,
    pc.values,
  );
  return {
    people: rows.map((r) => {
      const { total, ...rest } = r;
      void total;
      return maskContact(ctx, rest);
    }),
    total: Number(rows[0]?.total ?? 0),
    counts: Object.fromEntries(counts.map((c) => [c.status, Number(c.n)])),
  };
});

/** Quick lookup for pickers (names only). */
route('GET', '/api/people/lookup', async (ctx) => {
  need(ctx, 'people.view');
  const s = (ctx.query.get('q') ?? '').trim().toLowerCase();
  const p = new Params();
  const scope = peopleScope(ctx, p);
  const like = p.add(`%${s}%`);
  const rows = await ctx.q.query(
    `SELECT p.id, p.first_name, p.last_name, p.preferred_name, p.member_no, p.status FROM people p
     WHERE p.archived_at IS NULL AND ${scope} AND (${like} = '%%' OR lower(p.first_name || ' ' || p.last_name) LIKE ${like}
        OR EXISTS (SELECT 1 FROM person_aliases a WHERE a.person_id = p.id AND lower(a.alias) LIKE ${like}))
     ORDER BY (p.status IN ('member', 'new')) DESC, lower(p.first_name) LIMIT 15`,
    p.values,
  );
  return { people: rows };
});

route('GET', '/api/people/:id', async (ctx) => {
  need(ctx, 'people.view');
  const person = await loadPerson(ctx, ctx.params.id);
  const id = ctx.params.id;
  const [aliases, departments, positions, cell, family, interactions, served, attended] = await Promise.all([
    ctx.q.query<{ alias: string }>(`SELECT alias FROM person_aliases WHERE person_id = $1 ORDER BY alias`, [id]),
    ctx.q.query(`SELECT d.id, d.name, d.kind, dm.role, dm.title, dm.since FROM department_members dm JOIN departments d ON d.id = dm.department_id WHERE dm.person_id = $1 ORDER BY d.name`, [id]),
    ctx.q.query(`SELECT po.id, po.name, pp.since, pp.until FROM person_positions pp JOIN positions po ON po.id = pp.position_id WHERE pp.person_id = $1 ORDER BY po.sort`, [id]),
    ctx.q.query(`SELECT c.id, c.name, (c.leader_id = $1) AS is_leader FROM cell_members cm JOIN cells c ON c.id = cm.cell_id WHERE cm.person_id = $1`, [id]),
    person.family_id
      ? ctx.q.query(`SELECT id, first_name, last_name, family_role, status FROM people WHERE family_id = $1 AND id <> $2 AND archived_at IS NULL`, [person.family_id, id])
      : Promise.resolve([]),
    ctx.q.query(
      `SELECT i.*, u.display_name AS created_by_name FROM interactions i LEFT JOIN users u ON u.id = i.created_by WHERE i.person_id = $1 ORDER BY i.occurred_at DESC LIMIT 100`,
      [id],
    ),
    ctx.q.query(
      `SELECT e.id, e.title, e.kind, e.starts_at, coalesce(dr.group_name || ' – ' || er.role, er.role) AS role FROM event_roles er JOIN events e ON e.id = er.event_id
       LEFT JOIN duty_roles dr ON dr.id = er.duty_role_id WHERE er.person_id = $1 ORDER BY e.starts_at DESC LIMIT 30`,
      [id],
    ),
    ctx.q.query(`SELECT e.id, e.title, e.kind, e.starts_at, ea.present, ea.registered FROM event_attendees ea JOIN events e ON e.id = ea.event_id WHERE ea.person_id = $1 ORDER BY e.starts_at DESC LIMIT 30`, [id]),
  ]);
  let giving: unknown = null;
  if (can(ctx, 'giving.view')) {
    const [byYear, recent] = await Promise.all([
      ctx.q.query(
        `SELECT extract(year FROM t.occurred_on)::int AS year, c.name AS category, sum(t.amount * t.fx_rate)::float AS total, count(*)::int AS times
         FROM transactions t JOIN categories c ON c.id = t.category_id
         WHERE t.person_id = $1 AND t.kind = 'income' AND t.status = 'posted' GROUP BY 1, 2 ORDER BY 1 DESC, 2`,
        [id],
      ),
      ctx.q.query(
        `SELECT t.id, t.txn_no, t.occurred_on, t.amount, t.currency, c.name AS category, t.description FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
         WHERE t.person_id = $1 AND t.status <> 'void' ORDER BY t.occurred_on DESC LIMIT 25`,
        [id],
      ),
    ]);
    giving = { byYear, recent };
  }
  let history: unknown = null;
  if (can(ctx, 'audit.view'))
    history = await ctx.q.query(`SELECT id, at, user_name, action, summary, changes FROM audit_log WHERE entity = 'people' AND entity_id = $1 ORDER BY id DESC LIMIT 30`, [id]);
  const login = await ctx.q.query(`SELECT id, username FROM users WHERE person_id = $1`, [id]);
  return {
    person: maskContact(ctx, person),
    aliases: aliases.map((a) => a.alias),
    departments,
    positions,
    cell: cell[0] ?? null,
    family,
    interactions,
    served,
    attended,
    giving,
    history,
    login: can(ctx, 'users.manage') ? login[0] ?? null : null,
  };
});

// ------------------------------------------------------------------ create / edit
route('POST', '/api/people', async (ctx) => {
  need(ctx, 'people.edit');
  const b = await ctx.body(PersonInput.extend({ force: z.boolean().optional() }));
  if (!b.force) {
    const dupes = await findDuplicates(ctx.q, clean(b) as never);
    if (dupes.length) fail(409, 'Someone with the same name or phone is already saved.', { duplicates: dupes });
  }
  const id = await insertPerson(ctx.q, ctx, b);
  await audit(ctx.q, ctx, 'create', 'people', id, `Added ${b.first_name} ${b.last_name}`.trim(), snapshot(clean(b) as never));
  return { id };
});

route('PATCH', '/api/people/:id', async (ctx) => {
  need(ctx, 'people.edit');
  const before = await loadPerson(ctx, ctx.params.id);
  const b = clean(await ctx.body(PersonInput.partial()));
  // Without permission to see contact details, you can't change them either
  if (!can(ctx, 'people.contact')) for (const f of ['phone', 'phone2', 'email', 'address', 'digital_address', 'birth_day', 'birth_month', 'birth_year', 'emergency_name', 'emergency_phone'] as const) delete b[f];
  const keys = FIELDS.filter((f) => b[f] !== undefined);
  if (!keys.length) return { ok: true };
  const p = new Params();
  const sets = keys.map((k) => `${k} = ${p.add(k === 'custom' ? JSON.stringify(b[k]) : b[k])}`);
  const [after] = await ctx.q.query<Record<string, unknown>>(
    `UPDATE people SET ${sets.join(', ')}, updated_at = now(), updated_by = ${p.add(ctx.user!.id)} WHERE id = ${p.add(ctx.params.id)} RETURNING *`,
    p.values,
  );
  await ensureMemberNo(ctx.q, ctx.params.id);
  const changes = diff(before, after);
  if (Object.keys(changes).length) await audit(ctx.q, ctx, 'update', 'people', ctx.params.id, `Edited ${after.first_name} ${after.last_name}`, changes);
  return { ok: true };
});

/** Departments, positions and cell for one person, saved together. */
route('PUT', '/api/people/:id/groups', async (ctx) => {
  need(ctx, 'groups.manage');
  await loadPerson(ctx, ctx.params.id);
  const b = await ctx.body(
    z.object({
      departments: z.array(z.object({ id: z.uuid(), role: z.enum(['leader', 'assistant', 'member']).default('member'), title: opt(text(80)), since: opt(date) })).max(50),
      positions: z.array(z.object({ id: z.uuid(), since: opt(date) })).max(20),
      cell_id: z.uuid().nullable(),
    }),
  );
  const id = ctx.params.id;
  const before = {
    departments: await ctx.q.query(`SELECT department_id, role FROM department_members WHERE person_id = $1 ORDER BY 1`, [id]),
    positions: await ctx.q.query(`SELECT position_id FROM person_positions WHERE person_id = $1 ORDER BY 1`, [id]),
    cell: (await ctx.q.query<{ cell_id: string }>(`SELECT cell_id FROM cell_members WHERE person_id = $1`, [id]))[0]?.cell_id ?? null,
  };
  await ctx.q.query(`DELETE FROM department_members WHERE person_id = $1 AND NOT (department_id = ANY($2::uuid[]))`, [id, b.departments.map((d) => d.id)]);
  for (const d of b.departments)
    await ctx.q.query(
      `INSERT INTO department_members (department_id, person_id, role, title, since) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (department_id, person_id) DO UPDATE SET role = EXCLUDED.role, title = EXCLUDED.title, since = coalesce(EXCLUDED.since, department_members.since)`,
      [d.id, id, d.role, d.title ?? null, d.since ?? null],
    );
  await ctx.q.query(`DELETE FROM person_positions WHERE person_id = $1 AND NOT (position_id = ANY($2::uuid[]))`, [id, b.positions.map((x) => x.id)]);
  for (const x of b.positions)
    await ctx.q.query(`INSERT INTO person_positions (person_id, position_id, since) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [id, x.id, x.since ?? null]);
  await ctx.q.query(`DELETE FROM cell_members WHERE person_id = $1 AND cell_id IS DISTINCT FROM $2`, [id, b.cell_id]);
  if (b.cell_id) await ctx.q.query(`INSERT INTO cell_members (cell_id, person_id, joined_on) VALUES ($1, $2, current_date) ON CONFLICT DO NOTHING`, [b.cell_id, id]);
  await audit(ctx.q, ctx, 'update', 'people', id, 'Changed departments, positions or cell', {
    departments: [before.departments, b.departments.map((d) => ({ department_id: d.id, role: d.role }))],
    positions: [before.positions, b.positions.map((x) => x.id)],
    cell: [before.cell, b.cell_id],
  });
  return { ok: true };
});

route('POST', '/api/people/:id/archive', async (ctx) => {
  need(ctx, 'people.delete');
  const b = await ctx.body(z.object({ archived: z.boolean(), reason: opt(text(300)) }));
  const person = await loadPerson(ctx, ctx.params.id);
  await ctx.q.query(`UPDATE people SET archived_at = ${b.archived ? 'now()' : 'NULL'}, updated_at = now(), updated_by = $2 WHERE id = $1`, [ctx.params.id, ctx.user!.id]);
  await audit(ctx.q, ctx, b.archived ? 'archive' : 'restore', 'people', ctx.params.id, `${b.archived ? 'Archived' : 'Restored'} ${person.first_name} ${person.last_name}${b.reason ? `: ${b.reason}` : ''}`);
  return { ok: true };
});

/** Merge a duplicate into another person: every record moves over, the duplicate is archived. */
route('POST', '/api/people/:id/merge', async (ctx) => {
  need(ctx, 'people.delete');
  const b = await ctx.body(z.object({ into: z.uuid() }));
  const from = ctx.params.id;
  if (from === b.into) fail(400, 'Pick a different person to merge into.');
  const src = await loadPerson(ctx, from);
  const dst = await loadPerson(ctx, b.into);
  const q = ctx.q;
  const moves = [
    `UPDATE interactions SET person_id = $2 WHERE person_id = $1`,
    `UPDATE event_roles SET person_id = $2 WHERE person_id = $1`,
    `UPDATE transactions SET person_id = $2 WHERE person_id = $1`,
    `UPDATE loans SET person_id = $2 WHERE person_id = $1`,
    `UPDATE in_kind_gifts SET person_id = $2 WHERE person_id = $1`,
    `UPDATE assets SET custodian_id = $2 WHERE custodian_id = $1`,
    `UPDATE accounts SET holder_id = $2 WHERE holder_id = $1`,
    `UPDATE events SET preacher_id = $2 WHERE preacher_id = $1`,
    `UPDATE people SET invited_by = $2 WHERE invited_by = $1`,
    `UPDATE users SET person_id = $2 WHERE person_id = $1`,
    `UPDATE cells SET leader_id = $2 WHERE leader_id = $1`,
    `UPDATE cells SET assistant_id = $2 WHERE assistant_id = $1`,
    `INSERT INTO department_members (department_id, person_id, role, title, since) SELECT department_id, $2, role, title, since FROM department_members WHERE person_id = $1 ON CONFLICT DO NOTHING`,
    `DELETE FROM department_members WHERE person_id = $1`,
    `INSERT INTO person_positions (person_id, position_id, since, until) SELECT $2, position_id, since, until FROM person_positions WHERE person_id = $1 ON CONFLICT DO NOTHING`,
    `DELETE FROM person_positions WHERE person_id = $1`,
    `INSERT INTO cell_members (cell_id, person_id, joined_on) SELECT cell_id, $2, joined_on FROM cell_members WHERE person_id = $1 AND NOT EXISTS (SELECT 1 FROM cell_members WHERE person_id = $2) ON CONFLICT DO NOTHING`,
    `DELETE FROM cell_members WHERE person_id = $1`,
    `UPDATE event_attendees SET person_id = $2 WHERE person_id = $1 AND NOT EXISTS (SELECT 1 FROM event_attendees x WHERE x.event_id = event_attendees.event_id AND x.person_id = $2)`,
    `INSERT INTO person_aliases (person_id, alias) SELECT $2, alias FROM person_aliases WHERE person_id = $1 ON CONFLICT DO NOTHING`,
  ];
  for (const m of moves) await q.query(m, [from, b.into]);
  const name = `${src.first_name} ${src.last_name}`.trim();
  if (name && name.toLowerCase() !== `${dst.first_name} ${dst.last_name}`.trim().toLowerCase())
    await q.query(`INSERT INTO person_aliases (person_id, alias) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [b.into, name]);
  // fill gaps in the kept record from the duplicate
  await q.query(
    `UPDATE people d SET
       phone = coalesce(d.phone, s.phone), phone2 = coalesce(d.phone2, CASE WHEN s.phone IS DISTINCT FROM d.phone THEN s.phone END, s.phone2),
       email = coalesce(d.email, s.email), address = coalesce(d.address, s.address), digital_address = coalesce(d.digital_address, s.digital_address),
       birth_day = coalesce(d.birth_day, s.birth_day), birth_month = coalesce(d.birth_month, s.birth_month), birth_year = coalesce(d.birth_year, s.birth_year),
       gender = coalesce(d.gender, s.gender), joined_on = least(d.joined_on, s.joined_on), first_visit_on = least(d.first_visit_on, s.first_visit_on),
       occupation = coalesce(d.occupation, s.occupation), labels = (SELECT array(SELECT DISTINCT unnest(d.labels || s.labels))),
       external_ids = s.external_ids || d.external_ids, updated_at = now()
     FROM people s WHERE d.id = $2 AND s.id = $1`,
    [from, b.into],
  );
  await q.query(`UPDATE people SET archived_at = now(), notes = trim(coalesce(notes, '') || E'\\nMerged into ' || $2) WHERE id = $1`, [from, b.into]);
  await audit(ctx.q, ctx, 'merge', 'people', b.into, `Merged ${name} into ${dst.first_name} ${dst.last_name}`, { merged: from });
  return { ok: true };
});

route('GET', '/api/people-duplicates', async (ctx) => {
  need(ctx, 'people.view', 'people.delete');
  const rows = await ctx.q.query(
    `SELECT a.id AS a_id, a.first_name || ' ' || a.last_name AS a_name, a.status AS a_status, a.phone AS a_phone,
            b.id AS b_id, b.first_name || ' ' || b.last_name AS b_name, b.status AS b_status, b.phone AS b_phone,
            CASE WHEN a.phone IS NOT NULL AND (a.phone = b.phone OR a.phone = b.phone2) THEN 'Same phone number' ELSE 'Same name' END AS reason
     FROM people a JOIN people b ON a.id < b.id
     WHERE a.archived_at IS NULL AND b.archived_at IS NULL
       AND ((a.phone IS NOT NULL AND (a.phone = b.phone OR a.phone = b.phone2))
         OR (lower(a.first_name) = lower(b.first_name) AND lower(a.last_name) = lower(b.last_name) AND a.last_name <> ''))
     LIMIT 100`,
  );
  return { pairs: rows.map((r) => maskContact(ctx, r as Record<string, unknown>)) };
});

// ------------------------------------------------------------------ notes & follow-ups
const InteractionInput = z.object({
  kind: z.enum(['note', 'visit', 'call', 'follow_up', 'prayer', 'counselling', 'message']).default('note'),
  summary: text(500).min(1),
  details: opt(text(5000)),
  occurred_at: opt(z.iso.datetime({ offset: true })),
  due_on: opt(date),
  assigned_to: opt(z.uuid()),
});

route('POST', '/api/people/:id/interactions', async (ctx) => {
  need(ctx, 'people.edit');
  const person = await loadPerson(ctx, ctx.params.id);
  const b = await ctx.body(InteractionInput);
  const [row] = await ctx.q.query<{ id: string }>(
    `INSERT INTO interactions (person_id, kind, summary, details, occurred_at, due_on, assigned_to, created_by) VALUES ($1, $2, $3, $4, coalesce($5::timestamptz, now()), $6, $7, $8) RETURNING id`,
    [ctx.params.id, b.kind, b.summary, b.details ?? null, b.occurred_at ?? null, b.due_on ?? null, b.assigned_to ?? null, ctx.user!.id],
  );
  await audit(ctx.q, ctx, 'create', 'interactions', row.id, `${b.kind === 'follow_up' ? 'Follow-up' : 'Note'} for ${person.first_name} ${person.last_name}: ${b.summary}`);
  return { id: row.id };
});

route('PATCH', '/api/interactions/:id', async (ctx) => {
  need(ctx, 'people.edit');
  const b = await ctx.body(z.object({ done: z.boolean().optional(), summary: opt(text(500)), details: opt(text(5000)), due_on: opt(date) }));
  const [row] = await ctx.q.query<{ person_id: string }>(`SELECT person_id FROM interactions WHERE id = $1`, [ctx.params.id]);
  if (!row) fail(404, 'Not found');
  await loadPerson(ctx, row.person_id);
  await ctx.q.query(
    `UPDATE interactions SET done_at = CASE WHEN $2::boolean IS NULL THEN done_at WHEN $2 THEN coalesce(done_at, now()) ELSE NULL END,
       summary = coalesce($3, summary), details = coalesce($4, details), due_on = coalesce($5, due_on) WHERE id = $1`,
    [ctx.params.id, b.done ?? null, b.summary ?? null, b.details ?? null, b.due_on ?? null],
  );
  await audit(ctx.q, ctx, 'update', 'interactions', ctx.params.id, b.done ? 'Follow-up marked done' : 'Note edited');
  return { ok: true };
});

route('DELETE', '/api/interactions/:id', async (ctx) => {
  need(ctx, 'people.edit');
  const [row] = await ctx.q.query<{ person_id: string; summary: string }>(`SELECT person_id, summary FROM interactions WHERE id = $1`, [ctx.params.id]);
  if (!row) fail(404, 'Not found');
  await loadPerson(ctx, row.person_id);
  await ctx.q.query(`DELETE FROM interactions WHERE id = $1`, [ctx.params.id]);
  await audit(ctx.q, ctx, 'delete', 'interactions', ctx.params.id, `Deleted note: ${row.summary}`);
  return { ok: true };
});

/** Follow-ups still to do (mine first), plus first-timers nobody has followed up yet. */
route('GET', '/api/follow-ups', async (ctx) => {
  need(ctx, 'people.view');
  const p = new Params();
  const scope = peopleScope(ctx, p);
  const due = await ctx.q.query(
    `SELECT i.id, i.kind, i.summary, i.due_on, i.assigned_to, u.display_name AS assigned_name, p.id AS person_id, p.first_name, p.last_name, p.status
     FROM interactions i JOIN people p ON p.id = i.person_id LEFT JOIN users u ON u.id = i.assigned_to
     WHERE i.done_at IS NULL AND i.due_on IS NOT NULL AND p.archived_at IS NULL AND ${scope}
     ORDER BY (i.assigned_to = ${p.add(ctx.user!.id)}) DESC NULLS LAST, i.due_on LIMIT 200`,
    p.values,
  );
  const p2 = new Params();
  const newcomers = await ctx.q.query(
    `SELECT p.id, p.first_name, p.last_name, p.status, p.first_visit_on, p.created_at FROM people p
     WHERE p.archived_at IS NULL AND p.status IN ('visitor', 'potential', 'contact') AND ${peopleScope(ctx, p2)}
       AND coalesce(p.first_visit_on, CASE WHEN p.source LIKE 'import%' THEN NULL ELSE p.created_at::date END) > current_date - 60
       AND NOT EXISTS (SELECT 1 FROM interactions i WHERE i.person_id = p.id)
     ORDER BY coalesce(p.first_visit_on, p.created_at::date) DESC LIMIT 100`,
    p2.values,
  );
  return { due, newcomers };
});

route('GET', '/api/birthdays', async (ctx) => {
  need(ctx, 'people.view', 'people.contact');
  const month = Number(ctx.query.get('month')) || new Date().getMonth() + 1;
  const p = new Params();
  const rows = await ctx.q.query(
    `SELECT p.id, p.first_name, p.last_name, p.birth_day, p.birth_month, p.birth_year, p.phone, p.status FROM people p
     WHERE p.archived_at IS NULL AND p.birth_month = ${p.add(month)} AND p.status NOT IN ('deceased', 'moved') AND ${peopleScope(ctx, p)}
     ORDER BY p.birth_day NULLS LAST`,
    p.values,
  );
  return { month, people: rows };
});

route('POST', '/api/people/:id/aliases', async (ctx) => {
  need(ctx, 'people.edit');
  await loadPerson(ctx, ctx.params.id);
  const b = await ctx.body(z.object({ alias: text(120).min(2), remove: z.boolean().optional() }));
  if (b.remove) await ctx.q.query(`DELETE FROM person_aliases WHERE person_id = $1 AND alias = $2`, [ctx.params.id, b.alias]);
  else await ctx.q.query(`INSERT INTO person_aliases (person_id, alias) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [ctx.params.id, b.alias]);
  return { ok: true };
});
