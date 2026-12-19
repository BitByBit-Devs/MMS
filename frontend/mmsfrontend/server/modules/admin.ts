/** Users, roles, settings, the activity log and data export. */
import { z } from 'zod';
import { ALL_PERMISSIONS } from '../../shared/model.js';
import { audit, diff } from '../audit.js';
import { need } from '../auth.js';
import { tx } from '../db.js';
import { fail, route } from '../http.js';
import { Params } from '../scope.js';
import { hashPassword, passwordProblem, randomToken } from '../security.js';

const text = (max = 200) => z.string().trim().max(max);
const opt = <T extends z.ZodType>(s: T) => s.nullish();

// ------------------------------------------------------------------ users
route('GET', '/api/admin/users', async (ctx) => {
  need(ctx, 'users.manage');
  const users = await ctx.q.query(
    `SELECT u.id, u.username, u.display_name, u.email, u.person_id, p.first_name || ' ' || p.last_name AS person_name, u.active, u.totp_enabled,
       u.must_change_password, u.locked_until > now() AS locked, u.last_login_at, u.created_at,
       coalesce((SELECT json_agg(json_build_object('id', r.id, 'name', r.name)) FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id), '[]') AS roles,
       (SELECT count(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > now() AND NOT s.mfa_pending)::int AS sessions
     FROM users u LEFT JOIN people p ON p.id = u.person_id ORDER BY u.active DESC, lower(u.display_name)`,
  );
  return { users };
});

const UserInput = z.object({
  username: z.string().trim().toLowerCase().min(3).max(40).regex(/^[a-z0-9._-]+$/, 'Use letters, numbers, dots, dashes or underscores'),
  display_name: text(80).min(2),
  email: opt(z.email()),
  person_id: opt(z.uuid()),
  role_ids: z.array(z.uuid()).max(20).default([]),
  active: z.boolean().default(true),
});

/** Makes a temporary password that's easy to read out: 3 groups of 4. */
function tempPassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const raw = randomToken(24);
  let out = '';
  for (let i = 0; out.length < 14; i++) {
    if (out.length === 4 || out.length === 9) out += '-';
    else out += chars[raw.charCodeAt(i % raw.length) % chars.length];
  }
  return out;
}

async function adminCount(q: import('../db.js').Db, exceptUser?: string) {
  const [r] = await q.query<{ n: string }>(
    `SELECT count(DISTINCT u.id) AS n FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
     WHERE u.active AND 'users.manage' = ANY(r.permissions) AND ($1::uuid IS NULL OR u.id <> $1)`,
    [exceptUser ?? null],
  );
  return Number(r.n);
}

route('POST', '/api/admin/users', async (ctx) => {
  need(ctx, 'users.manage');
  const b = await ctx.body(UserInput);
  const password = tempPassword();
  return tx(async (q) => {
    const [u] = await q.query<{ id: string }>(
      `INSERT INTO users (username, display_name, email, person_id, password_hash, must_change_password, active) VALUES ($1, $2, $3, $4, $5, true, $6) RETURNING id`,
      [b.username, b.display_name, b.email ?? null, b.person_id ?? null, await hashPassword(password), b.active],
    );
    for (const r of b.role_ids) await q.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)`, [u.id, r]);
    await audit(q, ctx, 'create', 'users', u.id, `Created login ${b.username}`, { roles: b.role_ids });
    return { id: u.id, password };
  });
});

route('PATCH', '/api/admin/users/:id', async (ctx) => {
  need(ctx, 'users.manage');
  const b = await ctx.body(UserInput.partial());
  return tx(async (q) => {
    const [before] = await q.query<Record<string, unknown>>(`SELECT id, username, display_name, email, person_id, active FROM users WHERE id = $1`, [ctx.params.id]);
    if (!before) fail(404, 'User not found');
    const oldRoles = (await q.query<{ role_id: string }>(`SELECT role_id FROM user_roles WHERE user_id = $1`, [ctx.params.id])).map((r) => r.role_id);
    const fields = (['username', 'display_name', 'email', 'person_id', 'active'] as const).filter((k) => b[k] !== undefined);
    if (fields.length) {
      const p = new Params();
      const sets = fields.map((k) => `${k} = ${p.add(b[k] ?? null)}`);
      await q.query(`UPDATE users SET ${sets.join(', ')}, updated_at = now() WHERE id = ${p.add(ctx.params.id)}`, p.values);
    }
    if (b.role_ids) {
      await q.query(`DELETE FROM user_roles WHERE user_id = $1`, [ctx.params.id]);
      for (const r of b.role_ids) await q.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)`, [ctx.params.id, r]);
    }
    if (b.active === false) await q.query(`DELETE FROM sessions WHERE user_id = $1`, [ctx.params.id]);
    // never lock everyone out
    if ((await adminCount(q)) === 0) fail(409, 'At least one active person must be able to manage users.');
    const [after] = await q.query<Record<string, unknown>>(`SELECT id, username, display_name, email, person_id, active FROM users WHERE id = $1`, [ctx.params.id]);
    await audit(q, ctx, 'update', 'users', ctx.params.id, `Edited login ${after.username}`, { ...diff(before, after), ...(b.role_ids ? { roles: [oldRoles, b.role_ids] } : {}) });
    return { ok: true };
  });
});

