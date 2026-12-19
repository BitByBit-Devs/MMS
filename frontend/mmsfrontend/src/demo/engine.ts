/**
 * Demo mode engine: runs the real MMS server inside this browser tab, on an in-browser
 * Postgres (PGlite, saved in IndexedDB), filled with made-up data. Nothing leaves the browser.
 */
import { Buffer } from 'buffer';
import { cryptoShim } from './crypto-shim';
import { DEMO_ACCOUNTS, DEMO_CELLS, DEMO_PASSWORD, demoPlan } from './data';

export const DEMO_DB = 'ffim-mms-demo';
type Handle = (r: Request) => Promise<Response>;

/** Mimics a request object closely enough for the server, including headers a browser won't let us set. */
class DemoRequest {
  headers: Headers;
  constructor(
    public url: string,
    public method: string,
    headers: Headers,
    private bodyText: string,
  ) {
    this.headers = headers;
  }
  async text() {
    return this.bodyText;
  }
  async json() {
    return JSON.parse(this.bodyText || 'null');
  }
}

export async function startEngine(onStep: (s: string) => void) {
  // What the server code expects from Node
  const g = globalThis as Record<string, unknown>;
  g.Buffer ??= Buffer;
  g.process = { env: { NODE_ENV: 'production', MMS_SECRET: 'demo-mode-secret-not-for-real-use', MMS_SCRYPT_N: '1024' } };
  g.__MMS_CRYPTO__ = cryptoShim;

  onStep('Starting the demo database');
  const [{ PGlite, types }, { pg_trgm }] = await Promise.all([import('@electric-sql/pglite'), import('@electric-sql/pglite/contrib/pg_trgm')]);
  const pg = await PGlite.create(`idb://${DEMO_DB}`, {
    extensions: { pg_trgm },
    // match node-postgres: big integers and decimals come back as text
    parsers: { [types.INT8]: (v: string) => v, [types.NUMERIC]: (v: string) => v },
  });
  const run = async (sql: string, params?: unknown[]) => {
    if (params?.length) return pg.query(sql, params as never[]);
    if (!/;\s*\S/.test(sql.trim().replace(/;\s*$/, ''))) return pg.query(sql);
    const all = await pg.exec(sql);
    return all[all.length - 1] ?? { rows: [] };
  };
  const pool = { query: run, connect: async () => ({ query: run, release: () => {} }) };

  const [{ handle }, dbm, sec] = await Promise.all([import('../../server/app'), import('../../server/db'), import('../../server/security')]);
  dbm.useDatabase(pool);

  // Cookies: the server hands them over directly (see server/app.ts)
  const jar = new Map<string, string>();
  g.__MMS_SET_COOKIE__ = (list: string[]) => {
    for (const c of list) {
      const [kv, ...attrs] = c.split(';');
      const i = kv.indexOf('=');
      const name = kv.slice(0, i).trim(), value = kv.slice(i + 1).trim();
      if (!value || attrs.some((a) => /max-age=0/i.test(a))) jar.delete(name);
      else jar.set(name, value);
    }
    try {
      sessionStorage.setItem('mms-demo-cookies', JSON.stringify([...jar]));
    } catch {
      /* private mode */
    }
  };
  try {
    for (const [k, v] of JSON.parse(sessionStorage.getItem('mms-demo-cookies') ?? '[]')) jar.set(k, v);
  } catch {
    /* ignore */
  }

  // One request at a time: PGlite has a single connection, so transactions must not overlap
  let queue: Promise<unknown> = Promise.resolve();
  const call: Handle = (r) => {
    const p = queue.then(() => (handle as Handle)(r));
    queue = p.catch(() => {});
    return p;
  };
  const toRequest = async (input: RequestInfo | URL, init?: RequestInit) => {
    const src = input instanceof Request ? input : new Request(input, init);
    const headers = new Headers();
    src.headers.forEach((v, k) => headers.set(k, v));
    if (init?.headers) new Headers(init.headers).forEach((v, k) => headers.set(k, v));
    headers.set('origin', location.origin);
    headers.set('x-forwarded-for', '127.0.0.1');
    headers.set('user-agent', navigator.userAgent);
    if (jar.size) headers.set('cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '));
    const body = src.method === 'GET' || src.method === 'HEAD' ? '' : await src.text();
    return new DemoRequest(src.url, src.method, headers, body) as unknown as Request;
  };

  const realFetch = window.fetch.bind(window);
  const api = async (path: string, body?: unknown, method?: string) => {
    const res = await call(await toRequest(new URL(path, location.origin).href, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { 'x-mms-request': '1', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${path}: ${data.error ?? res.status}`);
    return data;
  };

  // ---------- first run: fill the demo church
  await dbm.ready();
  const done = await pg.query<{ value: unknown }>(`SELECT value FROM settings WHERE key = 'demo_seeded'`).catch(() => ({ rows: [] }));
  if (!done.rows.length) {
    onStep('Creating the demo church');
    const plan = demoPlan();
    await api('/api/auth/setup', { display_name: DEMO_ACCOUNTS[0].name, username: DEMO_ACCOUNTS[0].username, password: DEMO_PASSWORD });
    await api('/api/settings/church', {
      name: 'Flourishing Field International Ministries', short_name: 'FFIM', currency: 'GHS', timezone: 'Africa/Accra', address: 'Demo Street, Kasoa', phone: '020 555 0000', email: null, website: null,
      service_times: [{ label: 'Sunday service', day: 0, time: '07:30' }, { label: 'Midweek service', day: 3, time: '18:30' }],
    }, 'PUT');
    onStep('Adding people');
    const people = [...plan.people];
    for (let i = 0; i < people.length; i += 200) await api('/api/import/people', { items: people.slice(i, i + 200) });
    await api('/api/import/interactions', { items: plan.interactions });
    onStep('Adding services and teams');
    for (let i = 0; i < plan.events.length; i += 40) await api('/api/import/events', { items: plan.events.slice(i, i + 40) });
    await api('/api/import/teams', { items: plan.teams });
    onStep('Adding the money records');
    await api('/api/import/accounts', { accounts: plan.accounts, loans: plan.loans });
    for (let i = 0; i < plan.transactions.length; i += 400) await api('/api/import/transactions', { items: plan.transactions.slice(i, i + 400) });
    await api('/api/import/gifts-assets', { gifts: plan.gifts, assets: plan.assets });

    onStep('Setting up accounts, cells and the rota');
    const roles = (await api('/api/admin/roles')).roles as { id: string; name: string }[];
    const lookup = async (name: string) => ((await api(`/api/people/lookup?q=${encodeURIComponent(name)}`)).people as { id: string; first_name: string; last_name: string }[]).find((p) => `${p.first_name} ${p.last_name}` === name.replace(/^Rev\. /, ''));
    const hash = await sec.hashPassword(DEMO_PASSWORD);
    for (const a of DEMO_ACCOUNTS) {
      const person = await lookup(a.name);
      if (a.username === 'pastor') {
        await pg.query(`UPDATE users SET person_id = $1 WHERE username = 'pastor'`, [person?.id ?? null]);
        continue;
      }
      const role = roles.find((r) => r.name === a.role);
      await api('/api/admin/users', { username: a.username, display_name: a.name, person_id: person?.id ?? null, role_ids: role ? [role.id] : [] });
      await pg.query(`UPDATE users SET password_hash = $1, must_change_password = false WHERE username = $2`, [hash, a.username]);
    }
    const all = (await api('/api/people?status=member&limit=200')).people as { id: string }[];
    for (const [i, c] of DEMO_CELLS.entries()) {
      const leader = all[i * 7 + 3], assistant = all[i * 7 + 5];
      const cell = await api('/api/cells', { name: c.name, meeting_day: c.day, meeting_time: c.time, location: `${c.area}, host family's house`, leader_id: leader.id, assistant_id: assistant.id, active: true });
      const ids = all.slice(10 + i * 9, 19 + i * 9).map((p) => p.id);
      await api(`/api/cells/${cell.id}/members`, { add: ids });
      for (let w = 1; w <= 4; w++) {
        const d = new Date(Date.now() - w * 7 * 864e5).toISOString().slice(0, 10);
        await api(`/api/cells/${cell.id}/meetings`, { met_on: d, topic: ['Prayer and the Word', 'Faith at work', 'Serving one another', 'Testimonies'][w - 1], visitors: w % 2, offering: 40 + w * 5, present: ids.filter((_, j) => (j + w) % 4 !== 0).concat([leader.id]) });
      }
    }
    const today = new Date().toISOString().slice(0, 10);
    const in4w = new Date(Date.now() + 27 * 864e5).toISOString().slice(0, 10);
    await api('/api/rota/generate', { from: today, to: in4w, kind: 'sunday_service', time: '07:30', overwrite: false });
    const youth = new Date(Date.now() + 24 * 864e5).toISOString().slice(0, 10);
    await api('/api/events', {
      kind: 'event', title: 'Couples Dinner and Fellowship', starts_at: `${youth}T17:00:00Z`, ends_at: `${youth}T20:00:00Z`, location: 'Church auditorium', description: 'An evening of food, music and encouragement for married and engaged couples.',
      public: true, registration_open: true, capacity: 60, registration_fields: [{ key: 'partner', label: 'Partner’s name', type: 'text', required: false }, { key: 'diet', label: 'Any food we should avoid?', type: 'text' }],
    });
    for (const a of [
      { title: 'Building project update', body: 'The new hall roof goes up next month. Thank you for every seed and every bag of cement.', pinned: true },
      { title: 'Choir rehearsals', body: 'Saturdays at 4pm in the auditorium. New voices welcome.', pinned: false },
      { title: 'Prayer and fasting week', body: 'Join us every evening at 6:30pm from Monday to Friday.', pinned: false },
    ])
      await api('/api/announcements', { ...a, public: true });
    await api('/api/settings/public_page', {
      enabled: true, welcome: 'Welcome to Flourishing Field International Ministries. Whoever you are, there is a seat for you here.', show_announcements: true, show_events: true, visitor_form: true,
      giving: [{ label: 'MTN Mobile Money', name: 'FFIM Church', number: '020 555 0000', details: 'Reference: your name and "Tithe" or "Offering"' }],
    }, 'PUT');
    // follow-ups due this week
    const visitors = (await api('/api/people?status=visitor&limit=6')).people as { id: string }[];
    for (const [i, v] of visitors.entries()) await api(`/api/people/${v.id}/interactions`, { kind: 'follow_up', summary: i % 2 ? 'Call to welcome them' : 'Visit at home this week', due_on: new Date(Date.now() + (i - 2) * 864e5).toISOString().slice(0, 10) });
    await pg.query(`INSERT INTO settings (key, value) VALUES ('demo_seeded', 'true') ON CONFLICT DO NOTHING`);
    await api('/api/auth/logout', {});
    jar.clear();
    sessionStorage.removeItem('mms-demo-cookies');
  }

  // ---------- from now on, the app's /api calls are answered here
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const href = input instanceof Request ? input.url : input instanceof URL ? input.href : new URL(String(input), location.href).href;
    const url = new URL(href);
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return realFetch(input, init);
    const res = await call(await toRequest(input, init));
    // the app also downloads CSV exports through links; those can't be intercepted, so they're turned off in demo
    return res;
  };
  // CSV downloads are plain links; fetch them here and save the file
  document.addEventListener('click', async (e) => {
    const a = (e.target as HTMLElement).closest?.('a[href^="/api/"]') as HTMLAnchorElement | null;
    if (!a) return;
    e.preventDefault();
    const res = await window.fetch(a.getAttribute('href')!);
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'download';
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await res.blob());
    link.download = a.target === '_blank' ? '' : name;
    if (a.target === '_blank') link.target = '_blank';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  });
  return { close: () => pg.close() };
}
