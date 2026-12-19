/**
 * Money. Every amount sits in an account: cash held by a person (the treasurer, an usher, the pastor…), a bank,
 * mobile money, an investment. Income goes into an account, expenses come out of one, a transfer
 * moves money between two (e.g. an usher hands the week's offering to the treasurer).
 *
 * Safety rules:
 *  - Nothing is deleted. A wrong entry is voided, with a reason, and stays visible.
 *  - Expenses at or above the approval limit wait for a second person to approve them.
 *  - Every change is in the activity log with before and after values.
 *  - A person's cash going below zero means they paid out of pocket: the church owes them.
 */
import { z } from 'zod';
import { LOAN_RECEIVED_CATEGORY } from '../../shared/model.js';
import { audit, diff, snapshot } from '../audit.js';
import { can, need } from '../auth.js';
import { tx, type Db } from '../db.js';
import { fail, route, type Ctx } from '../http.js';
import { paging, Params } from '../scope.js';

const text = (max = 200) => z.string().trim().max(max);
const opt = <T extends z.ZodType>(s: T) => s.nullish();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-13');
const amount = z.number().positive('Amount must be more than 0').max(1e10).multipleOf(0.01, 'Use at most 2 decimal places');

// ------------------------------------------------------------------ balances
export const BALANCE_SQL = `
  a.opening_balance
  + coalesce((SELECT sum(t.amount * t.fx_rate) FROM transactions t WHERE t.account_id = a.id AND t.kind = 'income' AND t.status = 'posted'), 0)
  - coalesce((SELECT sum(t.amount * t.fx_rate) FROM transactions t WHERE t.account_id = a.id AND t.kind IN ('expense', 'transfer') AND t.status = 'posted'), 0)
  + coalesce((SELECT sum(t.amount * t.fx_rate) FROM transactions t WHERE t.to_account_id = a.id AND t.kind = 'transfer' AND t.status = 'posted'), 0)`;

export async function accountBalances(q: Db) {
  return q.query<{ id: string; name: string; kind: string; holder_id: string | null; holder_name: string | null; balance: number; active: boolean; details: string | null; opening_balance: number; opening_date: string | null }>(
    `SELECT a.id, a.name, a.kind, a.holder_id, a.details, a.active, a.opening_balance::float, a.opening_date::text, a.sort,
            p.first_name || ' ' || p.last_name AS holder_name, (${BALANCE_SQL})::float AS balance,
            (SELECT max(occurred_on)::text FROM transactions t WHERE (t.account_id = a.id OR t.to_account_id = a.id) AND t.status = 'posted') AS last_activity
     FROM accounts a LEFT JOIN people p ON p.id = a.holder_id ORDER BY a.active DESC, a.sort, a.name`,
  );
}

async function settings(q: Db) {
  const [r] = await q.query<{ value: { approval_limit?: number; allow_self_approval?: boolean } }>(`SELECT value FROM settings WHERE key = 'finance'`);
  return { approval_limit: r?.value?.approval_limit ?? 2000, allow_self_approval: !!r?.value?.allow_self_approval };
}

// ------------------------------------------------------------------ accounts, categories, funds
route('GET', '/api/finance/accounts', async (ctx) => {
  need(ctx, 'finance.view');
  return { accounts: await accountBalances(ctx.q) };
});

const AccountInput = z.object({
  name: text(80).min(2),
  kind: z.enum(['cash', 'bank', 'mobile_money', 'investment', 'memo']),
  holder_id: opt(z.uuid()),
  details: opt(text(300)),
  opening_balance: z.number().min(-1e10).max(1e10).default(0),
  opening_date: opt(date),
  active: z.boolean().default(true),
});

route('POST', '/api/finance/accounts', async (ctx) => {
  need(ctx, 'finance.approve');
  const b = await ctx.body(AccountInput);
  const [r] = await ctx.q.query<{ id: string }>(
    `INSERT INTO accounts (name, kind, holder_id, details, opening_balance, opening_date, active, sort) VALUES ($1, $2, $3, $4, $5, $6, $7, (SELECT coalesce(max(sort), 0) + 1 FROM accounts)) RETURNING id`,
    [b.name, b.kind, b.holder_id ?? null, b.details ?? null, b.opening_balance, b.opening_date ?? null, b.active],
  );
  await audit(ctx.q, ctx, 'create', 'accounts', r.id, `Opened account ${b.name}`, snapshot(b as never));
  return { id: r.id };
});

route('PATCH', '/api/finance/accounts/:id', async (ctx) => {
  need(ctx, 'finance.approve');
  const b = await ctx.body(AccountInput.partial());
  const [before] = await ctx.q.query<Record<string, unknown>>(`SELECT * FROM accounts WHERE id = $1`, [ctx.params.id]);
  if (!before) fail(404, 'Account not found');
  const entries = Object.entries(b).filter(([, v]) => v !== undefined);
  if (!entries.length) return { ok: true };
  const p = new Params();
  const sets = entries.map(([k, v]) => `${k} = ${p.add(v)}`);
  const [after] = await ctx.q.query<Record<string, unknown>>(`UPDATE accounts SET ${sets.join(', ')} WHERE id = ${p.add(ctx.params.id)} RETURNING *`, p.values);
  await audit(ctx.q, ctx, 'update', 'accounts', ctx.params.id, `Edited account ${after.name}`, diff(before, after));
  return { ok: true };
});

