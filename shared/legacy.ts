/**
 * Reads the church's old Excel workbooks (the members list and the records book) and turns them
 * into a clean import plan. Runs in the browser, so the files never leave the computer until the
 * cleaned records are sent to the database. Nothing here is specific to particular people: names,
 * cash holders and amounts all come from the sheets themselves.
 */
import { giverFromText, guessCategory, looksLikeName } from './categorize.js';
import { splitPhones, tidyPhone } from './model.js';

export type Cell = string | number | Date | null;
export type Grid = Cell[][];
export interface Book {
  name: string;
  sheets: Record<string, Grid>;
}

// ------------------------------------------------------------------ plan types
export interface PlanPerson {
  key: string;
  first_name: string;
  last_name: string;
  phone?: string | null;
  phone2?: string | null;
  email?: string | null;
  address?: string | null;
  birth_day?: number | null;
  birth_month?: number | null;
  birth_year?: number | null;
  status: 'contact' | 'visitor' | 'potential' | 'new' | 'member';
  first_visit_on?: string | null;
  how_joined?: string | null;
  occupation?: string | null;
  notes?: string | null;
  labels?: string[];
  /** made up from names found in the records (givers, ministers); matched to an existing person first */
  derived?: boolean;
  /** other ways the name is written in the sheets */
  aliases?: string[];
  source: string;
}
export interface PlanInteraction {
  key: string;
  person_key: string;
  kind: 'visit' | 'note' | 'follow_up';
  summary: string;
  details?: string | null;
  occurred_on: string;
}
export interface PlanRole {
  role: string;
  duty?: { group: string; name: string };
  names: string[];
}
export interface PlanAttendee {
  name: string;
  phone?: string | null;
  email?: string | null;
  person_key?: string | null;
  registered: boolean;
  present: boolean;
  answers?: Record<string, string | number>;
}
export interface PlanEvent {
  key: string;
  kind: 'sunday_service' | 'midweek_service' | 'special_service' | 'event';
  title: string;
  date: string;
  start?: string | null;
  end?: string | null;
  message_title?: string | null;
  preacher?: string | null;
  special_activities?: string | null;
  special_visitor?: string | null;
  notes?: string | null;
  roles: PlanRole[];
  /** replace only duty-linked roles (rota) and leave the service record alone */
  rotaOnly?: boolean;
  attendance?: { men: number; women: number; children: number; first_timers: number; breakdown: Record<string, number>; notes?: string | null };
  attendees?: PlanAttendee[];
  dateUnknown?: boolean;
}
export interface PlanTeam {
  department: string;
  members: { name: string; role: 'leader' | 'member'; title?: string | null }[];
}
export interface PlanAccount {
  key: string;
  name: string;
  kind: 'cash' | 'bank' | 'investment' | 'memo';
  holder?: string | null;
  details?: string | null;
  active: boolean;
}
export interface PlanTxn {
  key: string;
  date: string;
  kind: 'income' | 'expense' | 'transfer';
  amount: number;
  currency?: string;
  category?: string | null;
  account: string;
  to_account?: string | null;
  /** the giver (income) or the person paid (expense), to match to a person */
  person?: string | null;
  description: string;
  notes?: string | null;
  review?: string | null;
  loan?: string | null;
}
export interface PlanLoan {
  key: string;
  lender: string;
  principal: number;
  taken_on: string;
  purpose?: string | null;
}
export interface PlanGift {
  key: string;
  date: string;
  giver: string;
  item: string;
  quantity?: number | null;
  value?: number | null;
  notes?: string | null;
}
export interface PlanAsset {
  key: string;
  name: string;
  model?: string | null;
  serial_no?: string | null;
  acquired_on?: string | null;
}
export interface Plan {
  people: PlanPerson[];
  interactions: PlanInteraction[];
  occupations: { name: string; occupation: string }[];
  events: PlanEvent[];
  teams: PlanTeam[];
  accounts: PlanAccount[];
  loans: PlanLoan[];
  transactions: PlanTxn[];
  gifts: PlanGift[];
  assets: PlanAsset[];
  /** balances the holders' cash should have at the end, from the cash-at-hand sheet */
  holderBalances: { account: string; balance: number; on: string }[];
  notes: string[];
  found: string[];
}

// ------------------------------------------------------------------ cell helpers
/** Turns an ExcelJS cell value into a plain value. */
export function normalizeCell(v: unknown): Cell {
  if (v == null) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'number' || typeof v === 'string') return v;
  if (typeof v === 'boolean') return v ? 'Y' : 'N';
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if ('result' in o) return normalizeCell(o.result);
    if ('formula' in o || 'sharedFormula' in o) return null;
    if (Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((r) => r.text).join('');
    if ('text' in o) return normalizeCell(o.text);
    if ('error' in o) return null;
  }
  return String(v);
}

const NA = /^(n\/?a|-+|nil|none|null|\.|`)$/i;
export const txt = (c: Cell | undefined): string => {
  if (c == null) return '';
  if (c instanceof Date) return c.toISOString().slice(0, 10);
  const s = String(c).replace(/\s+/g, ' ').trim();
  return NA.test(s) ? '' : s;
};
export const num = (c: Cell | undefined): number | null => {
  if (c == null || c instanceof Date) return null;
  if (typeof c === 'number') return Number.isFinite(c) ? c : null;
  const s = c.replace(/[,\s]|gh[¢₵s]?|ghc/gi, '');
  if (!s || NA.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (y: number, m: number, d: number) => {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
};

/** A date from any of the ways the sheets write them. Day comes before month (Ghana). */
export function toDate(c: Cell | undefined): string | null {
  if (c == null) return null;
  if (c instanceof Date) return Number.isNaN(c.getTime()) ? null : ymd(c.getUTCFullYear(), c.getUTCMonth() + 1, c.getUTCDate());
  if (typeof c === 'number') {
    if (c > 19000101 && c < 21001231 && Number.isInteger(c)) return ymd(Math.floor(c / 10000), Math.floor(c / 100) % 100, c % 100);
    if (c > 20000 && c < 80000) {
      const d = new Date(Date.UTC(1899, 11, 30) + Math.round(c) * 864e5);
      return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    }
    return null;
  }
  const s = c.trim().toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ');
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})$/);
  if (m) return ymd(+m[3], +m[2], +m[1]);
  m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?[-\s]([a-z]{3})[a-z]*\.?[-\s](\d{2,4})$/);
  if (m && MONTHS.includes(m[2])) return ymd(+m[3], MONTHS.indexOf(m[2]) + 1, +m[1]);
  m = s.match(/^([a-z]{3})[a-z]*\s(\d{1,2})(?:st|nd|rd|th)?\s(\d{4})$/);
  if (m && MONTHS.includes(m[1])) return ymd(+m[3], MONTHS.indexOf(m[1]) + 1, +m[2]);
  return null;
}

/**
 * Dates in a list that runs in order: a date years ahead of its neighbours is a typo
 * (12/02/2033 between rows from 2023), so it takes the year of the row before.
 */
function makeSheetDates(notes: string[], sheetName: string) {
  let prev: string | null = null;
  const limit = new Date(Date.now() + 120 * 864e5).toISOString().slice(0, 10);
  return (c: Cell | undefined): string | null => {
    let d = toDate(c);
    if (d && prev && d > limit) {
      const fixed = `${prev.slice(0, 4)}${d.slice(4)}`;
      const fixedNext = `${Number(prev.slice(0, 4)) + 1}${d.slice(4)}`;
      const use = fixed >= prev ? fixed : fixedNext;
      notes.push(`${sheetName}: ${d} looks like a typo (the rows around it are from ${prev.slice(0, 4)}), so it was read as ${use}.`);
      d = use;
    }
    if (d) prev = d;
    return d;
  };
}

/** "7:30am" → "07:30" */
function toTime(c: Cell | undefined): string | null {
  if (c instanceof Date) return `${pad(c.getUTCHours())}:${pad(c.getUTCMinutes())}`;
  if (typeof c === 'number' && c > 0 && c < 1) {
    const mins = Math.round(c * 1440);
    return `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
  }
  const m = txt(c).toLowerCase().match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?/);
  if (!m) return null;
  let h = +m[1];
  if (m[3] === 'pm' && h < 12) h += 12;
  if (m[3] === 'am' && h === 12) h = 0;
  return h < 24 ? `${pad(h)}:${m[2] ?? '00'}` : null;
}

