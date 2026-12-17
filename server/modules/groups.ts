/** Departments (and ministries, teams, committees), church positions, cells and families. */
import { z } from 'zod';
import { audit, diff } from '../audit.js';
import { can, need } from '../auth.js';
import { fail, route, type Ctx } from '../http.js';
import { Params, peopleScope } from '../scope.js';

const text = (max = 200) => z.string().trim().max(max);
const opt = <T extends z.ZodType>(s: T) => s.nullish();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Leaders (and assistants) may see their own department or cell even without groups.manage. */
async function leads(ctx: Ctx, table: 'departments' | 'cells', id: string) {
  const me = ctx.user?.person_id;
  if (!me) return false;
  const sql =
    table === 'departments'
      ? `SELECT 1 FROM department_members WHERE department_id = $1 AND person_id = $2 AND role IN ('leader', 'assistant')`
      : `SELECT 1 FROM cells WHERE id = $1 AND (leader_id = $2 OR assistant_id = $2)`;
  return (await ctx.q.query(sql, [id, me])).length > 0;
}

// ------------------------------------------------------------------ departments
const DeptInput = z.object({
  name: text(80).min(2),
  kind: z.enum(['department', 'ministry', 'team', 'committee']).default('department'),
  description: opt(text(1000)),
  parent_id: opt(z.uuid()),
  color: opt(text(20)),
  active: z.boolean().default(true),
});

route('GET', '/api/departments', async (ctx) => {
  need(ctx, 'people.view');
  const rows = await ctx.q.query(
    `SELECT d.*, (SELECT count(*) FROM department_members dm JOIN people p ON p.id = dm.person_id WHERE dm.department_id = d.id AND p.archived_at IS NULL)::int AS members,
       (SELECT coalesce(json_agg(json_build_object('id', p.id, 'name', p.first_name || ' ' || p.last_name, 'role', dm.role)), '[]')
          FROM department_members dm JOIN people p ON p.id = dm.person_id WHERE dm.department_id = d.id AND dm.role IN ('leader', 'assistant')) AS leaders
     FROM departments d ORDER BY d.active DESC, d.kind, lower(d.name)`,
  );
  return { departments: rows };
});

route('GET', '/api/departments/:id', async (ctx) => {
  need(ctx, 'people.view');
  const [d] = await ctx.q.query(`SELECT * FROM departments WHERE id = $1`, [ctx.params.id]);
  if (!d) fail(404, 'Department not found');
  if (ctx.user!.groupScoped && !(await leads(ctx, 'departments', ctx.params.id))) fail(403, 'You can only see the groups you lead.');
  const members = await ctx.q.query(
    `SELECT p.id, p.first_name, p.last_name, p.status, ${can(ctx, 'people.contact') ? 'p.phone' : 'NULL AS phone'}, dm.role, dm.title, dm.since
     FROM department_members dm JOIN people p ON p.id = dm.person_id WHERE dm.department_id = $1 AND p.archived_at IS NULL
     ORDER BY CASE dm.role WHEN 'leader' THEN 0 WHEN 'assistant' THEN 1 ELSE 2 END, lower(p.first_name)`,
    [ctx.params.id],
  );
  const duties = await ctx.q.query(`SELECT id, name, group_name FROM duty_roles WHERE department_id = $1 AND active ORDER BY sort`, [ctx.params.id]);
  return { department: d, members, duties };
});