/** Count the cash (or check the bank statement): any difference is recorded as an adjustment. */
route('POST', '/api/finance/accounts/:id/count', async (ctx) => {
  need(ctx, 'finance.approve');
  const b = await ctx.body(z.object({ counted: z.number().min(-1e10).max(1e10), on: date, note: opt(text(300)) }));
  return tx(async (q) => {
    const [a] = await q.query<{ id: string; name: string; balance: number }>(`SELECT a.id, a.name, (${BALANCE_SQL})::float AS balance FROM accounts a WHERE a.id = $1`, [ctx.params.id]);
    if (!a) fail(404, 'Account not found');
    const diffAmt = Math.round((b.counted - a.balance) * 100) / 100;
    if (diffAmt === 0) {
      await audit(q, ctx, 'count', 'accounts', a.id, `Counted ${a.name}: matches (${b.counted})`);
      return { adjusted: 0 };
    }
    const direction = diffAmt > 0 ? 'income' : 'expense';
    const catName = 'Cash count difference';
    await q.query(`INSERT INTO categories (name, direction, group_name, sort) VALUES ($1, $2, 'Finance', 999) ON CONFLICT DO NOTHING`, [catName, direction]);
    const [cat] = await q.query<{ id: string }>(`SELECT id FROM categories WHERE direction = $1 AND lower(name) = lower($2)`, [direction, catName]);
    const [t] = await q.query<{ id: string; txn_no: string }>(
      `INSERT INTO transactions (occurred_on, kind, amount, category_id, account_id, description, notes, created_by, approved_by, approved_at, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, now(), 'count') RETURNING id, txn_no`,
      [b.on, direction, Math.abs(diffAmt), cat.id, a.id, `Cash count: ${diffAmt > 0 ? 'more' : 'less'} than recorded`, b.note ?? null, ctx.user!.id],
    );
    await audit(q, ctx, 'count', 'accounts', a.id, `Counted ${a.name}: ${b.counted} against ${a.balance} recorded. Adjustment TX-${t.txn_no}`, { recorded: a.balance, counted: b.counted });
    return { adjusted: diffAmt, transaction: t.id };
  });
});

route('GET', '/api/finance/categories', async (ctx) => {
  need(ctx, 'finance.view');
  return {
    categories: await ctx.q.query(`SELECT * FROM categories ORDER BY direction, sort, name`),
    funds: await ctx.q.query(`SELECT * FROM funds ORDER BY name`),
  };
});

route('POST', '/api/finance/categories', async (ctx) => {
  need(ctx, 'finance.approve');
  const b = await ctx.body(z.object({ id: opt(z.uuid()), name: text(60).min(2), direction: z.enum(['income', 'expense']), group_name: opt(text(60)), is_giving: z.boolean().default(false), active: z.boolean().default(true) }));
  if (b.id) {
    await ctx.q.query(`UPDATE categories SET name = $2, group_name = $3, is_giving = $4, active = $5 WHERE id = $1`, [b.id, b.name, b.group_name ?? null, b.is_giving, b.active]);
    await audit(ctx.q, ctx, 'update', 'categories', b.id, `Edited category ${b.name}`);
    return { id: b.id };
  }
  const [r] = await ctx.q.query<{ id: string }>(`INSERT INTO categories (name, direction, group_name, is_giving, active, sort) VALUES ($1, $2, $3, $4, $5, (SELECT coalesce(max(sort), 0) + 1 FROM categories)) RETURNING id`, [b.name, b.direction, b.group_name ?? null, b.is_giving, b.active]);
  await audit(ctx.q, ctx, 'create', 'categories', r.id, `Added ${b.direction} category ${b.name}`);
  return { id: r.id };
});

route('POST', '/api/finance/funds', async (ctx) => {
  need(ctx, 'finance.approve');
  const b = await ctx.body(z.object({ name: text(60).min(2), description: opt(text(300)) }));
  const [r] = await ctx.q.query<{ id: string }>(`INSERT INTO funds (name, description) VALUES ($1, $2) RETURNING id`, [b.name, b.description ?? null]);
  await audit(ctx.q, ctx, 'create', 'funds', r.id, `Added fund ${b.name}`);
  return { id: r.id };
});

// ------------------------------------------------------------------ transactions
export const TxnInput = z.object({
  occurred_on: date,
  kind: z.enum(['income', 'expense', 'transfer']),
  amount,
  currency: text(3).default('GHS'),
  fx_rate: z.number().positive().max(100000).default(1),
  category_id: opt(z.uuid()),
  fund_id: opt(z.uuid()),
  account_id: z.uuid('Choose where the money is'),
  to_account_id: opt(z.uuid()),
  person_id: opt(z.uuid()),
  party_name: opt(text(160)),
  description: text(300).default(''),
  reference: opt(text(80)),
  method: opt(z.enum(['cash', 'mobile_money', 'bank', 'cheque', 'card', 'other'])),
  event_id: opt(z.uuid()),
  loan_id: opt(z.uuid()),
  notes: opt(text(2000)),
});
export type TxnInputT = z.infer<typeof TxnInput>;

