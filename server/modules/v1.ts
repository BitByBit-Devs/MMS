/**
 * The public API for other apps, version 1. Every call needs an API key (Settings → API keys).
 * Read the docs in the app (Settings → API) or fetch /api/v1/openapi.json.
 */
import { z } from 'zod';
import { STATUSES, tidyPhone } from '../../shared/model.js';
import { audit } from '../audit.js';
import { fail, route, type Ctx } from '../http.js';
import { Params } from '../scope.js';
import { needScope } from './apikeys.js';
import { findDuplicates, insertPerson } from './people.js';

const key = { auth: 'key' as const };
const text = (max = 200) => z.string().trim().max(max);
const opt = <T extends z.ZodType>(s: T) => s.nullish();

function personSelect(ctx: Ctx) {
  const contact = ctx.apiKey!.scopes.has('people:contact');
  return `p.id, p.member_no, p.title, p.first_name, p.last_name, p.preferred_name, p.gender, p.status, p.joined_on::text, p.first_visit_on::text, p.labels,
    ${contact ? 'p.phone, p.phone2, p.email, p.address, p.digital_address, p.birth_day, p.birth_month,' : ''}
    coalesce((SELECT json_agg(json_build_object('id', d.id, 'name', d.name, 'role', dm.role)) FROM department_members dm JOIN departments d ON d.id = dm.department_id WHERE dm.person_id = p.id), '[]') AS departments,
    (SELECT json_build_object('id', c.id, 'name', c.name) FROM cell_members cm JOIN cells c ON c.id = cm.cell_id WHERE cm.person_id = p.id) AS cell,
    p.external_ids, p.created_at, p.updated_at, p.archived_at IS NOT NULL AS archived`;
}

route('GET', '/api/v1/me', (ctx) => ({ name: ctx.apiKey!.name, scopes: [...ctx.apiKey!.scopes] }), key);

route('GET', '/api/v1/people', async (ctx) => {
  needScope(ctx, 'people:read');
  const p = new Params();
  const w: string[] = [];
  const qs = ctx.query;
  const since = qs.get('updated_since');
  if (since) {
    if (Number.isNaN(Date.parse(since))) fail(400, 'updated_since must be an ISO date-time');
    w.push(`p.updated_at > ${p.add(since)}::timestamptz`);
  } else if (qs.get('include_archived') !== 'true') w.push('p.archived_at IS NULL');
  const statuses = qs.getAll('status').flatMap((s) => s.split(',')).filter(Boolean);
  if (statuses.length) w.push(`p.status = ANY(${p.add(statuses)})`);
  const s = qs.get('q')?.trim();
  if (s) {
    const like = p.add(`%${s.toLowerCase()}%`);
    const phone = ctx.apiKey!.scopes.has('people:contact') && /\d{6,}/.test(s) ? ` OR p.phone = ${p.add(tidyPhone(s))} OR p.phone2 = $${p.values.length}` : '';
    w.push(`(lower(p.first_name || ' ' || p.last_name) LIKE ${like}${phone})`);
  }
  if (qs.get('department')) w.push(`EXISTS (SELECT 1 FROM department_members dm WHERE dm.person_id = p.id AND dm.department_id = ${p.add(qs.get('department'))})`);
  if (qs.get('label')) w.push(`${p.add(qs.get('label'))} = ANY(p.labels)`);
  if (qs.get('external_id') && qs.get('external_source')) w.push(`p.external_ids ->> ${p.add(qs.get('external_source'))} = ${p.add(qs.get('external_id'))}`);
  const limit = Math.min(500, Math.max(1, Number(qs.get('limit')) || 100));
  // cursor = "updated_at|id" of the last row, so paging is stable while data changes
  const cursor = qs.get('cursor');
  if (cursor) {
    const [ts, id] = Buffer.from(cursor, 'base64url').toString().split('|');
    if (!ts || !id) fail(400, 'Bad cursor');
    w.push(`(p.updated_at, p.id) > (${p.add(ts)}::timestamptz, ${p.add(id)}::uuid)`);
  }
  const rows = await ctx.q.query<{ id: string; updated_at: Date }>(
    `SELECT ${personSelect(ctx)} FROM people p ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY p.updated_at, p.id LIMIT ${limit + 1}`,
    p.values,
  );
  const more = rows.length > limit;
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    data: page,
    next_cursor: more && last ? Buffer.from(`${new Date(last.updated_at).toISOString()}|${last.id}`).toString('base64url') : null,
  };
}, key);

