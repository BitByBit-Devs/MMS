/** The home screen: what needs attention today, shaped by what each person is allowed to see. */
import { can } from '../auth.js';
import { route } from '../http.js';
import { Params, peopleScope } from '../scope.js';
import { accountBalances } from './finance.js';

route('GET', '/api/dashboard', async (ctx) => {
  const out: Record<string, unknown> = {};
  const today = new Date();
  const month = today.getUTCMonth() + 1;

  if (can(ctx, 'people.view')) {
    const p = new Params();
    const scope = peopleScope(ctx, p);
    const [counts] = await ctx.q.query<Record<string, string>>(
      `SELECT count(*) FILTER (WHERE p.status IN ('member', 'new')) AS members,
              count(*) FILTER (WHERE p.status = 'new') AS new_members,
              count(*) FILTER (WHERE p.status IN ('visitor', 'potential')) AS visitors,
              count(*) FILTER (WHERE p.status = 'contact') AS contacts,
              count(*) FILTER (WHERE p.created_at > now() - interval '30 days' AND p.source NOT LIKE 'import%') AS added_30d,
              count(*) FILTER (WHERE p.status IN ('member', 'new') AND NOT EXISTS (SELECT 1 FROM cell_members cm WHERE cm.person_id = p.id)) AS without_cell,
              count(*) FILTER (WHERE p.status IN ('member', 'new') AND NOT EXISTS (SELECT 1 FROM department_members dm WHERE dm.person_id = p.id)) AS without_department
       FROM people p WHERE p.archived_at IS NULL AND ${scope}`,
      p.values,
    );
    out.people = Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, Number(v)]));
    const bp = new Params();
    const contact = can(ctx, 'people.contact');
    out.birthdays = await ctx.q.query(
      `SELECT p.id, p.first_name, p.last_name, ${contact ? 'p.birth_day, p.birth_month, p.phone' : 'p.birth_day, p.birth_month, NULL AS phone'}
       FROM people p WHERE p.archived_at IS NULL AND p.status NOT IN ('moved', 'deceased') AND p.birth_month IS NOT NULL AND p.birth_day IS NOT NULL
         AND ((p.birth_month = ${bp.add(month)} AND p.birth_day >= ${bp.add(today.getUTCDate())}) OR p.birth_month = ${bp.add((month % 12) + 1)})
         AND ${peopleScope(ctx, bp)}
       ORDER BY (p.birth_month - $1 + 12) % 12, p.birth_day LIMIT 12`,
      bp.values,
    );
    if (!contact) for (const b of out.birthdays as Record<string, unknown>[]) b.phone = null;
    const fp = new Params();
    out.followUps = await ctx.q.query(
      `SELECT i.id, i.kind, i.summary, i.due_on::text, p.id AS person_id, p.first_name || ' ' || p.last_name AS name, i.assigned_to = ${fp.add(ctx.user!.id)} AS mine
       FROM interactions i JOIN people p ON p.id = i.person_id
       WHERE i.due_on IS NOT NULL AND i.done_at IS NULL AND i.due_on <= current_date + 7 AND ${peopleScope(ctx, fp)}
       ORDER BY i.due_on LIMIT 10`,
      fp.values,
    );
    const np = new Params();
    out.newcomers = await ctx.q.query(
      `SELECT p.id, p.first_name || ' ' || p.last_name AS name, p.status, coalesce(p.first_visit_on, p.created_at::date)::text AS since,
         EXISTS (SELECT 1 FROM interactions i WHERE i.person_id = p.id AND i.kind IN ('call', 'visit', 'message', 'follow_up') AND i.done_at IS NOT NULL) AS contacted
       FROM people p WHERE p.archived_at IS NULL AND p.status IN ('visitor', 'potential', 'new')
         AND coalesce(p.first_visit_on, CASE WHEN p.source LIKE 'import%' THEN NULL ELSE p.created_at::date END) > current_date - 60 AND ${peopleScope(ctx, np)}
       ORDER BY coalesce(p.first_visit_on, p.created_at::date) DESC LIMIT 8`,
      np.values,
    );
  }

  if (can(ctx, 'services.view')) {
    out.attendance = await ctx.q.query(
      `SELECT e.starts_at::date::text AS day, e.kind, a.men, a.women, a.children, a.first_timers, (a.men + a.women + a.children) AS total
       FROM events e JOIN attendance_counts a ON a.event_id = e.id
       WHERE e.kind = 'sunday_service' AND e.starts_at > now() - interval '26 weeks' ORDER BY e.starts_at`,
    );
    out.upcoming = await ctx.q.query(
      `SELECT e.id, e.kind, e.title, e.starts_at, (SELECT count(*) FROM event_roles r WHERE r.event_id = e.id)::int AS roles
       FROM events e WHERE e.starts_at >= current_date ORDER BY e.starts_at LIMIT 5`,
    );
    out.unrecorded = await ctx.q.query(
      `SELECT e.id, e.title, e.starts_at FROM events e
       WHERE e.kind IN ('sunday_service', 'midweek_service') AND e.starts_at < now() AND e.starts_at > now() - interval '21 days'
         AND NOT EXISTS (SELECT 1 FROM attendance_counts a WHERE a.event_id = e.id) ORDER BY e.starts_at DESC`,
    );
  }

  if (can(ctx, 'finance.view')) {
    const accounts = await accountBalances(ctx.q);
    const real = accounts.filter((a) => a.active && a.kind !== 'memo');
    const [m] = await ctx.q.query<{ income: number; expense: number; last_income: number; last_expense: number }>(
      `SELECT
         coalesce(sum(t.amount * t.fx_rate) FILTER (WHERE t.kind = 'income' AND t.occurred_on >= date_trunc('month', current_date)), 0)::float AS income,
         coalesce(sum(t.amount * t.fx_rate) FILTER (WHERE t.kind = 'expense' AND t.occurred_on >= date_trunc('month', current_date)), 0)::float AS expense,
         coalesce(sum(t.amount * t.fx_rate) FILTER (WHERE t.kind = 'income' AND t.occurred_on >= date_trunc('month', current_date) - interval '1 month' AND t.occurred_on < date_trunc('month', current_date)), 0)::float AS last_income,
         coalesce(sum(t.amount * t.fx_rate) FILTER (WHERE t.kind = 'expense' AND t.occurred_on >= date_trunc('month', current_date) - interval '1 month' AND t.occurred_on < date_trunc('month', current_date)), 0)::float AS last_expense
       FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.status = 'posted' AND a.kind <> 'memo'`,
    );
    const [q] = await ctx.q.query<{ pending: string; review: string }>(`SELECT count(*) FILTER (WHERE status = 'pending') AS pending, count(*) FILTER (WHERE needs_review AND status <> 'void') AS review FROM transactions`);
    out.finance = {
      month: m,
      position: real.reduce((s, a) => s + a.balance, 0),
      holders: real.filter((a) => a.kind === 'cash').map((a) => ({ id: a.id, name: a.name, holder: a.holder_name, balance: a.balance })),
      pending: Number(q.pending),
      needsReview: Number(q.review),
    };
  }
  return out;
});