/** Checks a transaction makes sense before saving it. */
async function check(q: Db, t: TxnInputT) {
  if (t.kind === 'transfer') {
    if (!t.to_account_id) fail(400, 'Choose where the money went.');
    if (t.to_account_id === t.account_id) fail(400, 'A transfer needs two different accounts.');
  } else {
    if (!t.category_id) fail(400, 'Choose a category.');
    const [c] = await q.query<{ direction: string; active: boolean }>(`SELECT direction, active FROM categories WHERE id = $1`, [t.category_id]);
    if (!c) fail(400, 'That category doesn’t exist.');
    if (c.direction !== t.kind) fail(400, `That is an ${c.direction} category, but this is ${t.kind === 'income' ? 'income' : 'an expense'}.`);
  }
  const accs = await q.query<{ id: string; active: boolean }>(`SELECT id, active FROM accounts WHERE id = ANY($1::uuid[])`, [[t.account_id, t.to_account_id].filter(Boolean)]);
  if (accs.length !== [t.account_id, t.to_account_id].filter(Boolean).length) fail(400, 'That account doesn’t exist.');
  if (accs.some((a) => !a.active)) fail(400, 'That account is closed.');
  if (t.occurred_on > new Date(Date.now() + 864e5).toISOString().slice(0, 10)) fail(400, 'The date is in the future.');
}

export async function insertTxn(q: Db, ctx: Ctx, t: TxnInputT, opts: { source?: string; legacy_key?: string; needs_review?: boolean } = {}) {
  await check(q, t);
  const s = await settings(q);
  const base = t.amount * (t.fx_rate ?? 1);
  const pending = t.kind === 'expense' && base >= s.approval_limit && !can(ctx, 'finance.approve');
  const [r] = await q.query<{ id: string; txn_no: string }>(
    `INSERT INTO transactions (occurred_on, kind, amount, currency, fx_rate, category_id, fund_id, account_id, to_account_id, person_id, party_name, description, reference, method,
       event_id, loan_id, notes, status, approved_by, approved_at, created_by, source, legacy_key, needs_review)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24) RETURNING id, txn_no`,
    [t.occurred_on, t.kind, t.amount, t.currency.toUpperCase(), t.fx_rate, t.kind === 'transfer' ? null : t.category_id, t.fund_id ?? null, t.account_id, t.kind === 'transfer' ? t.to_account_id : null,
      t.person_id ?? null, t.party_name ?? null, t.description, t.reference ?? null, t.method ?? null, t.event_id ?? null, t.loan_id ?? null, t.notes ?? null,
      pending ? 'pending' : 'posted', pending ? null : ctx.user?.id ?? null, pending ? null : new Date().toISOString(), ctx.user?.id ?? null, opts.source ?? 'manual', opts.legacy_key ?? null, !!opts.needs_review],
  );
  await audit(q, ctx, 'create', 'transactions', r.id, `TX-${r.txn_no}: ${t.kind} ${t.currency} ${t.amount} ${t.description}`.trim(), snapshot(t as never));
  return { id: r.id, txn_no: Number(r.txn_no), pending };
}

