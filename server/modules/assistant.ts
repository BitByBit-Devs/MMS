/**
 * The AI helper, on free models (Groq → Gemini → OpenRouter, whichever keys are set).
 *
 *  - Ask: questions about the church's records. The AI can only look things up through tools
 *    that run here with the asking user's permissions, so it never sees more than they could.
 *  - Quick entry: paste or say "Sunday offering 520, tithe Ama 200, bought water 40" and get
 *    ready-to-check entries. Nothing is saved until a person confirms.
 *  - Monthly summary: numbers worked out here, written up by the AI.
 * Everything still works without AI keys, with simpler rule-based versions.
 */
import { z } from 'zod';
import { guessCategory } from '../../shared/categorize.js';
import { MONTHS, tidyPhone } from '../../shared/model.js';
import { aiChat, aiStatus, aiTranscribe } from '../ai.js';
import { can, need } from '../auth.js';
import type { Db } from '../db.js';
import { fail, route, type Ctx } from '../http.js';
import { Params, peopleScope } from '../scope.js';
import { accountBalances } from './finance.js';

type Msg = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; tool_calls?: ToolCall[]; tool_call_id?: string };
type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };

async function aiSettings(q: Db) {
  const [r] = await q.query<{ value: { enabled?: boolean; share_names?: boolean } }>(`SELECT value FROM settings WHERE key = 'ai'`);
  return { enabled: r?.value?.enabled !== false, share_names: r?.value?.share_names !== false };
}

async function ask(messages: Msg[], opts: { tools?: unknown[]; json?: boolean; max_tokens?: number } = {}) {
  const r = await aiChat({ messages, ...opts });
  if (r.status !== 200) fail(r.status, (r.body as { error?: string }).error ?? 'The assistant is not available.');
  return (r.body as { message: Msg; provider: string });
}

function parseJson<T>(s: string): T | null {
  const m = s.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]) as T;
  } catch {
    return null;
  }
}

route('GET', '/api/ai/status', async (ctx) => {
  const s = await aiSettings(ctx.q);
  const st = aiStatus().body as { chat: boolean; voice: boolean; providers: string[] };
  return { ...st, enabled: s.enabled, chat: st.chat && s.enabled, allowed: can(ctx, 'ai.use') };
});

route('POST', '/api/ai/transcribe', async (ctx) => {
  need(ctx, 'ai.use');
  const b = await ctx.body(z.object({ audio: z.string().max(5_000_000), mime: z.string().max(60).optional() }));
  const r = await aiTranscribe(b);
  if (r.status !== 200) fail(r.status, (r.body as { error: string }).error);
  return r.body;
}, { maxBody: 5_200_000 });

