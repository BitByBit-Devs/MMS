/** Default roles, categories, funds, positions and rota duties, created once. Safe to run every start. */
import { DEFAULT_APPROVAL_LIMIT, DEFAULT_CATEGORIES, DEFAULT_DUTIES, DEFAULT_ROLES, LOAN_RECEIVED_CATEGORY } from '../shared/model.js';
import type { Db } from './db.js';

export async function seedDefaults(q: Db) {
  const seeded = await q.query(`SELECT value FROM settings WHERE key = 'seeded'`);
  if (seeded.length) return;

  for (const r of DEFAULT_ROLES)
    await q.query(
      `INSERT INTO roles (name, description, permissions, scope, builtin) VALUES ($1, $2, $3, $4, true) ON CONFLICT DO NOTHING`,
      [r.name, r.description, r.permissions, r.scope],
    );

  let sort = 0;
  for (const c of DEFAULT_CATEGORIES)
    await q.query(
      `INSERT INTO categories (name, direction, group_name, is_giving, sort) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
      [c.name, c.direction, c.group, !!c.giving, sort++],
    );
  await q.query(`INSERT INTO categories (name, direction, group_name, sort) VALUES ($1, 'income', 'Finance', $2) ON CONFLICT DO NOTHING`, [LOAN_RECEIVED_CATEGORY, sort++]);

  for (const f of [
    ['General fund', 'Day-to-day church money'],
    ['Church building project', 'Money given for and spent on the building'],
  ])
    await q.query(`INSERT INTO funds (name, description) VALUES ($1, $2) ON CONFLICT DO NOTHING`, f);

  sort = 0;
  for (const p of ['Head Pastor', 'Pastor', 'Elder', 'Deacon', 'Deaconess', 'Minister', 'Worship Leader'])
    await q.query(`INSERT INTO positions (name, sort) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [p, sort++]);

  // Teams from the old "Minister Teams" sheet, and the rota duties they cover
  const teams = [...new Set(DEFAULT_DUTIES.map((d) => d.team))];
  for (const t of teams)
    await q.query(`INSERT INTO departments (name, kind) VALUES ($1, 'team') ON CONFLICT DO NOTHING`, [t]);
  sort = 0;
  for (const d of DEFAULT_DUTIES)
    await q.query(
      `INSERT INTO duty_roles (name, group_name, department_id, sort)
       VALUES ($1, $2, (SELECT id FROM departments WHERE lower(name) = lower($3)), $4) ON CONFLICT DO NOTHING`,
      [d.name, d.group, d.team, sort++],
    );

  const settings: [string, unknown][] = [
    ['church', { name: 'Flourishing Field International Ministries', short_name: 'FFIM', currency: 'GHS', timezone: 'Africa/Accra', address: '', phone: '', email: '',
      service_times: [{ label: 'Sunday service', day: 0, time: '07:30' }, { label: 'Midweek service', day: 3, time: '18:30' }] }],
    ['finance', { approval_limit: DEFAULT_APPROVAL_LIMIT, allow_self_approval: false, year_start_month: 1 }],
    ['custom_fields', []],
    ['public_page', { enabled: false, welcome: '', giving: [], show_announcements: true, show_events: true, visitor_form: true }],
    ['ai', { enabled: true, share_names: true }],
    ['member_labels', ['Choir', 'Ushering', 'Youth', 'Children’s ministry', 'Prayer team', 'Media', 'Welfare']],
  ];
  for (const [k, v] of settings) await q.query(`INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [k, JSON.stringify(v)]);
  await q.query(`INSERT INTO settings (key, value) VALUES ('seeded', 'true') ON CONFLICT DO NOTHING`);
}