route('GET', '/api/finance/transactions', async (ctx) => {
  need(ctx, 'finance.view');
  const { limit, offset } = paging(ctx, 500);
  const p = new Params();
  const w: string[] = ['true'];
  const qs = ctx.query;
  if (qs.get('from')) w.push(`t.occurred_on >= ${p.add(qs.get('from'))}::date`);
  if (qs.get('to')) w.push(`t.occurred_on <= ${p.add(qs.get('to'))}::date`);
  if (qs.get('kind')) w.push(`t.kind = ${p.add(qs.get('kind'))}`);
  if (qs.get('category')) w.push(`t.category_id = ${p.add(qs.get('category'))}`);
  if (qs.get('account')) w.push(`(t.account_id = ${p.add(qs.get('account'))} OR t.to_account_id = $${p.values.length})`);
  if (qs.get('person')) {
    need(ctx, 'giving.view');
    w.push(`t.person_id = ${p.add(qs.get('person'))}`);
  }
  if (qs.get('event')) w.push(`t.event_id = ${p.add(qs.get('event'))}`);
  if (qs.get('fund')) w.push(`t.fund_id = ${p.add(qs.get('fund'))}`);
  const status = qs.get('status');
  if (status) w.push(`t.status = ${p.add(status)}`);
  else if (qs.get('include_void') !== '1') w.push(`t.status <> 'void'`);
  if (qs.get('review') === '1') w.push(`t.needs_review`);
  const s = qs.get('q')?.trim();
  if (s) {
    const like = p.add(`%${s.toLowerCase()}%`);
    w.push(`(lower(t.description) LIKE ${like} OR lower(coalesce(t.party_name, '')) LIKE ${like} OR lower(coalesce(t.reference, '')) LIKE ${like}
      OR lower(coalesce(pp.first_name || ' ' || pp.last_name, '')) LIKE ${like} OR t.txn_no::text = ${p.add(s.replace(/^tx-?/i, ''))})`);
  }
  const giving = can(ctx, 'giving.view');
  const rows = await ctx.q.query(
    `SELECT t.id, t.txn_no, t.occurred_on::text, t.kind, t.amount::float, t.currency, t.fx_rate::float, t.status, t.needs_review, t.description, t.reference, t.method, t.notes, t.source,
       t.category_id, c.name AS category, c.is_giving, t.fund_id, f.name AS fund, t.account_id, a.name AS account, t.to_account_id, ta.name AS to_account,
       ${giving ? `t.person_id, pp.first_name || ' ' || pp.last_name AS person_name, t.party_name,` : `NULL AS person_id, CASE WHEN c.is_giving THEN NULL ELSE t.party_name END AS party_name, NULL AS person_name,`}
       t.event_id, e.title AS event_title, t.loan_id, t.void_reason, t.created_at, cu.display_name AS created_by_name, au.display_name AS approved_by_name,
       count(*) OVER () AS total_rows,
       sum(CASE WHEN t.kind = 'income' AND t.status = 'posted' THEN t.amount * t.fx_rate ELSE 0 END) OVER ()::float AS sum_in,
       sum(CASE WHEN t.kind = 'expense' AND t.status = 'posted' THEN t.amount * t.fx_rate ELSE 0 END) OVER ()::float AS sum_out
     FROM transactions t LEFT JOIN categories c ON c.id = t.category_id LEFT JOIN funds f ON f.id = t.fund_id
       JOIN accounts a ON a.id = t.account_id LEFT JOIN accounts ta ON ta.id = t.to_account_id LEFT JOIN people pp ON pp.id = t.person_id
       LEFT JOIN events e ON e.id = t.event_id LEFT JOIN users cu ON cu.id = t.created_by LEFT JOIN users au ON au.id = t.approved_by
     WHERE ${w.join(' AND ')} ORDER BY t.occurred_on DESC, t.txn_no DESC LIMIT ${limit} OFFSET ${offset}`,
    p.values,
  );
  const first = rows[0] as { total_rows?: string; sum_in?: number; sum_out?: number } | undefined;
  return {
    transactions: rows.map((r) => {
      const { total_rows, sum_in, sum_out, ...rest } = r as Record<string, unknown>;
      void total_rows, void sum_in, void sum_out;
      return rest;
    }),
    total: Number(first?.total_rows ?? 0),
    sums: { income: first?.sum_in ?? 0, expense: first?.sum_out ?? 0 },
  };
});

route('POST', '/api/finance/transactions', async (ctx) => {
  need(ctx, 'finance.record');
  const b = await ctx.body(TxnInput);
  return tx((q) => insertTxn(q, ctx, b));
});

/** Several entries at once (quick entry, a whole Sunday): all saved or none. */
route('POST', '/api/finance/transactions/batch', async (ctx) => {
  need(ctx, 'finance.record');
  const b = await ctx.body(z.object({ transactions: z.array(TxnInput).min(1).max(200) }));
  return tx(async (q) => {
    const out = [];
    for (const [i, t] of b.transactions.entries()) {
      try {
        out.push(await insertTxn(q, ctx, t, { source: 'batch' }));
      } catch (e) {
        throw Object.assign(e as Error, { message: `Line ${i + 1}: ${(e as Error).message}` });
      }
    }
    return { saved: out.length, transactions: out };
  });
});

route('PATCH', '/api/finance/transactions/:id', async (ctx) => {
  need(ctx, 'finance.record');
  const b = await ctx.body(TxnInput.partial().extend({ needs_review: z.boolean().optional() }));
  return tx(async (q) => {
    const [before] = await q.query<Record<string, unknown>>(`SELECT * FROM transactions WHERE id = $1 FOR UPDATE`, [ctx.params.id]);
    if (!before) fail(404, 'Transaction not found');
    if (before.status === 'void') fail(409, 'This entry was voided and can’t be changed.');
    const own = before.created_by === ctx.user!.id && before.status === 'pending';
    if (!can(ctx, 'finance.approve') && !own) fail(403, 'Only a finance approver can change a saved entry. Ask them, or void and re-enter it.');
    const merged = { ...(before as object), ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) } as Record<string, unknown>;
    const asInput = TxnInput.parse({
      ...merged,
      occurred_on: typeof merged.occurred_on === 'string' ? merged.occurred_on : new Date(merged.occurred_on as Date).toISOString().slice(0, 10),
      amount: Number(merged.amount),
      fx_rate: Number(merged.fx_rate),
    });
    await check(q, asInput);
    const fields = Object.keys(TxnInput.shape) as (keyof TxnInputT)[];
    const p = new Params();
    const sets = fields.map((f) => `${f} = ${p.add(f === 'category_id' && asInput.kind === 'transfer' ? null : f === 'to_account_id' && asInput.kind !== 'transfer' ? null : asInput[f] ?? null)}`);
    if (b.needs_review !== undefined) sets.push(`needs_review = ${p.add(b.needs_review)}`);
    else if (b.category_id) sets.push(`needs_review = false`);
    const [after] = await q.query<Record<string, unknown>>(`UPDATE transactions SET ${sets.join(', ')}, updated_at = now() WHERE id = ${p.add(ctx.params.id)} RETURNING *`, p.values);
    await audit(q, ctx, 'update', 'transactions', ctx.params.id, `Edited TX-${after.txn_no}`, diff(before, after));
    return { ok: true };
  });
});