route('GET', '/api/v1/people/:id', async (ctx) => {
  needScope(ctx, 'people:read');
  if (!z.uuid().safeParse(ctx.params.id).success) fail(404, 'Person not found');
  const [row] = await ctx.q.query(`SELECT ${personSelect(ctx)} FROM people p WHERE p.id = $1`, [ctx.params.id]);
  if (!row) fail(404, 'Person not found');
  return { data: row };
}, key);

const V1Person = z.object({
  first_name: text(80).min(1),
  last_name: text(120).default(''),
  gender: opt(z.enum(['male', 'female'])),
  phone: opt(text(40)),
  phone2: opt(text(40)),
  email: opt(z.email()),
  address: opt(text(300)),
  digital_address: opt(text(20)),
  status: z.enum(['contact', 'visitor', 'potential']).default('contact'),
  first_visit_on: opt(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
  notes: opt(text(2000)),
  labels: z.array(text(40)).max(10).default([]),
  /** your app's own id for this person, e.g. { "gather": "house-12/family-3" } */
  external_id: opt(text(120)),
  external_source: opt(z.string().regex(/^[a-z0-9_-]{2,30}$/)),
});

/** Adds a contact or visitor. If they're already here (same phone or your external id), you get the existing record. */
route('POST', '/api/v1/people', async (ctx) => {
  needScope(ctx, 'people:write');
  const b = await ctx.body(V1Person);
  const source = b.external_source ?? ctx.apiKey!.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 30);
  if (b.external_id) {
    const [hit] = await ctx.q.query<{ id: string }>(`SELECT id FROM people WHERE external_ids ->> $1 = $2 LIMIT 1`, [source, b.external_id]);
    if (hit) return { data: { id: hit.id }, created: false, matched_by: 'external_id' };
  }
  if (b.phone || b.phone2) {
    const dups = (await findDuplicates(ctx.q, { phone: b.phone, phone2: b.phone2 })).filter((d) => d.phone && [tidyPhone(b.phone), tidyPhone(b.phone2)].includes(d.phone));
    if (dups[0]) {
      if (b.external_id) await ctx.q.query(`UPDATE people SET external_ids = external_ids || jsonb_build_object($2::text, $3::text) WHERE id = $1`, [dups[0].id, source, b.external_id]);
      return { data: { id: dups[0].id }, created: false, matched_by: 'phone' };
    }
  }
  const { external_id, external_source, ...person } = b;
  void external_source;
  const id = await insertPerson(ctx.q, ctx, { ...person, source: `api:${source}`, external_ids: external_id ? { [source]: external_id } : {} } as never);
  await audit(ctx.q, ctx, 'create', 'people', id, `Added ${b.first_name} ${b.last_name} (${b.status}) from ${ctx.apiKey!.name}`.trim());
  return { data: { id }, created: true };
}, key);