/** Finds the header row: the first row that mentions every word given. */
function findHeader(g: Grid, words: string[], from = 0): number {
  for (let i = from; i < Math.min(g.length, from + 40); i++) {
    const row = (g[i] ?? []).map((c) => txt(c).toLowerCase());
    if (words.every((w) => row.some((c) => c.includes(w)))) return i;
  }
  return -1;
}
function col(header: Cell[], ...names: string[]): number {
  const row = header.map((c) => txt(c).toLowerCase());
  for (const n of names) {
    const i = row.findIndex((c) => c === n);
    if (i >= 0) return i;
  }
  for (const n of names) {
    const i = row.findIndex((c) => c.includes(n));
    if (i >= 0) return i;
  }
  return -1;
}
function sheet(book: Book, ...names: string[]): Grid | null {
  const keys = Object.keys(book.sheets);
  for (const n of names) {
    const k = keys.find((x) => x.trim().toLowerCase() === n.toLowerCase()) ?? keys.find((x) => x.trim().toLowerCase().startsWith(n.toLowerCase()));
    if (k) return book.sheets[k];
  }
  return null;
}

// ------------------------------------------------------------------ names
const TITLE = /^(ps|pastor|rev(erend)?|apostle|prophet|bishop|elder|deacon(ess)?|min|minister|dr|mr|mrs|ms|miss|madam|maame|bro|sis|brother|sister)\.?\s+/i;
const COUPLE = /\bmr\.?\s*(&|and)\s*mrs\b/i;
export function cleanName(s: string): string {
  let n = s.replace(/[|`"“”]/g, '').replace(/^'+|'+$/g, '').replace(/\s+/g, ' ').trim();
  if (COUPLE.test(n)) return n.replace(/[.\s]+$/, '');
  while (TITLE.test(n)) n = n.replace(TITLE, '');
  return n.replace(/\s*\((?:australia|usa|uk|abroad)\)\s*$/i, '').replace(/[.\s]+$/, '').trim();
}
/** "Walter, Pius" / "Jude/Yoofi" / "Cynthia & Evans" → each name. Couples stay together. */
export function splitNames(s: string): string[] {
  const t = txt(s);
  if (!t) return [];
  if (/\bmr\.? (and|&) mrs\b/i.test(t)) return [t];
  return t.split(/\s*(?:,|\/|&|\band\b|\+)\s*/i).map((x) => cleanName(x)).filter((x) => x && !NA.test(x));
}

// ------------------------------------------------------------------ is it the same person?
function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return d[b.length];
}
export const nameTokens = (s: string) => cleanName(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z\s-]/g, ' ').split(/[\s-]+/).filter((w) => w.length > 1);
const close = (a: string, b: string) =>
  a === b ||
  (Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a))) ||
  (Math.min(a.length, b.length) >= 4 && editDistance(a, b) <= (Math.min(a.length, b.length) > 6 ? 2 : 1));
/**
 * Loose match for names written differently in different sheets:
 * "Kofi Mensah" / "Kofi-Boakye Mensah", "Ama Serwaa" / "Serwaa Ama Owusu", "Lillian Osei" / "Lilian Osei".
 */
export function sameName(a: string, b: string): boolean {
  const A = nameTokens(a), B = nameTokens(b);
  if (A.length < 2 || B.length < 2) return false;
  const [small, big] = A.length <= B.length ? [A, B] : [B, A];
  const used = new Set<number>();
  for (const w of small) {
    const i = big.findIndex((x, j) => !used.has(j) && close(w, x));
    if (i < 0) return false;
    used.add(i);
  }
  return true;
}
function splitName(full: string): { first_name: string; last_name: string } {
  const parts = cleanName(full).split(' ').filter(Boolean);
  if (parts.length <= 1) return { first_name: parts[0] ?? '', last_name: '' };
  return { first_name: parts[0], last_name: parts.slice(1).join(' ') };
}
const key = (...parts: (string | number | null | undefined)[]) => parts.map((p) => String(p ?? '').toLowerCase().replace(/\s+/g, ' ').trim()).join('|');
const round2 = (n: number) => Math.round(n * 100) / 100;

// ------------------------------------------------------------------ members workbook
function statusFrom(s: string): PlanPerson['status'] {
  const t = s.toLowerCase();
  if (t.includes('potential')) return 'potential';
  if (t.includes('visitor')) return 'visitor';
  if (t.includes('new')) return 'new';
  if (t.includes('contact')) return 'contact';
  return 'member';
}

function readMembers(book: Book, plan: Plan) {
  const all = sheet(book, 'ALL', 'Members');
  if (all) {
    const h = findHeader(all, ['first name', 'contact']);
    if (h >= 0) {
      const hd = all[h];
      const cFirst = col(hd, 'first name'), cOther = col(hd, 'other names', 'surname', 'last name'), cPhone = col(hd, 'contact', 'phone');
      const cBirth = col(hd, 'birthday', 'date of birth'), cStatus = col(hd, 'member status', 'status'), cLoc = col(hd, 'location', 'address');
      const seen = new Map<string, number>();
      let n = 0;
      for (const r of all.slice(h + 1)) {
        const first = txt(r[cFirst]);
        if (!first) continue;
        const other = txt(r[cOther]);
        const phones = splitPhones(r[cPhone]);
        let k = key('member', first, other);
        const dup = (seen.get(k) ?? 0) + 1;
        seen.set(k, dup);
        if (dup > 1) k += `|${dup}`;
        const birth = toDate(r[cBirth]);
        let bd: Partial<PlanPerson> = {};
        if (birth) {
          const [y, m, d] = birth.split('-').map(Number);
          // The sheet used the current year (2023…) when only the day and month were known
          bd = { birth_day: d, birth_month: m, birth_year: y < 2010 ? y : null };
        }
        plan.people.push({
          key: k,
          ...splitName(`${first} ${other}`),
          phone: phones[0] ?? null,
          phone2: phones[1] ?? null,
          address: txt(r[cLoc]) || null,
          status: statusFrom(txt(r[cStatus]) || 'member'),
          ...bd,
          source: 'import:members',
        });
        n++;
      }
      plan.found.push(`${n} members in the members list`);
    }
  }

  const vis = sheet(book, 'VISITORS');
  if (vis) {
    const h = findHeader(vis, ['name', 'contact']);
    if (h >= 0) {
      const hd = vis[h];
      const cDate = col(hd, 'date'), cName = col(hd, 'name'), cPhone = col(hd, 'contact', 'phone'), cStatus = col(hd, 'status'), cLoc = col(hd, 'location');
      let n = 0;
      for (const r of vis.slice(h + 1)) {
        const name = txt(r[cName]);
        if (!name) continue;
        const phone = tidyPhone(r[cPhone]);
        plan.people.push({
          key: key('visitor', name, phone),
          ...splitName(name),
          phone,
          address: txt(r[cLoc]) || null,
          status: txt(r[cStatus]) ? statusFrom(txt(r[cStatus])) : 'visitor',
          first_visit_on: toDate(r[cDate]),
          source: 'import:visitors',
        });
        n++;
      }
      plan.found.push(`${n} visitors`);
    }
  }

  for (const [name, g] of Object.entries(book.sheets)) {
    const m = name.match(/evangelism.*?(\d{4})/i);
    if (!m) continue;
    const h = findHeader(g, ['name', 'contact']);
    if (h < 0) continue;
    const hd = g[h];
    const cName = col(hd, 'name'), cPhone = col(hd, 'contact', 'phone'), cPlace = col(hd, 'place'), cInfo = col(hd, 'additional'), cDate = col(hd, 'first date', 'date');
    let n = 0;
    for (const r of g.slice(h + 1)) {
      const nm = txt(r[cName]);
      if (!nm) continue;
      const phone = tidyPhone(r[cPhone]);
      const k = key('evangelism', m[1], nm, phone);
      const place = cPlace >= 0 ? txt(r[cPlace]) : '';
      const info = cInfo >= 0 ? txt(r[cInfo]) : '';
      const date = toDate(r[cDate]) ?? `${m[1]}-01-01`;
      plan.people.push({ key: k, ...splitName(nm), phone, status: 'contact', how_joined: 'Evangelism', notes: info || null, source: `import:evangelism-${m[1]}` });
      plan.interactions.push({ key: k, person_key: k, kind: 'visit', summary: `Met during evangelism${place ? ` (${place.toLowerCase()})` : ''}`, details: info || null, occurred_on: date });
      n++;
    }
    plan.found.push(`${n} evangelism contacts from ${m[1]}`);
  }

  // Summit sheets: attendance lists and registrations
  for (const [name, g] of Object.entries(book.sheets)) {
    if (!/summit/i.test(name) || /occupat/i.test(name)) continue;
    const yy = name.match(/(\d{2,4})\s*$/)?.[1];
    const year = yy ? (yy.length === 2 ? 2000 + Number(yy) : Number(yy)) : null;
    const h = findHeader(g, ['name', 'phone']);
    if (h < 0 || !year) continue;
    const hd = g[h];
    const cName = col(hd, 'name'), cPhone = col(hd, 'phone'), cMember = col(hd, 'member'), cPresent = col(hd, 'present'), cEmail = col(hd, 'email'), cAge = col(hd, 'age');
    const registration = /regist/i.test(name);
    const title = `${name.replace(/regist\w*/i, '').replace(/\d{2,4}\s*$/, '').replace(/emmanc?ipation|esummit/i, 'Emancipation Summit').replace(/\s+/g, ' ').trim()} ${year}`.replace(/^Emancipation Summit Summit/, 'Emancipation Summit');
    const ev = plan.events.find((e) => e.title === title) ?? (() => {
      const e: PlanEvent = { key: key('event', title), kind: 'event', title, date: `${year}-01-01`, roles: [], attendees: [], dateUnknown: true };
      plan.events.push(e);
      return e;
    })();
    let n = 0;
    for (const r of g.slice(h + 1)) {
      let nm = txt(r[cName]);
      if (!nm) continue;
      // the registration sheet wrote surnames first
      if (registration) {
        const parts = nm.split(' ');
        if (parts.length >= 2) nm = [...parts.slice(1), parts[0]].join(' ');
      }
      const phone = tidyPhone(r[cPhone]);
      const member = /^y/i.test(txt(r[cMember]));
      const email = cEmail >= 0 && /@/.test(txt(r[cEmail])) ? txt(r[cEmail]).toLowerCase() : null;
      const age = cAge >= 0 ? txt(r[cAge]) : '';
      let personKey: string | null = null;
      if (!member && phone) {
        personKey = key('summit', year, nm, phone);
        plan.people.push({ key: personKey, ...splitName(nm), phone, email, status: 'contact', how_joined: title, source: 'import:summit' });
      }
      const existing = ev.attendees!.find((a) => (phone && a.phone === phone) || a.name.toLowerCase() === nm.toLowerCase());
      const present = cPresent >= 0 ? /^y/i.test(txt(r[cPresent])) : false;
      if (existing) {
        existing.present ||= present;
        existing.email ||= email;
        continue;
      }
      ev.attendees!.push({ name: nm, phone, email, person_key: personKey, registered: true, present, answers: { ...(age ? { age } : {}), member: member ? 'Yes' : 'No' } });
      n++;
    }
    plan.found.push(`${n} people on the ${title} list`);
  }

  const occ = sheet(book, 'Emmanciption Summit 24 Occupati', 'Occupation');
  const occSheet = occ ?? Object.entries(book.sheets).find(([n]) => /occupat/i.test(n))?.[1];
  if (occSheet) {
    const h = findHeader(occSheet, ['name', 'current']);
    if (h >= 0) {
      const cName = col(occSheet[h], 'name'), cCur = col(occSheet[h], 'current');
      for (const r of occSheet.slice(h + 1)) {
        const nm = txt(r[cName]), o = txt(r[cCur]);
        if (nm && o) plan.occupations.push({ name: nm, occupation: o });
      }
    }
  }
}

// ------------------------------------------------------------------ records workbook: services
const SERVICE_COLUMNS: { match: string[]; role: string }[] = [
  { match: ['opening prayer'], role: 'Opening prayer' },
  { match: ['praise and worship', 'praise & worship'], role: 'Praise & worship' },
  { match: ['announcer'], role: 'Announcer' },
  { match: ['lead usher'], role: 'Lead usher' },
  { match: ['sound'], role: 'Sound' },
  { match: ['coordinator'], role: 'Coordinator of special activity' },
  { match: ['moderator'], role: 'Moderator' },
];

function readServices(book: Book, plan: Plan) {
  const byDate = new Map<string, PlanEvent>();
  const sun = sheet(book, 'Sunday Service');
  if (sun) {
    const h = findHeader(sun, ['date', 'preacher']);
    const hd = sun[h];
    const c = {
      date: col(hd, 'date'), start: col(hd, 'start'), end: col(hd, 'end'), special: col(hd, 'special activities'), preacher: col(hd, 'preacher'),
      title: col(hd, 'title'), visitor: col(hd, 'special visitor'), info: col(hd, 'additional'),
    };
    const sd = makeSheetDates(plan.notes, 'Sunday Service');
    for (const r of sun.slice(h + 1)) {
      const date = sd(r[c.date]);
      if (!date) continue;
      const roles: PlanRole[] = [];
      for (const sc of SERVICE_COLUMNS) {
        const i = col(hd, ...sc.match);
        if (i >= 0 && i !== c.special) roles.push({ role: sc.role, names: splitNames(txt(r[i])) });
      }
      const preacher = txt(r[c.preacher]);
      if (preacher) roles.push({ role: 'Preacher', names: splitNames(preacher) });
      const ev: PlanEvent = {
        key: key('sunday', date), kind: 'sunday_service', title: 'Sunday service', date,
        start: toTime(r[c.start]), end: toTime(r[c.end]), message_title: txt(r[c.title]) || null, preacher: splitNames(preacher)[0] ?? null,
        special_activities: txt(r[c.special]) || null, special_visitor: txt(r[c.visitor]) || null, notes: txt(r[c.info]) || null,
        roles: roles.filter((x) => x.names.length),
      };
      plan.events.push(ev);
      byDate.set(`sunday|${date}`, ev);
    }
  }

  const mid = sheet(book, 'Mid Week Service', 'Midweek Service');
  if (mid) {
    const h = findHeader(mid, ['date', 'preacher']);
    const hd = mid[h];
    const c = { date: col(hd, 'date'), op: col(hd, 'opening prayer'), pw: col(hd, 'praise'), preacher: col(hd, 'preacher'), title: col(hd, 'title'), men: col(hd, '(men)', 'men'), women: col(hd, '(women)', 'women'), info: col(hd, 'additional') };
    const sd = makeSheetDates(plan.notes, 'Mid Week Service');
    for (const r of mid.slice(h + 1)) {
      const date = sd(r[c.date]);
      if (!date) continue;
      const preacher = txt(r[c.preacher]);
      const roles: PlanRole[] = [
        { role: 'Opening prayer', names: splitNames(txt(r[c.op])) },
        { role: 'Praise & worship', names: splitNames(txt(r[c.pw])) },
        { role: 'Preacher', names: splitNames(preacher) },
      ].filter((x) => x.names.length);
      const men = num(r[c.men]), women = num(r[c.women]);
      plan.events.push({
        key: key('midweek', date), kind: 'midweek_service', title: 'Midweek service', date, start: '18:30', message_title: txt(r[c.title]) || null,
        preacher: splitNames(preacher)[0] ?? null, notes: txt(r[c.info]) || null, roles,
        attendance: men != null || women != null ? { men: men ?? 0, women: women ?? 0, children: 0, first_timers: 0, breakdown: {} } : undefined,
      });
    }
  }

  const att = sheet(book, 'Attendance');
  if (att) {
    const h = findHeader(att, ['date', 'adult']);
    const top = att[h], sub = att[h + 1] ?? [];
    const labels = top.map((t, i) => `${txt(t)} ${txt(sub[i]) !== txt(t) ? txt(sub[i]) : ''}`.trim().toLowerCase());
    const find = (...w: string[]) => labels.findIndex((l) => w.every((x) => l.includes(x)));
    const c = {
      date: 0, am: find('adult', 'male'), af: find('adult', 'female'), c03m: find('0 to 3', 'male'), c03f: find('0 to 3', 'female'), c49m: find('4 to 9', 'male'), c49f: find('4 to 9', 'female'),
      c1015m: find('10 to 15', 'male'), c1015f: find('10 to 15', 'female'), lact: find('lactating'), first: find('first'), info: find('additional'),
    };
    let n = 0;
    const sd = makeSheetDates(plan.notes, 'Attendance');
    for (const r of att.slice(h + 2)) {
      const date = sd(r[c.date]);
      if (!date) continue;
      const v = (i: number) => (i >= 0 ? num(r[i]) ?? 0 : 0);
      const kids = [c.c03m, c.c03f, c.c49m, c.c49f, c.c1015m, c.c1015f].filter((i) => i >= 0);
      const filled = kids.filter((i) => num(r[i]) != null).length;
      // newer rows have one "children" number, typed once or across merged cells
      const oneNumber = (filled === 1 && num(r[c.c03m]) != null) || (filled === kids.length && kids.every((i) => num(r[i]) === num(r[c.c03m])) && v(c.c03m) > 0 && num(r[c.lact]) == null);
      let a: NonNullable<PlanEvent['attendance']>;
      if (oneNumber) {
        // newer rows only have three numbers: men, women, children
        a = { men: v(c.am), women: v(c.af), children: v(c.c03m), first_timers: v(c.first), breakdown: {} };
      } else {
        const breakdown = { 'Children 0–3 (boys)': v(c.c03m), 'Children 0–3 (girls)': v(c.c03f), 'Children 4–9 (boys)': v(c.c49m), 'Children 4–9 (girls)': v(c.c49f), 'Children 10–15 (boys)': v(c.c1015m), 'Children 10–15 (girls)': v(c.c1015f), 'Lactating mothers': v(c.lact) };
        a = {
          men: v(c.am), women: v(c.af) + v(c.lact),
          children: v(c.c03m) + v(c.c03f) + v(c.c49m) + v(c.c49f) + v(c.c1015m) + v(c.c1015f),
          first_timers: v(c.first), breakdown: Object.fromEntries(Object.entries(breakdown).filter(([, x]) => x > 0)),
        };
      }
      a.notes = c.info >= 0 ? txt(r[c.info]) || null : null;
      let ev = byDate.get(`sunday|${date}`);
      if (!ev) {
        ev = { key: key('sunday', date), kind: 'sunday_service', title: 'Sunday service', date, roles: [] };
        plan.events.push(ev);
        byDate.set(`sunday|${date}`, ev);
      }
      ev.attendance = a;
      n++;
    }
    plan.found.push(`${n} Sunday headcounts`);
  }
  plan.found.push(`${plan.events.filter((e) => e.kind === 'sunday_service').length} Sunday services and ${plan.events.filter((e) => e.kind === 'midweek_service').length} midweek services`);

  // Ministration schedule: two header rows (group, then instrument)
  const ms = sheet(book, 'Ministration Schedule');
  if (ms) {
    const h = findHeader(ms, ['date', 'opening prayer']);
    const top = ms[h], sub = ms[h + 1] ?? [];
    const cols: { i: number; group: string; name: string }[] = [];
    const counts = new Map<string, number>();
    for (let i = 1; i < top.length; i++) {
      const g = txt(top[i]), s = txt(sub[i]);
      if (!g) continue;
      const map: Record<string, { group: string; name: string }> = {
        'opening prayer': { group: 'Prayer', name: 'Opening prayer' },
        announcements: { group: 'Announcements', name: 'Announcer' },
        projection: { group: 'Media', name: 'Projection' },
        sound: { group: 'Media', name: 'Sound' },
        'video coverage': { group: 'Media', name: 'Video coverage' },
      };
      let d = map[g.toLowerCase()];
      if (!d) {
        const group = /praise/i.test(g) ? 'Praise & worship' : g.charAt(0).toUpperCase() + g.slice(1).toLowerCase();
        const base = s && s !== g ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : g;
        const n = (counts.get(`${group}|${base}`) ?? 0) + 1;
        counts.set(`${group}|${base}`, n);
        d = { group, name: n > 1 ? `${base} (${n})` : base };
      }
      cols.push({ i, ...d });
    }
    let n = 0;
    for (const r of ms.slice(h + 2)) {
      const d = toDate(r[0]);
      if (!d) continue;
      // The schedule is dated the Saturday before; the service is on Sunday
      const day = new Date(d + 'T00:00:00Z');
      if (day.getUTCDay() === 6) day.setUTCDate(day.getUTCDate() + 1);
      const date = day.toISOString().slice(0, 10);
      const roles = cols.map((c) => ({ role: `${c.group} – ${c.name}`, duty: { group: c.group, name: c.name }, names: splitNames(txt(r[c.i])) })).filter((x) => x.names.length);
      let ev = byDate.get(`sunday|${date}`);
      if (!ev) {
        ev = { key: key('sunday', date), kind: 'sunday_service', title: 'Sunday service', date, roles: [] };
        plan.events.push(ev);
        byDate.set(`sunday|${date}`, ev);
      }
      ev.roles.push(...roles);
      n++;
    }
    plan.found.push(`${n} weeks of the ministration schedule`);
  }

  const mt = sheet(book, 'Minister Teams');
  if (mt) {
    const h = findHeader(mt, ['opening prayer', 'ushering']);
    const top = mt[h], sub = mt[h + 1] ?? [];
    const teamName = (i: number) => {
      const g = txt(top[i]), s = txt(sub[i]);
      if (/music/i.test(g)) return { department: 'Music', title: s || null };
      return { department: g.replace(/\b\w/g, (x) => x.toUpperCase()).replace(/\bOf\b/, 'of'), title: null };
    };
    const teams = new Map<string, PlanTeam>();
    let role: 'leader' | 'member' = 'member';
    for (const r of mt.slice(h + 2)) {
      const label = txt(r[0]).toLowerCase();
      if (label.startsWith('lead')) role = 'leader';
      else if (label) role = 'member';
      for (let i = 1; i < top.length; i++) {
        if (!txt(top[i])) continue;
        const t = teamName(i);
        for (const nm of splitNames(txt(r[i]))) {
          const team = teams.get(t.department) ?? { department: t.department, members: [] };
          teams.set(t.department, team);
          const ex = team.members.find((m) => m.name.toLowerCase() === nm.toLowerCase());
          if (ex) {
            if (role === 'leader') ex.role = 'leader';
            if (t.title && !ex.title?.includes(t.title)) ex.title = ex.title ? `${ex.title}, ${t.title}` : t.title;
          } else team.members.push({ name: nm, role, title: t.title });
        }
      }
    }
    plan.teams.push(...teams.values());
    plan.found.push(`${teams.size} ministry teams`);
  }
}

// ------------------------------------------------------------------ records workbook: money
interface LedgerRow {
  key: string;
  date: string;
  sheetCategory: string;
  description: string;
  inflow: number;
  outflow: number;
  notes: string;
}

function readLedger(g: Grid): LedgerRow[] {
  const rows: LedgerRow[] = [];
  let h = findHeader(g, ['date', 'description', 'inflow']);
  let section = 1;
  let last: string | null = null;
  while (h >= 0) {
    const hd = g[h];
    const c = { date: col(hd, 'date'), cat: col(hd, 'category'), desc: col(hd, 'description'), inn: col(hd, 'inflow'), out: col(hd, 'outflow'), info: col(hd, 'additional') };
    const next = findHeader(g, ['date', 'description', 'inflow'], h + 1);
    const end = next >= 0 ? next : g.length;
    let i = h + 1;
    for (const r of g.slice(h + 1, end)) {
      i++;
      const desc = txt(r[c.desc]);
      const inn = num(r[c.inn]) ?? 0, out = num(r[c.out]) ?? 0;
      const firstCell = txt(r[c.date]).toLowerCase();
      if (/^(total|amount left|balance)/.test(firstCell) || /^(total|amount left|description)$/i.test(desc)) continue;
      const date = toDate(r[c.date]) ?? last;
      if (toDate(r[c.date])) last = toDate(r[c.date]);
      if (!date || (!inn && !out) || !desc) continue;
      // notes column: anything after the outflow column that isn't a date stamp
      const info = c.info >= 0 ? txt(r[c.info]) : txt(r[c.out + 1]);
      rows.push({ key: `ledger|${section}|${i}`, date, sheetCategory: c.cat >= 0 ? txt(r[c.cat]) : '', description: desc, inflow: round2(inn), outflow: round2(out), notes: toDate(info) ? '' : info });
    }
    section++;
    h = next;
  }
  return rows;
}

interface CashRow {
  date: string;
  description: string;
  holder: string;
  dir: 'in' | 'out';
  amount: number;
  used?: boolean;
}

function readCashAtHand(g: Grid): { holders: string[]; rows: CashRow[]; summary: Record<string, number> } {
  const h = findHeader(g, ['date', 'description']);
  if (h < 0) return { holders: [], rows: [], summary: {} };
  const hd = g[h];
  const holders: { name: string; inCol: number; outCol: number }[] = [];
  for (let i = 2; i < hd.length; i++) {
    const n = txt(hd[i]);
    if (n && !/description|date/i.test(n) && !holders.some((x) => x.name === n)) holders.push({ name: n, inCol: i, outCol: i + 1 });
  }
  const rows: CashRow[] = [];
  for (const r of g.slice(h + 2)) {
    const date = toDate(r[0]);
    const description = txt(r[1]);
    if (!date || !description) continue;
    for (const x of holders) {
      const inn = num(r[x.inCol]), out = num(r[x.outCol]);
      if (inn) rows.push({ date, description, holder: x.name, dir: 'in', amount: round2(inn) });
      if (out) rows.push({ date, description, holder: x.name, dir: 'out', amount: round2(out) });
    }
  }
  // the "Cash at Hand" summary line above the table
  const summary: Record<string, number> = {};
  for (const r of g.slice(0, h)) {
    if (/^cash at hand$/i.test(txt(r[1]))) for (const x of holders) summary[x.name] = round2(num(r[x.inCol]) ?? 0);
  }
  return { holders: holders.map((x) => x.name), rows, summary };
}

const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2));
const overlap = (a: string, b: string) => {
  const A = words(a), B = words(b);
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / Math.max(1, Math.min(A.size, B.size));
};
const days = (a: string, b: string) => Math.abs((Date.parse(a) - Date.parse(b)) / 864e5);
const COLLECTION = /offering.*tithe|tithes?.*seeds?|collection/i;
const OPENING = /^cash as at|^balance (brought|b\/f)|opening/i;

function readMoney(book: Book, plan: Plan) {
  const cf = sheet(book, 'Cash Flow', 'Cashflow');
  const cah = sheet(book, 'Cash at Hand');
  const ledger = cf ? readLedger(cf) : [];
  const cash = cah ? readCashAtHand(cah) : { holders: [], rows: [], summary: {} as Record<string, number> };
  const opening = cash.rows.filter((r) => OPENING.test(r.description));
  const cutoff = opening[0]?.date ?? cash.rows[0]?.date ?? null;

  const OLD = 'old-cash';
  const MEMO = 'memo-giving';
  plan.accounts.push({ key: OLD, name: cutoff ? `Church cash book (to ${cutoff.slice(0, 7)})` : 'Church cash book', kind: 'cash', details: 'The old cash flow sheet, before cash was tracked per person.', active: !cutoff });
  plan.accounts.push({ key: MEMO, name: 'Giving records (not in cash book)', kind: 'memo', details: 'Tithes and seeds written in the tithe and seed sheets but not in the cash book. Kept for giving statements; not counted as cash.', active: true });
  const holderKey = (n: string) => key('holder', n);
  for (const hname of cash.holders) plan.accounts.push({ key: holderKey(hname), name: `Cash with ${hname}`, kind: 'cash', holder: hname, active: true });

  const bank = sheet(book, 'Bank');
  const bankRows: { date: string; dep: number; wd: number; info: string }[] = [];
  if (bank) {
    const h = findHeader(bank, ['date', 'deposit']);
    if (h >= 0) {
      const hd = bank[h];
      const c = { date: col(hd, 'date'), dep: col(hd, 'deposit'), wd: col(hd, 'withdrawal'), info: col(hd, 'additional') };
      for (const r of bank.slice(h + 1)) {
        const date = toDate(r[c.date]);
        if (date) bankRows.push({ date, dep: num(r[c.dep]) ?? 0, wd: num(r[c.wd]) ?? 0, info: txt(r[c.info]) });
      }
    }
    if (bankRows.length) plan.accounts.push({ key: 'bank', name: 'Bank account', kind: 'bank', details: 'From the bank sheet', active: true });
  }

  // ---------- loans
  const debt = sheet(book, 'Indebtedness', 'Loans');
  const loans: (PlanLoan & { paid: { date: string; amount: number }[] })[] = [];
  if (debt) {
    const h = findHeader(debt, ['date', 'lender']);
    if (h >= 0) {
      const hd = debt[h];
      const c = { date: col(hd, 'date'), lent: col(hd, 'lended', 'lent', 'amount'), lender: col(hd, 'lender'), back: col(hd, 'pay back', 'paid'), left: col(hd, 'yet', 'balance') };
      let open: (typeof loans)[number] | null = null;
      for (const r of debt.slice(h + 1)) {
        const date = toDate(r[c.date]);
        if (!date) continue;
        const lender = txt(r[c.lender]);
        const lent = num(r[c.lent]) ?? 0;
        const back = num(r[c.back]) ?? 0;
        // A new loan starts when nothing is owed yet; later rows repeat the balance
        if (!open || open.lender !== lender || open.principal - open.paid.reduce((s, p) => s + p.amount, 0) <= 0.005) {
          open = { key: key('loan', lender, date, lent), lender, principal: lent, taken_on: date, paid: [] };
          loans.push(open);
        }
        if (back > 0) open.paid.push({ date, amount: back });
      }
    }
    plan.loans.push(...loans.map(({ paid, ...l }) => (void paid, l)));
    plan.found.push(`${loans.length} loans`);
  }

  // ---------- tithe & seed sheets: who gave, used to name ledger lines and fill gaps
  const giving: { kind: 'Tithe' | 'Seed'; date: string; name: string; amount: number; info: string; used?: boolean; usd?: boolean }[] = [];
  const tithe = sheet(book, 'Tithe');
  if (tithe) {
    const h = findHeader(tithe, ['name', 'amount']);
    const hd = tithe[h];
    const c = { year: col(hd, 'year'), month: col(hd, 'month'), day: col(hd, 'day'), date: col(hd, 'date'), name: col(hd, 'name'), amount: col(hd, 'amount') };
    for (const r of tithe.slice(h + 1)) {
      const name = txt(r[c.name]), amount = num(r[c.amount]);
      if (!name || !amount) continue;
      const date = (c.date >= 0 && toDate(r[c.date])) || toDate(`${txt(r[c.day]).replace(/\D/g, '')} ${txt(r[c.month])} ${num(r[c.year]) ?? ''}`);
      if (date) giving.push({ kind: 'Tithe', date, name, amount: round2(amount), info: '' });
    }
  }
  const seed = sheet(book, 'Seed');
  if (seed) {
    const h = findHeader(seed, ['name', 'amount']);
    const hd = seed[h];
    const c = { year: col(hd, 'year'), month: col(hd, 'month'), day: col(hd, 'day'), date: col(hd, 'date'), name: col(hd, 'name'), amount: col(hd, 'amount'), info: col(hd, 'other', 'information') };
    for (const r of seed.slice(h + 1)) {
      const name = txt(r[c.name]), amount = num(r[c.amount]);
      if (!name || !amount) continue;
      const date = (c.date >= 0 && toDate(r[c.date])) || toDate(`${txt(r[c.day]).replace(/\D/g, '')} ${txt(r[c.month])} ${num(r[c.year]) ?? ''}`);
      const info = txt(r[c.info]);
      if (date) giving.push({ kind: 'Seed', date, name, amount: round2(amount), info, usd: /dollar|usd|\$/i.test(info) });
    }
  }
  const findGiving = (date: string, amount: number, name: string | null, kind?: 'Tithe' | 'Seed') => {
    const cands = giving.filter((g) => !g.used && g.amount === amount && days(g.date, date) <= 7 && (!kind || g.kind === kind));
    if (!cands.length) return null;
    const scored = cands.map((g) => ({ g, s: (name ? overlap(cleanName(g.name), cleanName(name)) : 0) - days(g.date, date) / 30 })).sort((a, b) => b.s - a.s);
    const best = scored[0];
    if (name && best.s < 0.3) return null;
    best.g.used = true;
    return best.g;
  };

  // ---------- assign each ledger line from the cutoff on to the person who held the money
  const holderOf = new Map<string, string>(); // ledger key → holder
  const splits = new Map<string, { holder: string; amount: number }[]>();
  const extra: PlanTxn[] = [];
  const post = ledger.filter((r) => cutoff && r.date >= cutoff);
  if (cutoff) {
    // 1. one-to-one matches: same amount, close date, best matching words
    for (const cr of cash.rows) {
      if (OPENING.test(cr.description) || COLLECTION.test(cr.description)) continue;
      const cands = post.filter((l) => !holderOf.has(l.key) && !splits.has(l.key) && (cr.dir === 'in' ? l.inflow : l.outflow) === cr.amount && days(l.date, cr.date) <= 7);
      if (!cands.length) continue;
      const best = cands.map((l) => ({ l, s: overlap(l.description, cr.description) - days(l.date, cr.date) / 10 })).sort((a, b) => b.s - a.s)[0];
      if (best.s < 0 && days(best.l.date, cr.date) > 3) continue;
      holderOf.set(best.l.key, cr.holder);
      cr.used = true;
    }
    // 2. one ledger line paid by several people on the same day ("Cash for the purchase of iron rods")
    const groups = new Map<string, CashRow[]>();
    for (const cr of cash.rows.filter((x) => !x.used && x.dir === 'out' && !OPENING.test(x.description))) {
      const k = `${cr.date}|${cr.description.toLowerCase()}`;
      groups.set(k, [...(groups.get(k) ?? []), cr]);
    }
    for (const parts of groups.values()) {
      const total = round2(parts.reduce((s, p) => s + p.amount, 0));
      const cands = post.filter((l) => !holderOf.has(l.key) && !splits.has(l.key) && l.outflow > 0 && days(l.date, parts[0].date) <= 7 && overlap(l.description, parts[0].description) >= 0.5 && Math.abs(l.outflow - total) <= Math.max(1, l.outflow * 0.1));
      if (!cands.length || (parts.length < 2 && cands[0].outflow !== total)) continue;
      const l = cands[0];
      const s = parts.map((p) => ({ holder: p.holder, amount: p.amount }));
      const diff = round2(l.outflow - total);
      if (diff !== 0) {
        // the rest was paid with money borrowed that day, if a loan matches
        const loan = loans.find((x) => x.taken_on === l.date && Math.abs(x.principal - diff) < 0.01 && cash.holders.some((hn) => cleanName(hn).toLowerCase() === cleanName(x.lender).toLowerCase()));
        s.push({ holder: loan ? cash.holders.find((hn) => cleanName(hn).toLowerCase() === cleanName(loan.lender).toLowerCase())! : parts[0].holder, amount: diff });
      }
      splits.set(l.key, s);
      parts.forEach((p) => (p.used = true));
    }
    // 3. weekly collections: the income lines of that week go to whoever received the collection
    const collections = cash.rows.filter((r) => r.dir === 'in' && COLLECTION.test(r.description)).sort((a, b) => a.date.localeCompare(b.date));
    const weeks = [...new Set(collections.map((c) => c.date))];
    const tally = new Map<string, number>();
    for (const c of collections) tally.set(c.holder, (tally.get(c.holder) ?? 0) + 1);
    const usual = [...tally.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
    let prev = cutoff;
    for (const wk of weeks) {
      const got = collections.filter((c) => c.date === wk);
      const lines = post.filter((l) => l.inflow > 0 && !holderOf.has(l.key) && l.date >= prev && l.date <= wk);
      // the person who usually receives the collection gets the lines not matched to anyone else
      const main = got.find((g) => g.holder === usual) ?? [...got].sort((a, b) => b.amount - a.amount)[0];
      for (const other of got.filter((g) => g !== main)) {
        // find the lines that make up the smaller share (one line, or two)
        const free = lines.filter((l) => !holderOf.has(l.key));
        let pick: LedgerRow[] | null = free.find((l) => l.inflow === other.amount) ? [free.find((l) => l.inflow === other.amount)!] : null;
        for (let i = 0; !pick && i < free.length; i++) for (let j = i + 1; !pick && j < free.length; j++) if (round2(free[i].inflow + free[j].inflow) === other.amount) pick = [free[i], free[j]];
        if (pick) pick.forEach((l) => holderOf.set(l.key, other.holder));
        else extra.push({ key: key('week-share', wk, other.holder), date: wk, kind: 'transfer', amount: other.amount, account: holderKey(main.holder), to_account: holderKey(other.holder), description: `Part of the collection (${other.description}) kept by ${other.holder}`, review: 'Added so each person’s cash matches the cash-at-hand sheet' });
        other.used = true;
      }
      for (const l of lines) if (!holderOf.has(l.key)) holderOf.set(l.key, main.holder);
      main.used = true;
      prev = new Date(Date.parse(wk) + 864e5).toISOString().slice(0, 10);
    }
  }
  const treasurer = cash.rows.find((r) => r.dir === 'in' && COLLECTION.test(r.description))?.holder ?? cash.holders[0];

  // ---------- turn ledger lines into transactions
  let bfDone = false;
  let lastBalanceNote: { date: string; amount: number } | null = null;
  if (cf) {
    // "Amount Left" at the end of the old section, to compare with the next "Balance Brought Forward"
    for (const r of cf) {
      if (/amount left/i.test(txt(r[4])) || /amount left/i.test(txt(r[0]))) {
        const v = num(r[5]);
        if (v != null && lastBalanceNote == null) lastBalanceNote = { date: '', amount: v };
      }
    }
  }
  const bankUsed = new Set<number>();
  for (const l of ledger) {
    const income = l.inflow > 0;
    const amount = income ? l.inflow : l.outflow;
    if (/balance brought forward|balance b\/f/i.test(l.description)) {
      if (!bfDone && lastBalanceNote) {
        plan.notes.push(`The old cash book showed GH₵${lastBalanceNote.amount.toLocaleString()} left, but GH₵${amount.toLocaleString()} was brought forward on ${l.date}. The difference is recorded as a cash count adjustment for you to review.`);
        extra.push({ key: key('bf-adjust', l.date), date: l.date, kind: lastBalanceNote.amount > amount ? 'expense' : 'income', amount: round2(Math.abs(lastBalanceNote.amount - amount)), category: 'Cash count difference', account: OLD, description: 'Difference between the old cash book and the balance brought forward', review: 'Check this difference' });
        bfDone = true;
      }
      continue;
    }
    const holder = holderOf.get(l.key);
    const account = cutoff && l.date >= cutoff ? (holder ? holderKey(holder) : holderKey(treasurer)) : OLD;
    // bank deposits and withdrawals are moves between cash and the bank
    const bi = bankRows.findIndex((b, i) => !bankUsed.has(i) && days(b.date, l.date) <= 7 && ((income && b.wd === amount) || (!income && b.dep === amount)) && /bank|invest|deposit|withdraw/i.test(l.description));
    if (bi >= 0) {
      bankUsed.add(bi);
      plan.transactions.push({ key: l.key, date: l.date, kind: 'transfer', amount, account: income ? 'bank' : account, to_account: income ? account : 'bank', description: l.description, notes: l.notes || null });
      continue;
    }
    const sp = splits.get(l.key);
    let category = guessCategory(l.description, income ? 'income' : 'expense', l.sheetCategory);
    let person: string | null = null;
    let review: string | null = null;
    if (income) {
      const nameOnly = looksLikeName(l.description) && (!l.sheetCategory || /tithe|`/i.test(l.sheetCategory));
      const giver = nameOnly ? cleanName(l.description.replace(/\s*\(.*\)\s*(for\s+\w+)?$/, '')) : giverFromText(l.description);
      const g = findGiving(l.date, amount, giver, nameOnly ? undefined : category.category === 'Seed' ? 'Seed' : category.category === 'Tithe' ? 'Tithe' : undefined);
      if (nameOnly) category = { category: g?.kind ?? 'Tithe', confidence: 'high' };
      person = giver ?? (g ? g.name : null);
      if (g && !person) person = g.name;
    }
    if (category.confidence === 'low') review = 'Check the category';
    if (/unrecorded/i.test(l.description)) review = 'Spending that wasn’t written down at the time';
    if (cutoff && l.date >= cutoff && !holder && !sp && !income) review = review ?? `Not found in the cash-at-hand sheet; put under ${treasurer}`;
    const base: Omit<PlanTxn, 'key' | 'amount' | 'account'> = {
      date: l.date, kind: income ? 'income' : 'expense', category: category.category, person, description: l.description, notes: l.notes || null, review,
    };
    if (sp) {
      sp.forEach((p, i) => plan.transactions.push({ ...base, key: `${l.key}|${i}`, amount: p.amount, account: holderKey(p.holder), description: `${l.description} (part paid by ${p.holder})` }));
    } else plan.transactions.push({ ...base, key: l.key, amount, account });
  }

  // ---------- cash-at-hand lines with no match in the cash book
  for (const o of opening) {
    plan.transactions.push({ key: key('opening', o.holder, o.date), date: o.date, kind: 'transfer', amount: o.amount, account: OLD, to_account: holderKey(o.holder), description: `${o.description} – cash handed to ${o.holder}` });
    o.used = true;
  }
  const lenderHolder = (name: string) => cash.holders.find((hn) => cleanName(hn).toLowerCase() === cleanName(name).toLowerCase() || name.toLowerCase().includes(hn.toLowerCase()));
  for (const cr of cash.rows.filter((r) => !r.used)) {
    const owedTo = /debt|pay ?back|repay|refund/i.test(cr.description) ? cash.holders.find((hn) => cr.description.toLowerCase().includes(hn.toLowerCase()) && hn !== cr.holder) : undefined;
    const loan = owedTo ? loans.filter((x) => lenderHolder(x.lender) === owedTo && x.taken_on <= cr.date).at(-1) : undefined;
    if (cr.dir === 'out' && owedTo && loan) {
      plan.transactions.push({ key: key('cah', cr.date, cr.holder, cr.description, cr.amount), date: cr.date, kind: 'expense', amount: cr.amount, category: 'Loan repayment', account: holderKey(cr.holder), person: loan.lender, description: cr.description, loan: loan.key });
      continue;
    }
    if (cr.dir === 'out' && owedTo) {
      plan.transactions.push({ key: key('cah', cr.date, cr.holder, cr.description, cr.amount), date: cr.date, kind: 'transfer', amount: cr.amount, account: holderKey(cr.holder), to_account: holderKey(owedTo), description: cr.description });
      continue;
    }
    const g = guessCategory(cr.description, cr.dir === 'in' ? 'income' : 'expense');
    plan.transactions.push({ key: key('cah', cr.date, cr.holder, cr.description, cr.amount), date: cr.date, kind: cr.dir === 'in' ? 'income' : 'expense', amount: cr.amount, category: g.category, account: holderKey(cr.holder), person: cr.dir === 'in' ? giverFromText(cr.description) : null, description: cr.description, review: 'Only in the cash-at-hand sheet, not in the cash book' });
  }
  plan.transactions.push(...extra);

  // ---------- loans: money received and paid back (before the cutoff, through the old cash book)
  for (const ln of loans) {
    const holder = lenderHolder(ln.lender);
    const inOld = !cutoff || ln.taken_on < cutoff;
    // Loans after the cutoff were spent straight from the lender's own pocket (see the split above)
    const acct = inOld ? OLD : holder ? holderKey(holder) : holderKey(treasurer);
    plan.transactions.push({ key: `${ln.key}|in`, date: ln.taken_on, kind: 'income', amount: ln.principal, category: 'Loan received', account: acct, person: ln.lender, description: `Loan from ${ln.lender}`, loan: ln.key });
    for (const p of ln.paid) {
      // repayments after the cutoff are already in the cash-at-hand sheet
      const already = plan.transactions.some((t) => t.loan === ln.key && t.kind === 'expense' && t.amount === p.amount);
      if (already || (cutoff && p.date >= cutoff)) continue;
      plan.transactions.push({ key: key(ln.key, 'paid', p.date, p.amount), date: p.date, kind: 'expense', amount: p.amount, category: 'Loan repayment', account: OLD, person: ln.lender, description: `Paid back to ${ln.lender}`, loan: ln.key });
    }
  }

  // ---------- giving written in the tithe/seed sheets but not in the cash book
  let memo = 0;
  let repeats = 0;
  const same = (a: string, b: string) => cleanName(a).toLowerCase() === cleanName(b).toLowerCase();
  for (const g of giving.filter((x) => !x.used)) {
    // the same name and amount a few days from a line already in the cash book: a repeat in the sheet
    if (giving.some((u) => u.used && u !== g && u.kind === g.kind && u.amount === g.amount && same(u.name, g.name) && days(u.date, g.date) <= 14)) {
      repeats++;
      continue;
    }
    plan.transactions.push({
      key: key('giving', g.kind, g.date, g.name, g.amount), date: g.date, kind: 'income', amount: g.amount, currency: g.usd ? 'USD' : 'GHS', category: g.kind,
      account: MEMO, person: g.name, description: `${g.kind} from ${g.name}`, notes: g.info || null, review: g.usd ? 'Amount is in US dollars: set the exchange rate' : null,
    });
    memo++;
  }
  if (repeats) plan.notes.push(`${repeats} lines in the tithe or seed sheets repeat a line already in the cash book (same person, amount and week), so they were skipped.`);
  if (memo) plan.notes.push(`${memo} tithes and seeds were in the tithe or seed sheet but not in the cash book. They're kept under “Giving records” so giving statements are complete, without changing the cash totals.`);

  // ---------- end of the old cash book: hand over to the holders
  if (cutoff) plan.notes.push(`Cash is tracked per person from ${cutoff}. Before that, everything is in “Church cash book”, which is closed after the opening amounts are handed over.`);
  for (const [holder, bal] of Object.entries(cash.summary)) plan.holderBalances.push({ account: holderKey(holder), balance: bal, on: cash.rows.at(-1)?.date ?? cutoff ?? '' });

  // ---------- close the old cash book, and make each person's cash match the cash-at-hand sheet
  const balance = (acct: string, upTo?: string) =>
    round2(
      plan.transactions.reduce((s, t) => {
        if (upTo && t.date > upTo) return s;
        if (t.account === acct) s += t.kind === 'income' ? t.amount : -t.amount;
        if (t.kind === 'transfer' && t.to_account === acct) s += t.amount;
        return s;
      }, 0),
    );
  if (cutoff) {
    const left = balance(OLD);
    if (Math.abs(left) >= 0.01) {
      plan.transactions.push({ key: key('close-old', cutoff), date: cutoff, kind: left > 0 ? 'expense' : 'income', amount: Math.abs(left), category: 'Cash count difference', account: OLD, description: 'Closing the old cash book: difference between what it shows and the cash handed over', review: 'Check this difference' });
      plan.notes.push(`When cash was handed over on ${cutoff}, the old cash book showed GH₵${(left + opening.reduce((s, o) => s + o.amount, 0)).toLocaleString()} but GH₵${opening.reduce((s, o) => s + o.amount, 0).toLocaleString()} was counted. The difference (GH₵${left.toLocaleString()}) is recorded as a cash count adjustment so the old book closes at zero.`);
    }
  }
  for (const [holder, should] of Object.entries(cash.summary)) {
    const acct = holderKey(holder);
    const is = balance(acct);
    const diff = round2(should - is);
    const on = cash.rows.at(-1)?.date ?? cutoff ?? '';
    if (Math.abs(diff) >= 0.01) {
      plan.transactions.push({ key: key('count', holder, on), date: on, kind: diff > 0 ? 'income' : 'expense', amount: Math.abs(diff), category: 'Cash count difference', account: acct, description: `Matching ${holder}’s cash to the cash-at-hand sheet`, review: 'Check this difference' });
      plan.notes.push(`${holder}’s cash from the records comes to GH₵${is.toLocaleString()}, but the cash-at-hand sheet says GH₵${should.toLocaleString()}. A GH₵${Math.abs(diff).toLocaleString()} adjustment was added for you to check.`);
    }
    if (should < 0) plan.notes.push(`${holder} has paid GH₵${(-should).toLocaleString()} more than they received: the church owes ${holder} this amount. It shows as “owed to ${holder}” in Finance.`);
  }

  // ---------- gifts in kind, assets
  const nc = sheet(book, 'Non-Cash Seed', 'In kind');
  if (nc) {
    const h = findHeader(nc, ['name', 'item']);
    const hd = nc[h];
    const c = { name: col(hd, 'name'), date: col(hd, 'date'), item: col(hd, 'item'), qty: col(hd, 'quantity'), info: col(hd, 'other') };
    for (const r of nc.slice(h + 1)) {
      const giver = txt(r[c.name]), item = txt(r[c.item]);
      if (!giver || !item) continue;
      const value = num(item.match(/gh[¢₵]?\s*([\d,.]+)/i)?.[1] ?? null);
      plan.gifts.push({ key: key('gift', giver, item), date: toDate(r[c.date]) ?? '2000-01-01', giver, item: item.replace(/\s*\(gh[¢₵].*?\)\s*/i, '').trim(), quantity: num(r[c.qty]), value, notes: txt(r[c.info]) || null });
    }
  }
  const as = sheet(book, 'Assets');
  if (as) {
    const h = findHeader(as, ['name']);
    const hd = as[h];
    const c = { name: col(hd, 'name'), type: col(hd, 'type', 'model'), serial: col(hd, 'serial'), date: col(hd, 'procured', 'date') };
    for (const r of as.slice(h + 1)) {
      const name = txt(r[c.name]);
      if (name) plan.assets.push({ key: key('asset', name, txt(r[c.serial])), name, model: txt(r[c.type]) || null, serial_no: txt(r[c.serial]) || null, acquired_on: toDate(r[c.date]) });
    }
  }

  // ---------- people who give or serve, so they can be linked (matched to existing people first)
  const counts = new Map<string, { name: string; n: number }>();
  const bump = (raw: string | null | undefined, weight = 1) => {
    if (!raw) return;
    const n = cleanName(raw);
    if (n.split(' ').length < 2 || /\band\b|&|family|church|anonymous|members?/i.test(n)) return;
    const k = n.toLowerCase();
    counts.set(k, { name: n, n: (counts.get(k)?.n ?? 0) + weight });
  };
  for (const t of plan.transactions) if (t.person && t.kind === 'income' && /tithe|seed|thanksgiving/i.test(t.category ?? '')) bump(t.person);
  for (const e of plan.events) for (const r of e.roles) for (const n of r.names) bump(n);
  // group spellings of the same name, most used first
  const groups: { name: string; n: number; aliases: string[] }[] = [];
  for (const c of [...counts.values()].sort((x, y) => y.n - x.n)) {
    const g = groups.find((x) => sameName(x.name, c.name));
    if (g) {
      g.n += c.n;
      g.aliases.push(c.name);
    } else groups.push({ name: c.name, n: c.n, aliases: [] });
  }
  for (const g of groups)
    if (g.n >= 2) plan.people.push({ key: key('derived', g.name), ...splitName(g.name), status: 'member', derived: true, aliases: g.aliases, labels: ['Check details'], source: 'import:records' });

  plan.found.push(`${ledger.length} cash book lines (${ledger[0]?.date ?? '–'} to ${ledger.at(-1)?.date ?? '–'})`);
  if (cash.holders.length) plan.found.push(`Cash held by ${cash.holders.join(', ')}`);
  plan.found.push(`${giving.length} tithe and seed records`);
}