// ------------------------------------------------------------------ finding people by name
/** Best match for a name someone typed or said, using aliases and loose spelling. */
export async function matchPerson(q: Db, ctx: Ctx | null, name: string): Promise<{ id: string; name: string; sure: boolean } | null> {
  const clean = name.replace(/^(mr|mrs|ms|miss|dr|ps|pastor|rev|elder|deacon(ess)?|madam|bro|sis)\.?\s+/i, '').replace(/[^\p{L}\s'-]/gu, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  if (clean.length < 2) return null;
  const p = new Params();
  const n = p.add(clean);
  const scope = ctx ? peopleScope(ctx, p) : 'true';
  const rows = await q.query<{ id: string; name: string; exact: boolean; score: number }>(
    `WITH c AS (
       SELECT p.id, p.first_name || ' ' || p.last_name AS name, lower(p.first_name || ' ' || p.last_name) AS full_name, lower(p.first_name) AS first,
         lower(coalesce(p.preferred_name, '')) AS pref, p.status
       FROM people p WHERE p.archived_at IS NULL AND ${scope})
     SELECT c.id, c.name,
       (c.full_name = ${n} OR EXISTS (SELECT 1 FROM person_aliases a WHERE a.person_id = c.id AND lower(a.alias) = ${n})) AS exact,
       greatest(similarity(c.full_name, ${n}), coalesce((SELECT max(similarity(lower(a.alias), ${n})) FROM person_aliases a WHERE a.person_id = c.id), 0),
         CASE WHEN c.first = ${n} OR c.pref = ${n} THEN 0.6 ELSE 0 END) AS score
     FROM c ORDER BY exact DESC, score DESC, (c.status IN ('member', 'new')) DESC LIMIT 2`,
    p.values,
  );
  const [a, b] = rows;
  if (!a || (!a.exact && a.score < 0.45)) return null;
  const sure = a.exact || (a.score >= 0.6 && (!b || a.score - b.score > 0.15));
  return { id: a.id, name: a.name, sure };
}

// ------------------------------------------------------------------ quick money entry
const QuickEntry = z.object({
  text: z.string().trim().min(2).max(4000),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  account_id: z.uuid().nullish(),
});

interface Draft {
  occurred_on: string;
  kind: 'income' | 'expense' | 'transfer';
  amount: number;
  category_id: string | null;
  category: string | null;
  account_id: string | null;
  to_account_id: string | null;
  person_id: string | null;
  person_name: string | null;
  party_name: string | null;
  description: string;
  method: string | null;
  check: string[];
}

/** Without AI: one entry per line or comma, "<words> <amount>". */
function ruleParse(text: string) {
  const out: { kind: 'income' | 'expense'; amount: number; description: string; giver?: string }[] = [];
  for (const part of text.split(/[\n;,]+/)) {
    const m = part.trim().match(/^(.*?)(?:gh[¢₵s]?|ghc|cedis)?\s*([\d,]+(?:\.\d{1,2})?)\s*(?:gh[¢₵s]?|ghc|cedis)?\s*(.*)$/i);
    if (!m) continue;
    const amount = Number(m[2].replace(/,/g, ''));
    if (!amount) continue;
    const description = `${m[1]} ${m[3]}`.replace(/\s+/g, ' ').trim();
    const expense = /\b(bought|buy|paid|pay|spent|for the|purchase|allowance|transport|fuel|repair|rent|bill)\b/i.test(description);
    const tithe = description.match(/^tithe\s+(?:from\s+|by\s+)?(.+)$/i) ?? description.match(/^(.+?)\s+tithe$/i);
    out.push({ kind: expense ? 'expense' : 'income', amount, description, giver: tithe?.[1] });
  }
  return out;
}

route('POST', '/api/ai/quick-entry', async (ctx) => {
  need(ctx, 'finance.record');
  const b = await ctx.body(QuickEntry);
  const [cats, accounts] = await Promise.all([
    ctx.q.query<{ id: string; name: string; direction: string }>(`SELECT id, name, direction FROM categories WHERE active ORDER BY sort`),
    accountBalances(ctx.q).then((a) => a.filter((x) => x.active && x.kind !== 'memo')),
  ]);
  const settings = await aiSettings(ctx.q);
  const useAi = settings.enabled && (aiStatus().body as { chat: boolean }).chat && can(ctx, 'ai.use');

  type Raw = { kind?: string; amount?: number; category?: string; account?: string; to_account?: string; giver?: string; description?: string; date?: string; method?: string };
  let raw: Raw[] = [];
  let provider: string | null = null;
  if (useAi) {
    const sys =
      `You turn a church treasurer's notes into money entries. Today is ${new Date().toISOString().slice(0, 10)}; default date ${b.date}. Currency is Ghana cedis.\n` +
      `Income categories: ${cats.filter((c) => c.direction === 'income').map((c) => c.name).join(', ')}.\n` +
      `Expense categories: ${cats.filter((c) => c.direction === 'expense').map((c) => c.name).join(', ')}.\n` +
      `Accounts (who holds the money): ${accounts.map((a) => a.name + (a.holder_name ? ` (${a.holder_name})` : '')).join(', ')}.\n` +
      `Reply with JSON only: {"entries":[{"kind":"income|expense|transfer","amount":number,"category":"exact category name or null","account":"account name or null",` +
      `"to_account":"for transfers only","giver":"person's name for tithes, seeds, thanksgiving, or who was paid","description":"short description","date":"YYYY-MM-DD","method":"cash|mobile_money|bank|cheque|null"}]}.\n` +
      `One entry per amount. Tithes, seeds and thanksgiving name the giver. "Kofi gave Ama 500" is a transfer. Never invent amounts.`;
    try {
      const r = await ask([{ role: 'system', content: sys }, { role: 'user', content: b.text }], { json: true, max_tokens: 2000 });
      raw = parseJson<{ entries: Raw[] }>(r.message.content)?.entries ?? [];
      provider = r.provider;
    } catch {
      raw = [];
    }
  }
  if (!raw.length) raw = ruleParse(b.text).map((r) => ({ ...r }));

  const findAccount = (name?: string | null) => {
    if (!name) return null;
    const n = name.toLowerCase();
    return accounts.find((a) => a.name.toLowerCase() === n) ?? accounts.find((a) => a.name.toLowerCase().includes(n) || (a.holder_name ?? '').toLowerCase().includes(n) || n.includes(a.name.toLowerCase())) ?? null;
  };
  const drafts: Draft[] = [];
  for (const r of raw.slice(0, 100)) {
    const amount = Math.round(Number(r.amount) * 100) / 100;
    if (!(amount > 0)) continue;
    const kind = (['income', 'expense', 'transfer'].includes(r.kind ?? '') ? r.kind : 'income') as Draft['kind'];
    const check: string[] = [];
    const description = (r.description ?? '').slice(0, 300) || (r.category ?? '');
    let category: { id: string; name: string } | undefined;
    if (kind !== 'transfer') {
      category = cats.find((c) => c.direction === kind && c.name.toLowerCase() === (r.category ?? '').toLowerCase());
      if (!category) {
        const g = guessCategory(`${r.category ?? ''} ${description}`, kind);
        category = cats.find((c) => c.direction === kind && c.name === g.category);
        if (g.confidence === 'low') check.push('Check the category');
      }
    }
    const acc = findAccount(r.account) ?? (b.account_id ? accounts.find((a) => a.id === b.account_id) : null) ?? null;
    if (!acc) check.push('Choose the account');
    const to = kind === 'transfer' ? findAccount(r.to_account) : null;
    if (kind === 'transfer' && !to) check.push('Choose where the money went');
    let person: Awaited<ReturnType<typeof matchPerson>> = null;
    if (r.giver && can(ctx, 'people.view')) {
      person = await matchPerson(ctx.q, ctx, r.giver);
      if (person && !person.sure) check.push(`Is this ${person.name}?`);
      if (!person && category && /tithe|seed|thanksgiving/i.test(category.name)) check.push(`“${r.giver}” isn’t in the members list`);
    }
    const date = /^\d{4}-\d{2}-\d{2}$/.test(r.date ?? '') ? r.date! : b.date;
    drafts.push({
      occurred_on: date,
      kind,
      amount,
      category_id: category?.id ?? null,
      category: category?.name ?? null,
      account_id: acc?.id ?? null,
      to_account_id: to?.id ?? null,
      person_id: person?.id ?? null,
      person_name: person?.name ?? null,
      party_name: person ? null : r.giver ?? null,
      description,
      method: r.method && ['cash', 'mobile_money', 'bank', 'cheque', 'card', 'other'].includes(r.method) ? r.method : null,
      check,
    });
  }
  return { drafts, usedAi: !!provider, provider };
});

// ------------------------------------------------------------------ quick people entry (evangelism lists)
route('POST', '/api/ai/quick-people', async (ctx) => {
  need(ctx, 'people.edit');
  const b = await ctx.body(z.object({ text: z.string().trim().min(2).max(8000), status: z.enum(['contact', 'visitor', 'potential', 'new', 'member']).default('contact') }));
  type Raw = { first_name?: string; last_name?: string; phone?: string; address?: string; gender?: string; notes?: string };
  let raw: Raw[] = [];
  const st = await aiSettings(ctx.q);
  if (st.enabled && (aiStatus().body as { chat: boolean }).chat && can(ctx, 'ai.use')) {
    try {
      const r = await ask(
        [
          { role: 'system', content: 'Extract people from the text (names, Ghana phone numbers, area/place, notes). Reply with JSON only: {"people":[{"first_name":"","last_name":"","phone":"","address":"","gender":"male|female|null","notes":""}]}. Keep spelling as written. Do not invent data.' },
          { role: 'user', content: b.text },
        ],
        { json: true, max_tokens: 3000 },
      );
      raw = parseJson<{ people: Raw[] }>(r.message.content)?.people ?? [];
    } catch {
      raw = [];
    }
  }
  if (!raw.length)
    raw = b.text.split(/\n+/).map((line) => {
      const phone = line.match(/(\+?233|0)[\s-]?\d{2}[\s-]?\d{3}[\s-]?\d{4}/)?.[0];
      const rest = line.replace(phone ?? '', '').replace(/[-–,:|]+/g, ' ').replace(/\s+/g, ' ').trim();
      const [first, ...others] = rest.split(' ');
      return { first_name: first, last_name: others.slice(0, 2).join(' '), notes: others.slice(2).join(' ') || undefined, phone };
    }).filter((r) => r.first_name);
  const drafts = [];
  for (const r of raw.slice(0, 200)) {
    if (!r.first_name) continue;
    const phone = tidyPhone(r.phone);
    const dup = phone ? (await ctx.q.query<{ id: string; name: string }>(`SELECT id, first_name || ' ' || last_name AS name FROM people WHERE (phone = $1 OR phone2 = $1) AND archived_at IS NULL LIMIT 1`, [phone]))[0] : undefined;
    drafts.push({ first_name: r.first_name.trim(), last_name: (r.last_name ?? '').trim(), phone, address: r.address ?? null, gender: r.gender === 'male' || r.gender === 'female' ? r.gender : null, notes: r.notes ?? null, status: b.status, duplicate: dup ?? null });
  }
  return { drafts };
});

// ------------------------------------------------------------------ monthly summary
route('POST', '/api/ai/summary', async (ctx) => {
  if (!can(ctx, 'finance.view') && !can(ctx, 'services.view') && !can(ctx, 'people.view')) fail(403, 'You don’t have permission to do that.');
  const b = await ctx.body(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) }));
  const from = `${b.month}-01`;
  const facts: Record<string, unknown> = { month: `${MONTHS[Number(b.month.slice(5)) - 1]} ${b.month.slice(0, 4)}` };
  if (can(ctx, 'finance.view')) {
    facts.money = await ctx.q.query(
      `SELECT t.kind, c.name AS category, round(sum(t.amount * t.fx_rate)::numeric, 2)::float AS total FROM transactions t JOIN categories c ON c.id = t.category_id JOIN accounts a ON a.id = t.account_id
       WHERE t.status = 'posted' AND a.kind <> 'memo' AND t.occurred_on >= $1::date AND t.occurred_on < ($1::date + interval '1 month') GROUP BY 1, 2 ORDER BY 1, 3 DESC`,
      [from],
    );
    const [prev] = await ctx.q.query(
      `SELECT round(coalesce(sum(t.amount * t.fx_rate) FILTER (WHERE t.kind = 'income'), 0)::numeric, 2)::float AS income, round(coalesce(sum(t.amount * t.fx_rate) FILTER (WHERE t.kind = 'expense'), 0)::numeric, 2)::float AS expense
       FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.status = 'posted' AND a.kind <> 'memo' AND t.occurred_on >= ($1::date - interval '1 month') AND t.occurred_on < $1::date`,
      [from],
    );
    facts.previous_month = prev;
    facts.balances = (await accountBalances(ctx.q)).filter((a) => a.active && a.kind !== 'memo').map((a) => ({ account: a.name, balance: Math.round(a.balance * 100) / 100 }));
  }
  if (can(ctx, 'services.view'))
    facts.services = await ctx.q.query(
      `SELECT e.starts_at::date::text AS day, e.kind, e.message_title, a.men, a.women, a.children, a.first_timers FROM events e LEFT JOIN attendance_counts a ON a.event_id = e.id
       WHERE e.starts_at >= $1::date AND e.starts_at < ($1::date + interval '1 month') ORDER BY e.starts_at`,
      [from],
    );
  if (can(ctx, 'people.view')) {
    const p = new Params();
    const f = p.add(from);
    const [n] = await ctx.q.query(
      `SELECT count(*) FILTER (WHERE p.status IN ('visitor', 'potential') AND p.first_visit_on >= ${f}::date AND p.first_visit_on < (${f}::date + interval '1 month'))::int AS new_visitors,
              count(*) FILTER (WHERE p.joined_on >= ${f}::date AND p.joined_on < (${f}::date + interval '1 month'))::int AS joined,
              count(*) FILTER (WHERE p.status = 'contact' AND p.created_at >= ${f}::date AND p.created_at < (${f}::date + interval '1 month'))::int AS new_contacts
       FROM people p WHERE p.archived_at IS NULL AND ${peopleScope(ctx, p)}`,
      p.values,
    );
    facts.people = n;
  }
  let text: string | null = null;
  const st = await aiSettings(ctx.q);
  if (st.enabled && can(ctx, 'ai.use') && (aiStatus().body as { chat: boolean }).chat) {
    try {
      const r = await ask([
        { role: 'system', content: 'You write a short monthly report for a church leadership meeting in Ghana. Plain, warm, factual. Use only the numbers given (GH₵). 2–4 short paragraphs: giving and spending, attendance, people, then one or two things worth attention. No headings, no markdown tables.' },
        { role: 'user', content: JSON.stringify(facts) },
      ], { max_tokens: 900 });
      text = r.message.content.trim();
    } catch {
      text = null;
    }
  }
  return { facts, text };
});