/** Updates contact details or moves someone along (contact → visitor → potential). Members can't be changed from outside. */
route('PATCH', '/api/v1/people/:id', async (ctx) => {
  needScope(ctx, 'people:write');
  const b = await ctx.body(V1Person.partial().omit({ first_name: true, last_name: true, external_id: true, external_source: true, labels: true }).extend({ add_labels: z.array(text(40)).max(10).optional() }));
  const [p] = await ctx.q.query<{ status: string; first_name: string; last_name: string }>(`SELECT status, first_name, last_name FROM people WHERE id = $1 AND archived_at IS NULL`, [ctx.params.id]);
  if (!p) fail(404, 'Person not found');
  const order = STATUSES.map((s) => s.value) as string[];
  if (b.status && order.indexOf(b.status) < order.indexOf(p.status)) delete b.status; // never move someone backwards
  if (!['contact', 'visitor', 'potential'].includes(p.status)) {
    // for members, other apps may only fill in missing contact details
    for (const k of ['status', 'notes', 'first_visit_on', 'gender'] as const) delete b[k];
  }
  const q = new Params();
  const sets: string[] = [];
  for (const [k, v] of Object.entries(b)) {
    if (v === undefined || k === 'add_labels') continue;
    const val = ['phone', 'phone2'].includes(k) ? tidyPhone(v) ?? v : v;
    if (['contact', 'visitor', 'potential'].includes(p.status) || k === 'status') sets.push(`${k} = ${q.add(val)}`);
    else sets.push(`${k} = coalesce(${k}, ${q.add(val)})`);
  }
  if (b.add_labels?.length) sets.push(`labels = (SELECT array_agg(DISTINCT x) FROM unnest(labels || ${q.add(b.add_labels)}::text[]) x)`);
  if (!sets.length) return { ok: true };
  await ctx.q.query(`UPDATE people SET ${sets.join(', ')}, updated_at = now() WHERE id = ${q.add(ctx.params.id)}`, q.values);
  await audit(ctx.q, ctx, 'update', 'people', ctx.params.id, `${ctx.apiKey!.name} updated ${p.first_name} ${p.last_name}`, { fields: Object.keys(b) });
  return { ok: true };
}, key);

/** Adds a note, visit report or follow-up to a person. Send external_id to make retries safe. */
route('POST', '/api/v1/people/:id/interactions', async (ctx) => {
  needScope(ctx, 'interactions:write');
  const b = await ctx.body(
    z.object({
      kind: z.enum(['note', 'visit', 'call', 'follow_up', 'prayer', 'message']).default('note'),
      summary: text(300).min(1),
      details: opt(text(5000)),
      occurred_at: opt(z.iso.datetime({ offset: true })),
      due_on: opt(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
      external_id: opt(text(120)),
    }),
  );
  const [p] = await ctx.q.query(`SELECT 1 FROM people WHERE id = $1`, [ctx.params.id]);
  if (!p) fail(404, 'Person not found');
  const source = `api:${ctx.apiKey!.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 30)}`;
  const rows = await ctx.q.query<{ id: string }>(
    `INSERT INTO interactions (person_id, kind, summary, details, occurred_at, due_on, source, external_id) VALUES ($1, $2, $3, $4, coalesce($5::timestamptz, now()), $6, $7, $8)
     ON CONFLICT (source, external_id) WHERE external_id IS NOT NULL DO UPDATE SET summary = EXCLUDED.summary, details = EXCLUDED.details RETURNING id`,
    [ctx.params.id, b.kind, b.summary, b.details ?? null, b.occurred_at ?? null, b.due_on ?? null, source, b.external_id ?? null],
  );
  await ctx.q.query(`UPDATE people SET updated_at = now() WHERE id = $1`, [ctx.params.id]);
  return { data: { id: rows[0].id } };
}, key);

route('GET', '/api/v1/departments', async (ctx) => {
  needScope(ctx, 'groups:read');
  return {
    data: await ctx.q.query(
      `SELECT d.id, d.name, d.kind, d.description, d.parent_id,
         coalesce((SELECT json_agg(json_build_object('person_id', dm.person_id, 'role', dm.role)) FROM department_members dm WHERE dm.department_id = d.id), '[]') AS members
       FROM departments d WHERE d.active ORDER BY d.name`,
    ),
  };
}, key);

route('GET', '/api/v1/cells', async (ctx) => {
  needScope(ctx, 'groups:read');
  return {
    data: await ctx.q.query(
      `SELECT c.id, c.name, c.leader_id, c.assistant_id, c.meeting_day, c.meeting_time, c.location,
         coalesce((SELECT json_agg(cm.person_id) FROM cell_members cm WHERE cm.cell_id = c.id), '[]') AS members
       FROM cells c WHERE c.active ORDER BY c.name`,
    ),
  };
}, key);

route('GET', '/api/v1/events', async (ctx) => {
  needScope(ctx, 'events:read');
  const from = ctx.query.get('from') ?? new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  const to = ctx.query.get('to') ?? new Date(Date.now() + 180 * 864e5).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) fail(400, 'from and to must be dates like 2026-12-01');
  return {
    data: await ctx.q.query(
      `SELECT e.id, e.kind, e.title, e.starts_at, e.ends_at, e.location, e.message_title, e.public, e.slug,
         a.men, a.women, a.children, a.first_timers
       FROM events e LEFT JOIN attendance_counts a ON a.event_id = e.id WHERE e.starts_at >= $1::date AND e.starts_at < $2::date + 1 ORDER BY e.starts_at`,
      [from, to],
    ),
  };
}, key);