route('POST', '/api/departments', async (ctx) => {
  need(ctx, 'groups.manage');
  const b = await ctx.body(DeptInput);
  const [row] = await ctx.q.query<{ id: string }>(
    `INSERT INTO departments (name, kind, description, parent_id, color, active) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [b.name, b.kind, b.description ?? null, b.parent_id ?? null, b.color ?? null, b.active],
  );
  await audit(ctx.q, ctx, 'create', 'departments', row.id, `Created ${b.kind} ${b.name}`);
  return { id: row.id };
});

route('PATCH', '/api/departments/:id', async (ctx) => {
  need(ctx, 'groups.manage');
  const b = await ctx.body(DeptInput.partial());
  const [before] = await ctx.q.query<Record<string, unknown>>(`SELECT * FROM departments WHERE id = $1`, [ctx.params.id]);
  if (!before) fail(404, 'Department not found');
  const [after] = await ctx.q.query<Record<string, unknown>>(
    `UPDATE departments SET name = coalesce($2, name), kind = coalesce($3, kind), description = CASE WHEN $4::boolean THEN $5 ELSE description END,
       parent_id = CASE WHEN $6::boolean THEN $7::uuid ELSE parent_id END, color = coalesce($8, color), active = coalesce($9, active), updated_at = now()
     WHERE id = $1 RETURNING *`,
    [ctx.params.id, b.name ?? null, b.kind ?? null, b.description !== undefined, b.description ?? null, b.parent_id !== undefined, b.parent_id ?? null, b.color ?? null, b.active ?? null],
  );
  await audit(ctx.q, ctx, 'update', 'departments', ctx.params.id, `Edited ${after.name}`, diff(before, after));
  return { ok: true };
});

route('DELETE', '/api/departments/:id', async (ctx) => {
  need(ctx, 'groups.manage');
  const [d] = await ctx.q.query<{ name: string }>(`DELETE FROM departments WHERE id = $1 RETURNING name`, [ctx.params.id]);
  if (!d) fail(404, 'Department not found');
  await audit(ctx.q, ctx, 'delete', 'departments', ctx.params.id, `Deleted department ${d.name}`);
  return { ok: true };
});

/** Add or change several members at once (from the department page). */
route('POST', '/api/departments/:id/members', async (ctx) => {
  need(ctx, 'groups.manage');
  const b = await ctx.body(
    z.object({
      add: z.array(z.object({ person_id: z.uuid(), role: z.enum(['leader', 'assistant', 'member']).default('member'), title: opt(text(80)) })).max(500).default([]),
      remove: z.array(z.uuid()).max(500).default([]),
    }),
  );
  const [d] = await ctx.q.query<{ name: string }>(`SELECT name FROM departments WHERE id = $1`, [ctx.params.id]);
  if (!d) fail(404, 'Department not found');
  for (const a of b.add)
    await ctx.q.query(
      `INSERT INTO department_members (department_id, person_id, role, title, since) VALUES ($1, $2, $3, $4, current_date)
       ON CONFLICT (department_id, person_id) DO UPDATE SET role = EXCLUDED.role, title = coalesce(EXCLUDED.title, department_members.title)`,
      [ctx.params.id, a.person_id, a.role, a.title ?? null],
    );
  if (b.remove.length) await ctx.q.query(`DELETE FROM department_members WHERE department_id = $1 AND person_id = ANY($2::uuid[])`, [ctx.params.id, b.remove]);
  await audit(ctx.q, ctx, 'update', 'departments', ctx.params.id, `${d.name}: ${b.add.length} added or changed, ${b.remove.length} removed`, { add: b.add, remove: b.remove });
  return { ok: true };
});

// ------------------------------------------------------------------ positions
route('GET', '/api/positions', async (ctx) => {
  need(ctx, 'people.view');
  return {
    positions: await ctx.q.query(
      `SELECT po.*, (SELECT coalesce(json_agg(json_build_object('id', p.id, 'name', p.first_name || ' ' || p.last_name)), '[]')
         FROM person_positions pp JOIN people p ON p.id = pp.person_id WHERE pp.position_id = po.id AND p.archived_at IS NULL AND (pp.until IS NULL OR pp.until > current_date)) AS holders
       FROM positions po ORDER BY po.sort, po.name`,
    ),
  };
});
route('POST', '/api/positions', async (ctx) => {
  need(ctx, 'groups.manage');
  const b = await ctx.body(z.object({ name: text(60).min(2) }));
  const [row] = await ctx.q.query<{ id: string }>(`INSERT INTO positions (name, sort) VALUES ($1, (SELECT coalesce(max(sort), 0) + 1 FROM positions)) RETURNING id`, [b.name]);
  await audit(ctx.q, ctx, 'create', 'positions', row.id, `Added position ${b.name}`);
  return { id: row.id };
});
route('DELETE', '/api/positions/:id', async (ctx) => {
  need(ctx, 'groups.manage');
  const [row] = await ctx.q.query<{ name: string }>(`DELETE FROM positions WHERE id = $1 RETURNING name`, [ctx.params.id]);
  if (row) await audit(ctx.q, ctx, 'delete', 'positions', ctx.params.id, `Removed position ${row.name}`);
  return { ok: true };
});

// ------------------------------------------------------------------ cells
const CellInput = z.object({
  name: text(80).min(2),
  leader_id: opt(z.uuid()),
  assistant_id: opt(z.uuid()),
  meeting_day: opt(z.number().int().min(0).max(6)),
  meeting_time: opt(text(20)),
  location: opt(text(200)),
  digital_address: opt(text(20)),
  notes: opt(text(2000)),
  active: z.boolean().default(true),
});

route('GET', '/api/cells', async (ctx) => {
  need(ctx, 'people.view');
  const p = new Params();
  const mine = ctx.user!.groupScoped ? `AND (c.leader_id = ${p.add(ctx.user!.person_id)} OR c.assistant_id = ${p.add(ctx.user!.person_id)})` : '';
  const rows = await ctx.q.query(
    `SELECT c.*, l.first_name || ' ' || l.last_name AS leader_name, a.first_name || ' ' || a.last_name AS assistant_name,
       (SELECT count(*) FROM cell_members cm JOIN people p ON p.id = cm.person_id WHERE cm.cell_id = c.id AND p.archived_at IS NULL)::int AS members,
       (SELECT max(met_on) FROM cell_meetings m WHERE m.cell_id = c.id) AS last_met
     FROM cells c LEFT JOIN people l ON l.id = c.leader_id LEFT JOIN people a ON a.id = c.assistant_id
     WHERE true ${mine} ORDER BY c.active DESC, lower(c.name)`,
    p.values,
  );
  const [unassigned] = await ctx.q.query<{ n: string }>(
    `SELECT count(*) AS n FROM people p WHERE p.archived_at IS NULL AND p.status IN ('new', 'member') AND NOT EXISTS (SELECT 1 FROM cell_members cm WHERE cm.person_id = p.id)`,
  );
  return { cells: rows, membersWithoutCell: Number(unassigned.n) };
});

route('GET', '/api/cells/:id', async (ctx) => {
  need(ctx, 'people.view');
  const [c] = await ctx.q.query(`SELECT * FROM cells WHERE id = $1`, [ctx.params.id]);
  if (!c) fail(404, 'Cell not found');
  if (ctx.user!.groupScoped && !(await leads(ctx, 'cells', ctx.params.id))) fail(403, 'You can only see the groups you lead.');
  const [members, meetings] = await Promise.all([
    ctx.q.query(
      `SELECT p.id, p.first_name, p.last_name, p.status, ${can(ctx, 'people.contact') ? 'p.phone, p.address' : 'NULL AS phone, NULL AS address'}, cm.joined_on
       FROM cell_members cm JOIN people p ON p.id = cm.person_id WHERE cm.cell_id = $1 AND p.archived_at IS NULL ORDER BY lower(p.first_name)`,
      [ctx.params.id],
    ),
    ctx.q.query(
      `SELECT m.*, (SELECT count(*) FROM cell_attendance a WHERE a.meeting_id = m.id)::int AS present,
         (SELECT coalesce(json_agg(a.person_id), '[]') FROM cell_attendance a WHERE a.meeting_id = m.id) AS present_ids
       FROM cell_meetings m WHERE m.cell_id = $1 ORDER BY m.met_on DESC LIMIT 52`,
      [ctx.params.id],
    ),
  ]);
  return { cell: c, members, meetings };
});

route('POST', '/api/cells', async (ctx) => {
  need(ctx, 'groups.manage');
  const b = await ctx.body(CellInput);
  const [row] = await ctx.q.query<{ id: string }>(
    `INSERT INTO cells (name, leader_id, assistant_id, meeting_day, meeting_time, location, digital_address, notes, active) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [b.name, b.leader_id ?? null, b.assistant_id ?? null, b.meeting_day ?? null, b.meeting_time ?? null, b.location ?? null, b.digital_address ?? null, b.notes ?? null, b.active],
  );
  for (const pid of [b.leader_id, b.assistant_id].filter(Boolean))
    await ctx.q.query(`INSERT INTO cell_members (cell_id, person_id, joined_on) VALUES ($1, $2, current_date) ON CONFLICT (person_id) DO UPDATE SET cell_id = EXCLUDED.cell_id`, [row.id, pid]);
  await audit(ctx.q, ctx, 'create', 'cells', row.id, `Created cell ${b.name}`);
  return { id: row.id };
});