route('POST', '/api/admin/users/:id/reset-password', async (ctx) => {
  need(ctx, 'users.manage');
  const password = tempPassword();
  const [u] = await ctx.q.query<{ username: string }>(
    `UPDATE users SET password_hash = $2, must_change_password = true, failed_logins = 0, locked_until = NULL, password_changed_at = now(), updated_at = now() WHERE id = $1 RETURNING username`,
    [ctx.params.id, await hashPassword(password)],
  );
  if (!u) fail(404, 'User not found');
  await ctx.q.query(`DELETE FROM sessions WHERE user_id = $1`, [ctx.params.id]);
  await audit(ctx.q, ctx, 'reset_password', 'users', ctx.params.id, `Reset the password for ${u.username}`);
  return { password };
});

route('POST', '/api/admin/users/:id/reset-2fa', async (ctx) => {
  need(ctx, 'users.manage');
  const [u] = await ctx.q.query<{ username: string }>(`UPDATE users SET totp_enabled = false, totp_secret = NULL, recovery_codes = '{}', updated_at = now() WHERE id = $1 RETURNING username`, [ctx.params.id]);
  if (!u) fail(404, 'User not found');
  await ctx.q.query(`DELETE FROM sessions WHERE user_id = $1`, [ctx.params.id]);
  await audit(ctx.q, ctx, 'reset_2fa', 'users', ctx.params.id, `Turned off two-step sign-in for ${u.username}`);
  return { ok: true };
});

route('POST', '/api/admin/users/:id/unlock', async (ctx) => {
  need(ctx, 'users.manage');
  const [u] = await ctx.q.query<{ username: string }>(`UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = $1 RETURNING username`, [ctx.params.id]);
  if (!u) fail(404, 'User not found');
  await ctx.q.query(`DELETE FROM login_attempts WHERE lower(username) = lower($1) AND NOT success`, [u.username]);
  await audit(ctx.q, ctx, 'unlock', 'users', ctx.params.id, `Unlocked ${u.username}`);
  return { ok: true };
});

route('POST', '/api/admin/users/:id/sign-out', async (ctx) => {
  need(ctx, 'users.manage');
  await ctx.q.query(`DELETE FROM sessions WHERE user_id = $1`, [ctx.params.id]);
  await audit(ctx.q, ctx, 'sign_out', 'users', ctx.params.id, `Signed a user out everywhere`);
  return { ok: true };
});