route('POST', '/api/finance/transactions/:id/void', async (ctx) => {
  need(ctx, 'finance.approve');
  const b = await ctx.body(z.object({ reason: text(300).min(3, 'Say why it is being voided') }));
  const [t] = await ctx.q.query<{ txn_no: string; status: string }>(`SELECT txn_no, status FROM transactions WHERE id = $1`, [ctx.params.id]);
  if (!t) fail(404, 'Transaction not found');
  if (t.status === 'void') fail(409, 'Already voided.');
  await ctx.q.query(`UPDATE transactions SET status = 'void', void_reason = $2, voided_by = $3, voided_at = now(), updated_at = now() WHERE id = $1`, [ctx.params.id, b.reason, ctx.user!.id]);
  await audit(ctx.q, ctx, 'void', 'transactions', ctx.params.id, `Voided TX-${t.txn_no}: ${b.reason}`);
  return { ok: true };
});

route('POST', '/api/finance/transactions/:id/approve', async (ctx) => {
  need(ctx, 'finance.approve');
  const s = await settings(ctx.q);
  const [t] = await ctx.q.query<{ txn_no: string; status: string; created_by: string | null }>(`SELECT txn_no, status, created_by FROM transactions WHERE id = $1`, [ctx.params.id]);
  if (!t) fail(404, 'Transaction not found');
  if (t.status !== 'pending') fail(409, 'This entry isn’t waiting for approval.');
  if (t.created_by === ctx.user!.id && !s.allow_self_approval) fail(403, 'Someone else has to approve an entry you recorded.');
  await ctx.q.query(`UPDATE transactions SET status = 'posted', approved_by = $2, approved_at = now(), updated_at = now() WHERE id = $1`, [ctx.params.id, ctx.user!.id]);
  await audit(ctx.q, ctx, 'approve', 'transactions', ctx.params.id, `Approved TX-${t.txn_no}`);
  return { ok: true };
});

// ------------------------------------------------------------------ overview & reports
route('GET', '/api/finance/summary', async (ctx) => {
  need(ctx, 'finance.view');
  const from = ctx.query.get('from') ?? `${new Date().getFullYear()}-01-01`;
  const to = ctx.query.get('to') ?? new Date().toISOString().slice(0, 10);
  const [byCategory, byMonth, accounts, counts, loans] = await Promise.all([
    ctx.q.query(
      `SELECT t.kind, c.name AS category, c.group_name, sum(t.amount * t.fx_rate)::float AS total, count(*)::int AS n
       FROM transactions t JOIN categories c ON c.id = t.category_id
       WHERE t.status = 'posted' AND t.kind IN ('income', 'expense') AND t.occurred_on BETWEEN $1 AND $2 GROUP BY 1, 2, 3 ORDER BY 1, 4 DESC`,
      [from, to],
    ),
    ctx.q.query(
      `SELECT to_char(t.occurred_on, 'YYYY-MM') AS month,
         sum(CASE WHEN t.kind = 'income' THEN t.amount * t.fx_rate ELSE 0 END)::float AS income,
         sum(CASE WHEN t.kind = 'expense' THEN t.amount * t.fx_rate ELSE 0 END)::float AS expense
       FROM transactions t JOIN accounts a ON a.id = t.account_id
       WHERE t.status = 'posted' AND a.kind <> 'memo' AND t.occurred_on BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 1`,
      [from, to],
    ),
    accountBalances(ctx.q),
    ctx.q.query<{ pending: string; review: string }>(`SELECT count(*) FILTER (WHERE status = 'pending') AS pending, count(*) FILTER (WHERE needs_review AND status <> 'void') AS review FROM transactions`),
    loanBalances(ctx.q),
  ]);
  const real = accounts.filter((a) => a.kind !== 'memo' && a.active);
  return {
    from,
    to,
    byCategory,
    byMonth,
    accounts,
    cashPosition: real.reduce((s, a) => s + a.balance, 0),
    owedToHolders: real.filter((a) => a.kind === 'cash' && a.balance < 0).map((a) => ({ account: a.name, holder: a.holder_name, amount: -a.balance })),
    pending: Number(counts[0].pending),
    needsReview: Number(counts[0].review),
    loans: loans.filter((l) => l.outstanding > 0),
  };
});