route('PATCH', '/api/cells/:id', async (ctx) => {
  need(ctx, 'groups.manage');
  const b = await ctx.body(CellInput.partial());
  const [before] = await ctx.q.query<Record<string, unknown>>(`SELECT * FROM cells WHERE id = $1`, [ctx.params.id]);
  if (!before) fail(404, 'Cell not found');
  const keys = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  if (!keys.length) return { ok: true };
  const p = new Params();
  const sets = keys.map((k) => `${k} = ${p.add((b as Record<string, unknown>)[k] ?? null)}`);
  const [after] = await ctx.q.query<Record<string, unknown>>(`UPDATE cells SET ${sets.join(', ')}, updated_at = now() WHERE id = ${p.add(ctx.params.id)} RETURNING *`, p.values);
  for (const pid of [b.leader_id, b.assistant_id].filter(Boolean))
    await ctx.q.query(`INSERT INTO cell_members (cell_id, person_id, joined_on) VALUES ($1, $2, current_date) ON CONFLICT (person_id) DO UPDATE SET cell_id = EXCLUDED.cell_id`, [ctx.params.id, pid]);
  await audit(ctx.q, ctx, 'update', 'cells', ctx.params.id, `Edited cell ${after.name}`, diff(before, after));
  return { ok: true };
});