/** Let someone set a password for a user directly (e.g. sitting next to them). */
route('POST', '/api/admin/users/:id/password', async (ctx) => {
  need(ctx, 'users.manage');
  const b = await ctx.body(z.object({ password: z.string().max(200) }));
  const [u] = await ctx.q.query<{ username: string }>(`SELECT username FROM users WHERE id = $1`, [ctx.params.id]);
  if (!u) fail(404, 'User not found');
  const problem = passwordProblem(b.password, u.username);
  if (problem) fail(400, problem);
  await ctx.q.query(`UPDATE users SET password_hash = $2, must_change_password = true, password_changed_at = now() WHERE id = $1`, [ctx.params.id, await hashPassword(b.password)]);
  await ctx.q.query(`DELETE FROM sessions WHERE user_id = $1`, [ctx.params.id]);
  await audit(ctx.q, ctx, 'reset_password', 'users', ctx.params.id, `Set a temporary password for ${u.username}`);
  return { ok: true };
});

// ------------------------------------------------------------------ roles
route('GET', '/api/admin/roles', async (ctx) => {
  need(ctx, 'users.manage');
  return {
    roles: await ctx.q.query(
      `SELECT r.*, (SELECT count(*) FROM user_roles ur WHERE ur.role_id = r.id)::int AS users FROM roles r ORDER BY r.builtin DESC, lower(r.name)`,
    ),
  };
});

const RoleInput = z.object({
  name: text(60).min(2),
  description: opt(text(300)),
  permissions: z.array(z.enum(ALL_PERMISSIONS as [string, ...string[]])).max(50),
  scope: z.enum(['all', 'own_groups']).default('all'),
});

route('POST', '/api/admin/roles', async (ctx) => {
  need(ctx, 'users.manage');
  const b = await ctx.body(RoleInput);
  const [r] = await ctx.q.query<{ id: string }>(`INSERT INTO roles (name, description, permissions, scope) VALUES ($1, $2, $3, $4) RETURNING id`, [b.name, b.description ?? null, b.permissions, b.scope]);
  await audit(ctx.q, ctx, 'create', 'roles', r.id, `Created role ${b.name}`, { permissions: b.permissions, scope: b.scope });
  return { id: r.id };
});

route('PATCH', '/api/admin/roles/:id', async (ctx) => {
  need(ctx, 'users.manage');
  const b = await ctx.body(RoleInput.partial());
  return tx(async (q) => {
    const [before] = await q.query<Record<string, unknown>>(`SELECT name, description, permissions, scope FROM roles WHERE id = $1`, [ctx.params.id]);
    if (!before) fail(404, 'Role not found');
    const [after] = await q.query<Record<string, unknown>>(
      `UPDATE roles SET name = coalesce($2, name), description = CASE WHEN $3::boolean THEN $4 ELSE description END, permissions = coalesce($5, permissions), scope = coalesce($6, scope)
       WHERE id = $1 RETURNING name, description, permissions, scope`,
      [ctx.params.id, b.name ?? null, b.description !== undefined, b.description ?? null, b.permissions ?? null, b.scope ?? null],
    );
    if ((await adminCount(q)) === 0) fail(409, 'At least one active person must be able to manage users.');
    await audit(q, ctx, 'update', 'roles', ctx.params.id, `Edited role ${after.name}`, diff(before, after));
    return { ok: true };
  });
});

route('DELETE', '/api/admin/roles/:id', async (ctx) => {
  need(ctx, 'users.manage');
  return tx(async (q) => {
    const [r] = await q.query<{ name: string; builtin: boolean }>(`SELECT name, builtin FROM roles WHERE id = $1`, [ctx.params.id]);
    if (!r) fail(404, 'Role not found');
    await q.query(`DELETE FROM roles WHERE id = $1`, [ctx.params.id]);
    if ((await adminCount(q)) === 0) fail(409, 'At least one active person must be able to manage users.');
    await audit(q, ctx, 'delete', 'roles', ctx.params.id, `Deleted role ${r.name}`);
    return { ok: true };
  });
});