route('GET', '/api/finance/report', async (ctx) => {
  need(ctx, 'finance.view');
  const year = Number(ctx.query.get('year')) || new Date().getFullYear();
  const rows = await ctx.q.query(
    `SELECT t.kind, c.id AS category_id, c.name AS category, c.group_name, extract(month FROM t.occurred_on)::int AS month, sum(t.amount * t.fx_rate)::float AS total
     FROM transactions t JOIN categories c ON c.id = t.category_id JOIN accounts a ON a.id = t.account_id
     WHERE t.status = 'posted' AND a.kind <> 'memo' AND extract(year FROM t.occurred_on) = $1 GROUP BY 1, 2, 3, 4, 5`,
    [year],
  );
  const budgets = await ctx.q.query(`SELECT category_id, amount::float FROM budgets WHERE year = $1`, [year]);
  const years = await ctx.q.query<{ y: number }>(`SELECT DISTINCT extract(year FROM occurred_on)::int AS y FROM transactions ORDER BY 1 DESC`);
  return { year, rows, budgets, years: years.map((y) => y.y) };
});

route('PUT', '/api/finance/budgets', async (ctx) => {
  need(ctx, 'finance.approve');
  const b = await ctx.body(z.object({ year: z.number().int().min(2000).max(2100), budgets: z.array(z.object({ category_id: z.uuid(), amount: z.number().min(0).max(1e10) })).max(200) }));
  await ctx.q.query(`DELETE FROM budgets WHERE year = $1`, [b.year]);
  for (const x of b.budgets) if (x.amount > 0) await ctx.q.query(`INSERT INTO budgets (category_id, year, amount) VALUES ($1, $2, $3)`, [x.category_id, b.year, x.amount]);
  await audit(ctx.q, ctx, 'update', 'budgets', String(b.year), `Set the ${b.year} budget`);
  return { ok: true };
});

/** Giving per person for a year (tithes, seeds, thanksgiving…). */
route('GET', '/api/finance/giving', async (ctx) => {
  need(ctx, 'finance.view', 'giving.view');
  const year = Number(ctx.query.get('year')) || new Date().getFullYear();
  const rows = await ctx.q.query(
    `SELECT t.person_id, coalesce(p.first_name || ' ' || p.last_name, t.party_name, 'Anonymous') AS name, p.member_no, p.status, c.name AS category,
       sum(t.amount * t.fx_rate)::float AS total, count(*)::int AS times, max(t.occurred_on)::text AS last_given,
       count(DISTINCT extract(month FROM t.occurred_on))::int AS months
     FROM transactions t JOIN categories c ON c.id = t.category_id LEFT JOIN people p ON p.id = t.person_id
     WHERE t.status = 'posted' AND t.kind = 'income' AND c.is_giving AND extract(year FROM t.occurred_on) = $1
     GROUP BY 1, 2, 3, 4, 5 ORDER BY 2`,
    [year],
  );
  return { year, rows };
});

route('GET', '/api/finance/giving/:personId', async (ctx) => {
  need(ctx, 'finance.view', 'giving.view');
  const year = Number(ctx.query.get('year')) || new Date().getFullYear();
  const [person] = await ctx.q.query(`SELECT id, first_name, last_name, member_no, address FROM people WHERE id = $1`, [ctx.params.personId]);
  if (!person) fail(404, 'Person not found');
  const rows = await ctx.q.query(
    `SELECT t.txn_no, t.occurred_on::text, c.name AS category, t.amount::float, t.currency, (t.amount * t.fx_rate)::float AS amount_ghs, t.description
     FROM transactions t JOIN categories c ON c.id = t.category_id
     WHERE t.person_id = $1 AND t.status = 'posted' AND t.kind = 'income' AND extract(year FROM t.occurred_on) = $2 ORDER BY t.occurred_on`,
    [ctx.params.personId, year],
  );
  const inKind = await ctx.q.query(`SELECT given_on::text, item, quantity::float, estimated_value::float FROM in_kind_gifts WHERE person_id = $1 AND extract(year FROM given_on) = $2 ORDER BY given_on`, [ctx.params.personId, year]);
  await audit(ctx.q, ctx, 'view', 'giving', ctx.params.personId, `Opened the ${year} giving statement`);
  return { year, person, rows, inKind };
});

// ------------------------------------------------------------------ loans (indebtedness)
async function loanBalances(q: Db) {
  return q.query<{ id: string; direction: string; party: string; principal: number; repaid: number; outstanding: number; taken_on: string; purpose: string | null; closed_on: string | null }>(
    `SELECT l.id, l.direction, coalesce(p.first_name || ' ' || p.last_name, l.party_name) AS party, l.principal::float, l.taken_on::text, l.purpose, l.closed_on::text, l.notes,
       coalesce((SELECT sum(t.amount * t.fx_rate) FROM transactions t WHERE t.loan_id = l.id AND t.status = 'posted'
         AND t.kind = CASE WHEN l.direction = 'borrowed' THEN 'expense' ELSE 'income' END), 0)::float AS repaid,
       (l.principal - coalesce((SELECT sum(t.amount * t.fx_rate) FROM transactions t WHERE t.loan_id = l.id AND t.status = 'posted'
         AND t.kind = CASE WHEN l.direction = 'borrowed' THEN 'expense' ELSE 'income' END), 0))::float AS outstanding
     FROM loans l LEFT JOIN people p ON p.id = l.person_id ORDER BY l.taken_on DESC`,
  );
}