route('POST', '/api/cells/:id/members', async (ctx) => {
  need(ctx, 'groups.manage');
  const b = await ctx.body(z.object({ add: z.array(z.uuid()).max(500).default([]), remove: z.array(z.uuid()).max(500).default([]) }));
  for (const pid of b.add)
    await ctx.q.query(`INSERT INTO cell_members (cell_id, person_id, joined_on) VALUES ($1, $2, current_date) ON CONFLICT (person_id) DO UPDATE SET cell_id = EXCLUDED.cell_id, joined_on = EXCLUDED.joined_on`, [ctx.params.id, pid]);
  if (b.remove.length) await ctx.q.query(`DELETE FROM cell_members WHERE cell_id = $1 AND person_id = ANY($2::uuid[])`, [ctx.params.id, b.remove]);
  await audit(ctx.q, ctx, 'update', 'cells', ctx.params.id, `Cell members: ${b.add.length} added, ${b.remove.length} removed`, b);
  return { ok: true };
});

/** Cell leaders record their own meetings. */
route('POST', '/api/cells/:id/meetings', async (ctx) => {
  if (!can(ctx, 'groups.manage') && !(await leads(ctx, 'cells', ctx.params.id))) fail(403, 'Only this cell’s leaders can record its meetings.');
  const b = await ctx.body(
    z.object({ id: opt(z.uuid()), met_on: date, topic: opt(text(200)), visitors: z.number().int().min(0).max(500).default(0), offering: opt(z.number().min(0)), notes: opt(text(2000)), present: z.array(z.uuid()).max(500).default([]) }),
  );
  let id = b.id;
  if (id) {
    await ctx.q.query(`UPDATE cell_meetings SET met_on = $2, topic = $3, visitors = $4, offering = $5, notes = $6 WHERE id = $1 AND cell_id = $7`, [id, b.met_on, b.topic ?? null, b.visitors, b.offering ?? null, b.notes ?? null, ctx.params.id]);
    await ctx.q.query(`DELETE FROM cell_attendance WHERE meeting_id = $1`, [id]);
  } else {
    const [row] = await ctx.q.query<{ id: string }>(
      `INSERT INTO cell_meetings (cell_id, met_on, topic, visitors, offering, notes, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [ctx.params.id, b.met_on, b.topic ?? null, b.visitors, b.offering ?? null, b.notes ?? null, ctx.user!.id],
    );
    id = row.id;
  }
  if (b.present.length) await ctx.q.query(`INSERT INTO cell_attendance (meeting_id, person_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`, [id, b.present]);
  await audit(ctx.q, ctx, b.id ? 'update' : 'create', 'cell_meetings', id!, `Cell meeting on ${b.met_on}: ${b.present.length} present`);
  return { id };
});

// ------------------------------------------------------------------ families
route('POST', '/api/families', async (ctx) => {
  need(ctx, 'people.edit');
  const b = await ctx.body(z.object({ name: text(120).min(2), address: opt(text(300)), members: z.array(z.object({ person_id: z.uuid(), role: opt(text(40)) })).max(30).default([]) }));
  const [row] = await ctx.q.query<{ id: string }>(`INSERT INTO families (name, address) VALUES ($1, $2) RETURNING id`, [b.name, b.address ?? null]);
  for (const m of b.members) await ctx.q.query(`UPDATE people SET family_id = $1, family_role = $2, updated_at = now() WHERE id = $3`, [row.id, m.role ?? null, m.person_id]);
  await audit(ctx.q, ctx, 'create', 'families', row.id, `Created family ${b.name}`);
  return { id: row.id };
});

route('GET', '/api/families', async (ctx) => {
  need(ctx, 'people.view');
  const p = new Params();
  return {
    families: await ctx.q.query(
      `SELECT f.id, f.name, (SELECT coalesce(json_agg(json_build_object('id', p.id, 'name', p.first_name || ' ' || p.last_name, 'role', p.family_role)), '[]')
         FROM people p WHERE p.family_id = f.id AND p.archived_at IS NULL AND ${peopleScope(ctx, p)}) AS members
       FROM families f ORDER BY lower(f.name)`,
      p.values,
    ),
  };
});