// ------------------------------------------------------------------ ask (chat with tools)
interface ToolDef {
  perm: string[];
  def: { name: string; description: string; parameters: Record<string, unknown> };
  run: (ctx: Ctx, a: Record<string, unknown>) => Promise<unknown>;
  /** a change the user must confirm in the app; not run here */
  proposal?: boolean;
}

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.slice(0, max) : undefined);
const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

const TOOLS: ToolDef[] = [
  {
    perm: ['people.view'],
    def: { name: 'find_people', description: 'Find people by name, status, department, cell or label. Returns up to 25 with a total count.', parameters: { type: 'object', properties: { name: { type: 'string' }, status: { type: 'string', enum: ['contact', 'visitor', 'potential', 'new', 'member', 'inactive', 'moved', 'deceased'] }, department: { type: 'string' }, label: { type: 'string' }, missing: { type: 'string', enum: ['phone', 'birthday', 'joined', 'gender', 'department', 'cell'] } } } },
    run: async (ctx, a) => {
      const p = new Params();
      const w = ['p.archived_at IS NULL', peopleScope(ctx, p)];
      if (str(a.name)) w.push(`lower(p.first_name || ' ' || p.last_name) LIKE ${p.add(`%${str(a.name)!.toLowerCase()}%`)}`);
      if (str(a.status)) w.push(`p.status = ${p.add(a.status)}`);
      if (str(a.label)) w.push(`${p.add(a.label)} = ANY(p.labels)`);
      if (str(a.department)) w.push(`EXISTS (SELECT 1 FROM department_members dm JOIN departments d ON d.id = dm.department_id WHERE dm.person_id = p.id AND lower(d.name) LIKE ${p.add(`%${str(a.department)!.toLowerCase()}%`)})`);
      const missing: Record<string, string> = { phone: 'p.phone IS NULL', birthday: 'p.birth_month IS NULL', joined: 'p.joined_on IS NULL', gender: 'p.gender IS NULL', department: 'NOT EXISTS (SELECT 1 FROM department_members dm WHERE dm.person_id = p.id)', cell: 'NOT EXISTS (SELECT 1 FROM cell_members cm WHERE cm.person_id = p.id)' };
      if (str(a.missing) && missing[a.missing as string]) w.push(missing[a.missing as string]);
      const rows = await ctx.q.query(
        `SELECT p.id, p.first_name || ' ' || p.last_name AS name, p.status, p.gender, p.joined_on::text, count(*) OVER () AS total,
           (SELECT string_agg(d.name, ', ') FROM department_members dm JOIN departments d ON d.id = dm.department_id WHERE dm.person_id = p.id) AS departments
         FROM people p WHERE ${w.join(' AND ')} ORDER BY lower(p.first_name) LIMIT 25`,
        p.values,
      );
      return { total: Number((rows[0] as { total?: string })?.total ?? 0), people: rows.map((r) => ({ ...(r as object), total: undefined })) };
    },
  },
  {
    perm: ['people.view'],
    def: { name: 'person_details', description: 'Details of one person: groups, cell, recent notes and duties.', parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
    run: async (ctx, a) => {
      const p = new Params();
      const id = p.add(str(a.id));
      const contact = can(ctx, 'people.contact');
      const [row] = await ctx.q.query(
        `SELECT p.id, p.first_name, p.last_name, p.status, p.gender, p.joined_on::text, p.first_visit_on::text, p.occupation, p.labels,
           ${contact ? 'p.phone, p.birth_day, p.birth_month,' : ''}
           (SELECT string_agg(d.name || ' (' || dm.role || ')', ', ') FROM department_members dm JOIN departments d ON d.id = dm.department_id WHERE dm.person_id = p.id) AS departments,
           (SELECT c.name FROM cell_members cm JOIN cells c ON c.id = cm.cell_id WHERE cm.person_id = p.id) AS cell,
           (SELECT json_agg(x) FROM (SELECT kind, summary, occurred_at::date::text AS day FROM interactions i WHERE i.person_id = p.id ORDER BY occurred_at DESC LIMIT 5) x) AS recent_notes,
           (SELECT count(*) FROM event_roles er WHERE er.person_id = p.id)::int AS duties_done
         FROM people p WHERE p.id::text = ${id} AND ${peopleScope(ctx, p)}`,
        p.values,
      );
      return row ?? { error: 'Not found or not visible to you' };
    },
  },
  {
    perm: ['people.view'],
    def: { name: 'people_counts', description: 'How many people there are by status, gender and how many joined each year.', parameters: { type: 'object', properties: {} } },
    run: async (ctx) => {
      const p = new Params();
      const s = peopleScope(ctx, p);
      return {
        by_status: await ctx.q.query(`SELECT p.status, count(*)::int AS n FROM people p WHERE p.archived_at IS NULL AND ${s} GROUP BY 1`, p.values),
        by_gender: await ctx.q.query(`SELECT coalesce(p.gender, 'unknown') AS gender, count(*)::int AS n FROM people p WHERE p.archived_at IS NULL AND p.status IN ('member', 'new') AND ${s} GROUP BY 1`, p.values),
        joined_by_year: await ctx.q.query(`SELECT extract(year FROM p.joined_on)::int AS year, count(*)::int AS n FROM people p WHERE p.joined_on IS NOT NULL AND ${s} GROUP BY 1 ORDER BY 1`, p.values),
      };
    },
  },
  {
    perm: ['people.view'],
    def: { name: 'birthdays', description: 'Birthdays in a month (1–12).', parameters: { type: 'object', properties: { month: { type: 'integer' } }, required: ['month'] } },
    run: async (ctx, a) => {
      const p = new Params();
      const m = p.add(Number(a.month) || new Date().getMonth() + 1);
      return ctx.q.query(`SELECT p.first_name || ' ' || p.last_name AS name, p.birth_day AS day FROM people p WHERE p.archived_at IS NULL AND p.status NOT IN ('moved', 'deceased') AND p.birth_month = ${m} AND ${peopleScope(ctx, p)} ORDER BY p.birth_day`, p.values);
    },
  },
  {
    perm: ['people.view'],
    def: { name: 'follow_ups', description: 'Follow-ups that are due or overdue, and recent visitors nobody has contacted.', parameters: { type: 'object', properties: {} } },
    run: async (ctx) => {
      const p = new Params();
      const s = peopleScope(ctx, p);
      return {
        due: await ctx.q.query(`SELECT p.first_name || ' ' || p.last_name AS name, i.summary, i.due_on::text FROM interactions i JOIN people p ON p.id = i.person_id WHERE i.done_at IS NULL AND i.due_on <= current_date + 7 AND ${s} ORDER BY i.due_on LIMIT 30`, p.values),
        not_contacted: await ctx.q.query(
          `SELECT p.first_name || ' ' || p.last_name AS name, p.status, p.first_visit_on::text FROM people p WHERE p.archived_at IS NULL AND p.status IN ('visitor', 'potential', 'contact') AND p.created_at > now() - interval '90 days'
             AND NOT EXISTS (SELECT 1 FROM interactions i WHERE i.person_id = p.id AND i.done_at IS NOT NULL) AND ${s} LIMIT 30`,
          p.values,
        ),
      };
    },
  },
  {
    perm: ['services.view'],
    def: { name: 'attendance', description: 'Service attendance (men, women, children, first timers) between two dates.', parameters: { type: 'object', properties: { from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string' } } } },
    run: async (ctx, a) =>
      ctx.q.query(
        `SELECT e.starts_at::date::text AS day, e.kind, e.message_title, coalesce(pr.first_name || ' ' || pr.last_name, e.preacher_name) AS preacher, a.men, a.women, a.children, a.first_timers
         FROM events e LEFT JOIN attendance_counts a ON a.event_id = e.id LEFT JOIN people pr ON pr.id = e.preacher_id
         WHERE e.starts_at >= $1::date AND e.starts_at < $2::date + 1 ORDER BY e.starts_at LIMIT 120`,
        [isDate(a.from) ? a.from : new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10), isDate(a.to) ? a.to : new Date().toISOString().slice(0, 10)],
      ),
  },
  {
    perm: ['services.view'],
    def: { name: 'who_served', description: 'Who did which duty (preacher, P&W, ushering…) at services between two dates, optionally for one person name.', parameters: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, name: { type: 'string' } } } },
    run: async (ctx, a) =>
      ctx.q.query(
        `SELECT e.starts_at::date::text AS day, er.role, coalesce(p.first_name || ' ' || p.last_name, er.name) AS who FROM event_roles er JOIN events e ON e.id = er.event_id LEFT JOIN people p ON p.id = er.person_id
         WHERE e.starts_at >= $1::date AND e.starts_at < $2::date + 1 AND ($3::text IS NULL OR lower(coalesce(p.first_name || ' ' || p.last_name, er.name)) LIKE '%' || lower($3) || '%') ORDER BY e.starts_at, er.sort LIMIT 200`,
        [isDate(a.from) ? a.from : new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10), isDate(a.to) ? a.to : new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10), str(a.name) ?? null],
      ),
  },
  {
    perm: ['finance.view'],
    def: { name: 'money_totals', description: 'Income and expenses between two dates, grouped by category or by month.', parameters: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, group_by: { type: 'string', enum: ['category', 'month'] }, search: { type: 'string', description: 'only entries whose description contains this' } } } },
    run: async (ctx, a) => {
      const by = a.group_by === 'month' ? `to_char(t.occurred_on, 'YYYY-MM')` : 'c.name';
      return ctx.q.query(
        `SELECT ${by} AS key, t.kind, round(sum(t.amount * t.fx_rate)::numeric, 2)::float AS total, count(*)::int AS entries
         FROM transactions t LEFT JOIN categories c ON c.id = t.category_id JOIN accounts a ON a.id = t.account_id
         WHERE t.status = 'posted' AND t.kind <> 'transfer' AND a.kind <> 'memo' AND t.occurred_on BETWEEN $1 AND $2 AND ($3::text IS NULL OR t.description ILIKE '%' || $3 || '%')
         GROUP BY 1, 2 ORDER BY 1, 2`,
        [isDate(a.from) ? a.from : `${new Date().getFullYear()}-01-01`, isDate(a.to) ? a.to : new Date().toISOString().slice(0, 10), str(a.search) ?? null],
      );
    },
  },
  {
    perm: ['finance.view'],
    def: { name: 'cash_at_hand', description: 'Current balance of every account: cash held by each person, bank, mobile money. Negative cash means the church owes that person.', parameters: { type: 'object', properties: {} } },
    run: async (ctx) => (await accountBalances(ctx.q)).filter((x) => x.active).map((x) => ({ account: x.name, kind: x.kind, holder: x.holder_name, balance: Math.round(x.balance * 100) / 100 })),
  },
  {
    perm: ['finance.view', 'giving.view'],
    def: { name: 'giving', description: 'Giving (tithes, seeds, thanksgiving…) per person for a year, or for one person.', parameters: { type: 'object', properties: { year: { type: 'integer' }, name: { type: 'string' } } } },
    run: async (ctx, a) =>
      ctx.q.query(
        `SELECT coalesce(p.first_name || ' ' || p.last_name, t.party_name, 'Anonymous') AS name, c.name AS category, round(sum(t.amount * t.fx_rate)::numeric, 2)::float AS total, count(*)::int AS times
         FROM transactions t JOIN categories c ON c.id = t.category_id LEFT JOIN people p ON p.id = t.person_id
         WHERE t.status = 'posted' AND t.kind = 'income' AND c.is_giving AND extract(year FROM t.occurred_on) = $1
           AND ($2::text IS NULL OR lower(coalesce(p.first_name || ' ' || p.last_name, t.party_name, '')) LIKE '%' || lower($2) || '%')
         GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 80`,
        [Number(a.year) || new Date().getFullYear(), str(a.name) ?? null],
      ),
  },
  {
    perm: ['finance.record'],
    proposal: true,
    def: { name: 'propose_money_entries', description: 'Suggest money entries for the user to check and save. Use when they ask to record income, expenses or transfers.', parameters: { type: 'object', properties: { text: { type: 'string', description: 'The entries in plain words, e.g. "Sunday 14 Dec: offering 520, tithe Ama Mensah 200, water 40"' }, date: { type: 'string' } }, required: ['text'] } },
    run: async () => null,
  },
  {
    perm: ['people.edit'],
    proposal: true,
    def: { name: 'propose_note', description: 'Suggest a note or follow-up on a person for the user to confirm.', parameters: { type: 'object', properties: { person_id: { type: 'string' }, person_name: { type: 'string' }, kind: { type: 'string', enum: ['note', 'visit', 'call', 'follow_up', 'prayer', 'counselling', 'message'] }, summary: { type: 'string' }, due_on: { type: 'string' } }, required: ['person_id', 'summary'] } },
    run: async () => null,
  },
];