// ------------------------------------------------------------------ entry point
export function buildPlan(books: Book[]): Plan {
  const plan: Plan = { people: [], interactions: [], occupations: [], events: [], teams: [], accounts: [], loans: [], transactions: [], gifts: [], assets: [], holderBalances: [], notes: [], found: [] };
  for (const b of books) {
    const names = Object.keys(b.sheets).map((n) => n.toLowerCase());
    const isMembers = names.some((n) => n === 'all' || n.startsWith('visitors') || n.startsWith('evangelism'));
    const isRecords = names.some((n) => n.startsWith('cash flow') || n.startsWith('sunday service') || n.startsWith('tithe'));
    if (isMembers) readMembers(b, plan);
    if (isRecords) {
      readServices(b, plan);
      readMoney(b, plan);
    }
    if (!isMembers && !isRecords) plan.notes.push(`“${b.name}” doesn’t look like the members list or the records book, so it was skipped.`);
  }
  // the same line written twice in a sheet still becomes two records
  const ownKey = new Set(plan.interactions.filter((i) => i.person_key === i.key));
  for (const list of [plan.people, plan.interactions, plan.events, plan.transactions, plan.gifts, plan.assets] as { key: string }[][]) {
    const seen = new Map<string, number>();
    for (const item of list) {
      const n = (seen.get(item.key) ?? 0) + 1;
      seen.set(item.key, n);
      if (n > 1) {
        item.key = `${item.key}#${n}`;
      }
    }
  }
  for (const i of ownKey) i.person_key = i.key;
  return plan;
}

/** Reads an .xlsx file into a Book. ExcelJS is loaded only when needed. */
export async function readWorkbook(name: string, data: ArrayBuffer): Promise<Book> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data);
  const sheets: Record<string, Grid> = {};
  wb.eachSheet((ws) => {
    const grid: Grid = [];
    ws.eachRow({ includeEmpty: true }, (row, r) => {
      const cells: Cell[] = [];
      row.eachCell({ includeEmpty: true }, (cell, c) => {
        cells[c - 1] = normalizeCell(cell.value);
      });
      grid[r - 1] = Array.from(cells, (x) => x ?? null);
    });
    sheets[ws.name] = Array.from(grid, (r) => r ?? []);
  });
  return { name, sheets };
}