// ------------------------------------------------------------------ OpenAPI
const personSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    member_no: { type: 'string', nullable: true, example: 'FFIM-0042' },
    title: { type: 'string', nullable: true },
    first_name: { type: 'string' },
    last_name: { type: 'string' },
    preferred_name: { type: 'string', nullable: true },
    gender: { type: 'string', enum: ['male', 'female'], nullable: true },
    status: { type: 'string', enum: STATUSES.map((s) => s.value) },
    joined_on: { type: 'string', format: 'date', nullable: true },
    first_visit_on: { type: 'string', format: 'date', nullable: true },
    labels: { type: 'array', items: { type: 'string' } },
    phone: { type: 'string', nullable: true, description: 'Only with the people:contact scope' },
    phone2: { type: 'string', nullable: true, description: 'Only with the people:contact scope' },
    email: { type: 'string', nullable: true, description: 'Only with the people:contact scope' },
    address: { type: 'string', nullable: true, description: 'Only with the people:contact scope' },
    digital_address: { type: 'string', nullable: true, description: 'Ghana Post GPS code. Only with the people:contact scope' },
    birth_day: { type: 'integer', nullable: true, description: 'Only with the people:contact scope' },
    birth_month: { type: 'integer', nullable: true, description: 'Only with the people:contact scope' },
    departments: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, role: { type: 'string', enum: ['leader', 'assistant', 'member'] } } } },
    cell: { type: 'object', nullable: true, properties: { id: { type: 'string' }, name: { type: 'string' } } },
    external_ids: { type: 'object', additionalProperties: { type: 'string' }, description: 'Ids other apps gave this person, e.g. {"gather": "h12-f3"}' },
    created_at: { type: 'string', format: 'date-time' },
    updated_at: { type: 'string', format: 'date-time' },
    archived: { type: 'boolean' },
  },
};
const err = { description: 'Error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } };
const errors = { 400: err, 401: err, 403: err, 404: err, 429: { ...err, description: 'Too many requests (see Retry-After)' } };
const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } };

export function openapi(baseUrl: string) {
  return {
    openapi: '3.0.3',
    info: {
      title: 'FFIM MMS API',
      version: '1.0.0',
      description:
        'Connect other apps (like Gather) to the church’s member records. Create a key in MMS under Settings → API keys and send it as `Authorization: Bearer mms_live_…`. ' +
        'Each key only has the scopes ticked when it was made. Contact details are only returned with the `people:contact` scope. Every change made through the API is recorded in the activity log with the key’s name.',
    },
    servers: [{ url: `${baseUrl}/api/v1` }],
    security: [{ bearer: [] }],
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer', description: 'An MMS API key (mms_live_…)' } },
      schemas: {
        Error: { type: 'object', properties: { error: { type: 'string' } } },
        Person: personSchema,
        NewPerson: {
          type: 'object',
          required: ['first_name'],
          properties: {
            first_name: { type: 'string' }, last_name: { type: 'string' }, gender: { type: 'string', enum: ['male', 'female'] },
            phone: { type: 'string', example: '0244123456' }, phone2: { type: 'string' }, email: { type: 'string' }, address: { type: 'string' },
            digital_address: { type: 'string', example: 'GA-123-4567' }, status: { type: 'string', enum: ['contact', 'visitor', 'potential'], default: 'contact' },
            first_visit_on: { type: 'string', format: 'date' }, notes: { type: 'string' }, labels: { type: 'array', items: { type: 'string' } },
            external_id: { type: 'string', description: 'Your app’s id for this person. Sending it again returns the same record instead of a duplicate.' },
            external_source: { type: 'string', description: 'Short name of your app (defaults to the key’s name)', example: 'gather' },
          },
        },
      },
    },
    paths: {
      '/me': { get: { summary: 'Check your key', responses: { 200: { description: 'The key’s name and scopes' }, 401: err } } },
      '/people': {
        get: {
          summary: 'List people',
          description: 'Ordered by last change. Use `updated_since` to sync only what changed, and `next_cursor` to page. Scope: people:read.',
          parameters: [
            { name: 'updated_since', in: 'query', schema: { type: 'string', format: 'date-time' }, description: 'Only people changed after this time (includes archived ones, so you can remove them)' },
            { name: 'status', in: 'query', schema: { type: 'string' }, description: 'Comma-separated, e.g. member,new' },
            { name: 'q', in: 'query', schema: { type: 'string' }, description: 'Name, or phone number with people:contact' },
            { name: 'department', in: 'query', schema: { type: 'string', format: 'uuid' } },
            { name: 'label', in: 'query', schema: { type: 'string' }, example: 'Evangelism team' },
            { name: 'external_source', in: 'query', schema: { type: 'string' } },
            { name: 'external_id', in: 'query', schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 100, maximum: 500 } },
            { name: 'cursor', in: 'query', schema: { type: 'string' } },
          ],
          responses: { 200: { description: 'A page of people', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'array', items: { $ref: '#/components/schemas/Person' } }, next_cursor: { type: 'string', nullable: true } } } } } }, ...errors },
        },
        post: {
          summary: 'Add a contact or visitor',
          description: 'If someone with the same phone number or external id already exists, their id is returned with `created: false`. Scope: people:write.',
          requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/NewPerson' } } } },
          responses: { 200: { description: '`{ data: { id }, created }`' }, ...errors },
        },
      },
      '/people/{id}': {
        get: { summary: 'Get one person', parameters: [idParam], responses: { 200: { description: '`{ data: Person }`' }, ...errors } },
        patch: {
          summary: 'Update contact details or status',
          description: 'For contacts and visitors any field can change and status can move forward (contact → visitor → potential). For members, only empty contact fields are filled in. `add_labels` adds labels. Scope: people:write.',
          parameters: [idParam],
          requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { phone: { type: 'string' }, phone2: { type: 'string' }, email: { type: 'string' }, address: { type: 'string' }, digital_address: { type: 'string' }, status: { type: 'string', enum: ['contact', 'visitor', 'potential'] }, notes: { type: 'string' }, add_labels: { type: 'array', items: { type: 'string' } } } } } } },
          responses: { 200: { description: 'Saved' }, ...errors },
        },
      },
      '/people/{id}/interactions': {
        post: {
          summary: 'Add a note, visit report or follow-up',
          description: 'Send `external_id` so a retry updates the same note instead of adding another. Scope: interactions:write.',
          parameters: [idParam],
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['summary'], properties: { kind: { type: 'string', enum: ['note', 'visit', 'call', 'follow_up', 'prayer', 'message'] }, summary: { type: 'string' }, details: { type: 'string' }, occurred_at: { type: 'string', format: 'date-time' }, due_on: { type: 'string', format: 'date', description: 'Makes it a follow-up due on this day' }, external_id: { type: 'string' } } } } } },
          responses: { 200: { description: '`{ data: { id } }`' }, ...errors },
        },
      },
      '/departments': { get: { summary: 'Departments and their members', description: 'Scope: groups:read.', responses: { 200: { description: '`{ data: [...] }`' }, ...errors } } },
      '/cells': { get: { summary: 'Cells and their members', description: 'Scope: groups:read.', responses: { 200: { description: '`{ data: [...] }`' }, ...errors } } },
      '/events': {
        get: {
          summary: 'Services and events',
          description: 'Scope: events:read.',
          parameters: [{ name: 'from', in: 'query', schema: { type: 'string', format: 'date' } }, { name: 'to', in: 'query', schema: { type: 'string', format: 'date' } }],
          responses: { 200: { description: '`{ data: [...] }`' }, ...errors },
        },
      },
    },
  };
}

route('GET', '/api/v1/openapi.json', (ctx) => {
  const res = new Response(JSON.stringify(openapi(process.env.APP_URL?.replace(/\/$/, '') || ctx.url.origin), null, 2), {
    headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=300' },
  });
  return res;
}, { auth: 'public' });