// ------------------------------------------------------------------ settings
const SETTING_SCHEMAS = {
  church: z.object({
    name: text(120).min(2),
    short_name: text(12).min(1),
    currency: text(3).default('GHS'),
    timezone: text(60).default('Africa/Accra'),
    address: opt(text(300)),
    digital_address: opt(text(30)),
    phone: opt(text(40)),
    email: opt(z.email()),
    website: opt(text(200)),
    map_url: opt(text(500)),
    service_times: z.array(z.object({ label: text(60), day: z.number().int().min(0).max(6), time: text(10) })).max(10).default([]),
  }),
  finance: z.object({ approval_limit: z.number().min(0).max(1e9), allow_self_approval: z.boolean().default(false), year_start_month: z.number().int().min(1).max(12).default(1) }),
  public_page: z.object({
    enabled: z.boolean(),
    welcome: text(2000).default(''),
    giving: z.array(z.object({ label: text(80), details: text(300), number: opt(text(60)), name: opt(text(120)) })).max(10).default([]),
    show_announcements: z.boolean().default(true),
    show_events: z.boolean().default(true),
    visitor_form: z.boolean().default(true),
  }),
  custom_fields: z.array(z.object({ key: z.string().regex(/^[a-z][a-z0-9_]{0,30}$/), label: text(60), type: z.enum(['text', 'number', 'date', 'select', 'yesno']), options: z.array(text(60)).max(30).optional() })).max(30),
  member_labels: z.array(text(40)).max(60),
  ai: z.object({ enabled: z.boolean(), share_names: z.boolean().default(true) }),
} as const;
type SettingKey = keyof typeof SETTING_SCHEMAS;
// Readable by every signed-in user (they shape the app); the rest only with settings.manage
const OPEN_SETTINGS: SettingKey[] = ['church', 'custom_fields', 'member_labels'];

route('GET', '/api/settings', async (ctx) => {
  const rows = await ctx.q.query<{ key: string; value: unknown }>(`SELECT key, value FROM settings WHERE key = ANY($1)`, [Object.keys(SETTING_SCHEMAS)]);
  const all = ctx.user!.perms.has('settings.manage');
  return { settings: Object.fromEntries(rows.filter((r) => all || OPEN_SETTINGS.includes(r.key as SettingKey) || (r.key === 'finance' && ctx.user!.perms.has('finance.view'))).map((r) => [r.key, r.value])) };
});