route('GET', '/api/finance/loans', async (ctx) => {
  need(ctx, 'finance.view');
  const loans = await loanBalances(ctx.q);
  const payments = await ctx.q.query(
    `SELECT t.loan_id, t.id, t.txn_no, t.occurred_on::text, t.amount::float, t.kind, a.name AS account, t.status FROM transactions t JOIN accounts a ON a.id = t.account_id
     WHERE t.loan_id IS NOT NULL AND t.status <> 'void' ORDER BY t.occurred_on`,
  );
  return { loans, payments };
});

route('POST', '/api/finance/loans', async (ctx) => {
  need(ctx, 'finance.approve');
  const b = await ctx.body(
    z.object({
      direction: z.enum(['borrowed', 'lent']).default('borrowed'),
      person_id: opt(z.uuid()),
      party_name: opt(text(160)),
      principal: amount,
      taken_on: date,
      purpose: opt(text(300)),
      notes: opt(text(2000)),
      /** record the money coming in (or going out) now, into/from this account */
      account_id: opt(z.uuid()),
    }),
  );
  if (!b.person_id && !b.party_name) fail(400, 'Who is the loan with?');
  return tx(async (q) => {
    const [l] = await q.query<{ id: string }>(
      `INSERT INTO loans (direction, person_id, party_name, principal, taken_on, purpose, notes, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [b.direction, b.person_id ?? null, b.party_name ?? null, b.principal, b.taken_on, b.purpose ?? null, b.notes ?? null, ctx.user!.id],
    );
    if (b.account_id) {
      const catName = b.direction === 'borrowed' ? LOAN_RECEIVED_CATEGORY : 'Loan given';
      const dir = b.direction === 'borrowed' ? 'income' : 'expense';
      await q.query(`INSERT INTO categories (name, direction, group_name, sort) VALUES ($1, $2, 'Finance', 998) ON CONFLICT DO NOTHING`, [catName, dir]);
      const [cat] = await q.query<{ id: string }>(`SELECT id FROM categories WHERE direction = $1 AND lower(name) = lower($2)`, [dir, catName]);
      await insertTxn(q, ctx, { occurred_on: b.taken_on, kind: dir, amount: b.principal, currency: 'GHS', fx_rate: 1, category_id: cat.id, account_id: b.account_id, person_id: b.person_id ?? null, party_name: b.party_name ?? null, description: `${b.direction === 'borrowed' ? 'Loan from' : 'Loan to'} ${b.party_name ?? 'member'}${b.purpose ? ` (${b.purpose})` : ''}`, loan_id: l.id } as TxnInputT, { source: 'loan' });
    }
    await audit(q, ctx, 'create', 'loans', l.id, `${b.direction === 'borrowed' ? 'Borrowed' : 'Lent'} ${b.principal}${b.purpose ? ` for ${b.purpose}` : ''}`);
    return { id: l.id };
  });
});

/** Pay back part of a loan: an expense (or income, for money the church lent) linked to it. */
route('POST', '/api/finance/loans/:id/payments', async (ctx) => {
  need(ctx, 'finance.record');
  const b = await ctx.body(z.object({ amount, occurred_on: date, account_id: z.uuid(), notes: opt(text(500)) }));
  return tx(async (q) => {
    const [l] = await q.query<{ id: string; direction: string; person_id: string | null; party_name: string | null }>(`SELECT * FROM loans WHERE id = $1`, [ctx.params.id]);
    if (!l) fail(404, 'Loan not found');
    const dir = l.direction === 'borrowed' ? 'expense' : 'income';
    const catName = l.direction === 'borrowed' ? 'Loan repayment' : 'Loan repaid to us';
    await q.query(`INSERT INTO categories (name, direction, group_name, sort) VALUES ($1, $2, 'Finance', 998) ON CONFLICT DO NOTHING`, [catName, dir]);
    const [cat] = await q.query<{ id: string }>(`SELECT id FROM categories WHERE direction = $1 AND lower(name) = lower($2)`, [dir, catName]);
    const r = await insertTxn(q, ctx, { occurred_on: b.occurred_on, kind: dir, amount: b.amount, currency: 'GHS', fx_rate: 1, category_id: cat.id, account_id: b.account_id, person_id: l.person_id, party_name: l.party_name, description: `Loan repayment${l.party_name ? ` – ${l.party_name}` : ''}`, loan_id: l.id, notes: b.notes ?? null } as TxnInputT, { source: 'loan' });
    const [bal] = (await loanBalances(q)).filter((x) => x.id === l.id);
    if (bal && bal.outstanding <= 0.005) await q.query(`UPDATE loans SET closed_on = $2 WHERE id = $1 AND closed_on IS NULL`, [l.id, b.occurred_on]);
    return r;
  });
});

// ------------------------------------------------------------------ in-kind gifts & assets
const InKind = z.object({
  given_on: date,
  person_id: opt(z.uuid()),
  giver_name: opt(text(160)),
  item: text(200).min(2),
  quantity: opt(z.number().min(0).max(1e8)),
  estimated_value: opt(z.number().min(0).max(1e10)),
  purpose: opt(text(300)),
  notes: opt(text(1000)),
});

route('GET', '/api/finance/in-kind', async (ctx) => {
  need(ctx, 'finance.view');
  const giving = can(ctx, 'giving.view');
  return {
    gifts: await ctx.q.query(
      `SELECT g.id, g.given_on::text, g.item, g.quantity::float, g.estimated_value::float, g.purpose, g.notes,
         ${giving ? `g.person_id, coalesce(p.first_name || ' ' || p.last_name, g.giver_name) AS giver` : `NULL AS person_id, NULL AS giver`}
       FROM in_kind_gifts g LEFT JOIN people p ON p.id = g.person_id ORDER BY g.given_on DESC`,
    ),
  };
});
route('POST', '/api/finance/in-kind', async (ctx) => {
  need(ctx, 'finance.record');
  const b = await ctx.body(InKind.extend({ id: opt(z.uuid()) }));
  if (b.id) {
    await ctx.q.query(`UPDATE in_kind_gifts SET given_on = $2, person_id = $3, giver_name = $4, item = $5, quantity = $6, estimated_value = $7, purpose = $8, notes = $9 WHERE id = $1`, [b.id, b.given_on, b.person_id ?? null, b.giver_name ?? null, b.item, b.quantity ?? null, b.estimated_value ?? null, b.purpose ?? null, b.notes ?? null]);
    await audit(ctx.q, ctx, 'update', 'in_kind_gifts', b.id, `Edited gift: ${b.item}`);
    return { id: b.id };
  }
  const [r] = await ctx.q.query<{ id: string }>(
    `INSERT INTO in_kind_gifts (given_on, person_id, giver_name, item, quantity, estimated_value, purpose, notes, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [b.given_on, b.person_id ?? null, b.giver_name ?? null, b.item, b.quantity ?? null, b.estimated_value ?? null, b.purpose ?? null, b.notes ?? null, ctx.user!.id],
  );
  await audit(ctx.q, ctx, 'create', 'in_kind_gifts', r.id, `Gift in kind: ${b.item}`);
  return { id: r.id };
});

const Asset = z.object({
  name: text(160).min(2),
  model: opt(text(160)),
  serial_no: opt(text(80)),
  acquired_on: opt(date),
  cost: opt(z.number().min(0).max(1e10)),
  condition: opt(z.enum(['new', 'good', 'fair', 'poor', 'broken'])),
  location: opt(text(160)),
  custodian_id: opt(z.uuid()),
  notes: opt(text(1000)),
  disposed_on: opt(date),
});

route('GET', '/api/finance/assets', async (ctx) => {
  need(ctx, 'finance.view');
  return {
    assets: await ctx.q.query(
      `SELECT a.id, a.name, a.model, a.serial_no, a.acquired_on::text, a.cost::float, a.condition, a.location, a.custodian_id, a.notes, a.disposed_on::text,
         p.first_name || ' ' || p.last_name AS custodian FROM assets a LEFT JOIN people p ON p.id = a.custodian_id ORDER BY a.disposed_on NULLS FIRST, lower(a.name)`,
    ),
  };
});
route('POST', '/api/finance/assets', async (ctx) => {
  need(ctx, 'finance.record');
  const b = await ctx.body(Asset.extend({ id: opt(z.uuid()) }));
  const vals = [b.name, b.model ?? null, b.serial_no ?? null, b.acquired_on ?? null, b.cost ?? null, b.condition ?? null, b.location ?? null, b.custodian_id ?? null, b.notes ?? null, b.disposed_on ?? null];
  if (b.id) {
    const [before] = await ctx.q.query<Record<string, unknown>>(`SELECT * FROM assets WHERE id = $1`, [b.id]);
    const [after] = await ctx.q.query<Record<string, unknown>>(
      `UPDATE assets SET name = $2, model = $3, serial_no = $4, acquired_on = $5, cost = $6, condition = $7, location = $8, custodian_id = $9, notes = $10, disposed_on = $11, updated_at = now() WHERE id = $1 RETURNING *`,
      [b.id, ...vals],
    );
    await audit(ctx.q, ctx, 'update', 'assets', b.id, `Edited asset ${b.name}`, diff(before, after));
    return { id: b.id };
  }
  const [r] = await ctx.q.query<{ id: string }>(`INSERT INTO assets (name, model, serial_no, acquired_on, cost, condition, location, custodian_id, notes, disposed_on) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`, vals);
  await audit(ctx.q, ctx, 'create', 'assets', r.id, `Added asset ${b.name}`);
  return { id: r.id };
});