/** One search box for everything the user may see. */
route('GET', '/api/search', async (ctx) => {
  const s = (ctx.query.get('q') ?? '').trim();
  if (s.length < 2) return { people: [], events: [], transactions: [], groups: [] };
  const like = `%${s.toLowerCase()}%`;
  const out: Record<string, unknown> = {};
  if (can(ctx, 'people.view')) {
    const p = new Params();
    const l = p.add(like);
    out.people = await ctx.q.query(
      `SELECT p.id, p.first_name, p.last_name, p.status, p.member_no FROM people p
       WHERE p.archived_at IS NULL AND (lower(p.first_name || ' ' || p.last_name) LIKE ${l} OR lower(coalesce(p.preferred_name, '')) LIKE ${l} OR lower(coalesce(p.member_no, '')) LIKE ${l}
         OR EXISTS (SELECT 1 FROM person_aliases a WHERE a.person_id = p.id AND lower(a.alias) LIKE ${l})
         ${can(ctx, 'people.contact') && s.replace(/\D/g, '').length >= 4 ? `OR p.phone LIKE ${p.add('%' + s.replace(/\D/g, '').replace(/^233/, '0') + '%')}` : ''})
         AND ${peopleScope(ctx, p)}
       ORDER BY lower(p.first_name), lower(p.last_name) LIMIT 8`,
      p.values,
    );
  }
  if (can(ctx, 'services.view'))
    out.events = await ctx.q.query(`SELECT id, title, kind, starts_at, message_title FROM events WHERE lower(title) LIKE $1 OR lower(coalesce(message_title, '')) LIKE $1 ORDER BY starts_at DESC LIMIT 6`, [like]);
  if (can(ctx, 'finance.view'))
    out.transactions = await ctx.q.query(
      `SELECT t.id, t.txn_no, t.occurred_on::text, t.kind, t.amount::float, t.description FROM transactions t
       WHERE t.status <> 'void' AND (lower(t.description) LIKE $1 OR t.txn_no::text = $2 OR lower(coalesce(t.reference, '')) LIKE $1) ORDER BY t.occurred_on DESC LIMIT 6`,
      [like, s.replace(/^tx-?/i, '')],
    );
  out.groups = [
    ...(await ctx.q.query(`SELECT id, name, 'department' AS type FROM departments WHERE lower(name) LIKE $1 LIMIT 5`, [like])),
    ...(await ctx.q.query(`SELECT id, name, 'cell' AS type FROM cells WHERE lower(name) LIKE $1 LIMIT 5`, [like])),
  ];
  return out;
});