route('PUT', '/api/settings/:key', async (ctx) => {
  need(ctx, 'settings.manage');
  const key = ctx.params.key as SettingKey;
  const schema = SETTING_SCHEMAS[key];
  if (!schema) fail(404, 'Unknown setting');
  if (key === 'finance') need(ctx, 'finance.approve');
  const value = await ctx.body(schema as z.ZodType<unknown>);
  const [before] = await ctx.q.query<{ value: unknown }>(`SELECT value FROM settings WHERE key = $1`, [key]);
  await ctx.q.query(`INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [key, JSON.stringify(value)]);
  await audit(ctx.q, ctx, 'update', 'settings', key, `Changed ${key.replace('_', ' ')} settings`, { value: [before?.value ?? null, value] });
  return { ok: true };
});

// ------------------------------------------------------------------ activity log
route('GET', '/api/audit', async (ctx) => {
  need(ctx, 'audit.view');
  const p = new Params();
  const w = ['true'];
  const qs = ctx.query;
  if (qs.get('entity')) w.push(`entity = ${p.add(qs.get('entity'))}`);
  if (qs.get('entity_id')) w.push(`entity_id = ${p.add(qs.get('entity_id'))}`);
  if (qs.get('user')) w.push(`user_id = ${p.add(qs.get('user'))}`);
  if (qs.get('action')) w.push(`action = ${p.add(qs.get('action'))}`);
  if (qs.get('via')) w.push(`via = ${p.add(qs.get('via'))}`);
  if (qs.get('from')) w.push(`at >= ${p.add(qs.get('from'))}::date`);
  if (qs.get('to')) w.push(`at < ${p.add(qs.get('to'))}::date + 1`);
  if (qs.get('q')) w.push(`(summary ILIKE ${p.add(`%${qs.get('q')}%`)} OR user_name ILIKE $${p.values.length})`);
  const before = Number(qs.get('before')) || null;
  if (before) w.push(`id < ${p.add(before)}`);
  const rows = await ctx.q.query(`SELECT id, at, user_id, user_name, via, action, entity, entity_id, summary, changes, ip FROM audit_log WHERE ${w.join(' AND ')} ORDER BY id DESC LIMIT 100`, p.values);
  return { entries: rows };
});

route('GET', '/api/admin/sign-ins', async (ctx) => {
  need(ctx, 'audit.view');
  return { attempts: await ctx.q.query(`SELECT at, username, ip, success FROM login_attempts ORDER BY at DESC LIMIT 200`) };
});

// ------------------------------------------------------------------ export
const EXPORTS: Record<string, { perm: string[]; sql: string }> = {
  people: {
    perm: ['people.view', 'people.contact'],
    sql: `SELECT p.member_no, p.title, p.first_name, p.last_name, p.preferred_name, p.gender, p.status, p.phone, p.phone2, p.email, p.address, p.digital_address,
            p.birth_day, p.birth_month, p.birth_year, p.marital_status, p.occupation, p.joined_on, p.first_visit_on, p.baptized_on, p.how_joined,
            array_to_string(p.labels, '; ') AS labels,
            (SELECT string_agg(d.name || CASE WHEN dm.role <> 'member' THEN ' (' || dm.role || ')' ELSE '' END, '; ') FROM department_members dm JOIN departments d ON d.id = dm.department_id WHERE dm.person_id = p.id) AS departments,
            (SELECT c.name FROM cell_members cm JOIN cells c ON c.id = cm.cell_id WHERE cm.person_id = p.id) AS cell, p.notes
          FROM people p WHERE p.archived_at IS NULL ORDER BY p.last_name, p.first_name`,
  },
  transactions: {
    perm: ['finance.view', 'giving.view'],
    sql: `SELECT t.txn_no, t.occurred_on, t.kind, t.amount, t.currency, t.fx_rate, c.name AS category, f.name AS fund, a.name AS account, ta.name AS to_account,
            coalesce(p.first_name || ' ' || p.last_name, t.party_name) AS person, t.description, t.reference, t.method, t.status, t.void_reason
          FROM transactions t LEFT JOIN categories c ON c.id = t.category_id LEFT JOIN funds f ON f.id = t.fund_id JOIN accounts a ON a.id = t.account_id
            LEFT JOIN accounts ta ON ta.id = t.to_account_id LEFT JOIN people p ON p.id = t.person_id ORDER BY t.occurred_on, t.txn_no`,
  },
  services: {
    perm: ['services.view'],
    sql: `SELECT e.starts_at::date AS date, e.kind, e.title, e.message_title, coalesce(pr.first_name || ' ' || pr.last_name, e.preacher_name) AS preacher,
            a.men, a.women, a.children, a.first_timers,
            (SELECT string_agg(er.role || ': ' || coalesce(pp.first_name || ' ' || pp.last_name, er.name), '; ' ORDER BY er.sort) FROM event_roles er LEFT JOIN people pp ON pp.id = er.person_id WHERE er.event_id = e.id) AS roles
          FROM events e LEFT JOIN attendance_counts a ON a.event_id = e.id LEFT JOIN people pr ON pr.id = e.preacher_id ORDER BY e.starts_at`,
  },
};

function csv(rows: Record<string, unknown>[]) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const cell = (v: unknown) => {
    if (v == null) return '';
    let s = v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
    // stop spreadsheet formula injection
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n');
}

route('GET', '/api/admin/export/:what', async (ctx) => {
  const e = EXPORTS[ctx.params.what];
  if (!e) fail(404, 'Unknown export');
  need(ctx, ...e.perm);
  const rows = await ctx.q.query<Record<string, unknown>>(e.sql);
  await audit(ctx.q, ctx, 'export', ctx.params.what, null, `Downloaded ${ctx.params.what} (${rows.length} rows)`);
  return new Response('\uFEFF' + csv(rows), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="ffim-${ctx.params.what}-${new Date().toISOString().slice(0, 10)}.csv"`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
});