route('POST', '/api/ai/chat', async (ctx) => {
  need(ctx, 'ai.use');
  const st = await aiSettings(ctx.q);
  if (!st.enabled) fail(403, 'The assistant is turned off in Settings.');
  const b = await ctx.body(z.object({ messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(6000) })).min(1).max(30) }));
  const tools = TOOLS.filter((t) => t.perm.every((p) => can(ctx, p)) && (st.share_names || !t.perm.includes('people.view')));
  const [church] = await ctx.q.query<{ value: { name?: string } }>(`SELECT value FROM settings WHERE key = 'church'`);
  const system =
    `You are the helper inside ${church?.value?.name ?? 'the church'}'s membership and records system (Ghana, amounts in GH₵). ` +
    `Today is ${new Date().toISOString().slice(0, 10)}. You are talking to ${ctx.user!.display_name}. ` +
    `Use the tools to look things up; never guess numbers or names. If a tool isn't available, the user isn't allowed to see that information: say so kindly. ` +
    `To record something, use a propose_ tool; the user confirms it in the app. Keep answers short and clear, with simple lists where helpful.`;
  const messages: Msg[] = [{ role: 'system', content: system }, ...b.messages];
  const proposals: { tool: string; args: Record<string, unknown> }[] = [];
  const used: string[] = [];
  for (let round = 0; round < 6; round++) {
    const r = await ask(messages, { tools: tools.map((t) => ({ type: 'function', function: t.def })), max_tokens: 1500 });
    const m = r.message;
    if (!m.tool_calls?.length) return { message: m.content, proposals, used, provider: r.provider };
    messages.push({ role: 'assistant', content: m.content ?? '', tool_calls: m.tool_calls });
    for (const call of m.tool_calls.slice(0, 6)) {
      const t = tools.find((x) => x.def.name === call.function.name);
      let result: unknown;
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(call.function.arguments || '{}');
      } catch {
        args = {};
      }
      if (!t) result = { error: 'Not available to this user' };
      else if (t.proposal) {
        proposals.push({ tool: t.def.name, args });
        result = { ok: true, note: 'Shown to the user to confirm. Tell them to check and press Save.' };
      } else {
        try {
          result = await t.run(ctx, args);
          used.push(t.def.name);
        } catch (e) {
          result = { error: e instanceof Error ? e.message : 'failed' };
        }
      }
      const content = JSON.stringify(result);
      messages.push({ role: 'tool', tool_call_id: call.id, content: content.length > 20000 ? content.slice(0, 20000) + '…(cut)' : content });
    }
  }
  return { message: 'That needed too many look-ups. Try a narrower question.', proposals, used };
}, { maxBody: 200_000 });
