/** Definitions shared by the server and the app. */

// ------------------------------------------------------------------ permissions
export const PERMISSIONS = [
  { key: 'people.view', group: 'People', label: 'See people, their status and groups' },
  { key: 'people.contact', group: 'People', label: 'See phone numbers, email, address and birthdays' },
  { key: 'people.edit', group: 'People', label: 'Add and edit people, notes and follow-ups' },
  { key: 'people.delete', group: 'People', label: 'Archive and merge people' },
  { key: 'groups.manage', group: 'Groups', label: 'Create and run departments, positions and cells' },
  { key: 'services.view', group: 'Services & events', label: 'See services, events, attendance and rota' },
  { key: 'services.edit', group: 'Services & events', label: 'Record services, attendance, events and the rota' },
  { key: 'finance.view', group: 'Finance', label: 'See the ledger, balances and reports' },
  { key: 'finance.record', group: 'Finance', label: 'Record income, expenses and transfers' },
  { key: 'finance.approve', group: 'Finance', label: 'Approve and void transactions, manage accounts and categories' },
  { key: 'giving.view', group: 'Finance', label: "See each person's tithes and seeds" },
  { key: 'announcements.edit', group: 'Communication', label: 'Publish announcements and the public page' },
  { key: 'ai.use', group: 'Assistant', label: 'Use the AI assistant and quick entry' },
  { key: 'import.run', group: 'Admin', label: 'Import old spreadsheets' },
  { key: 'users.manage', group: 'Admin', label: 'Add staff accounts and set their roles' },
  { key: 'settings.manage', group: 'Admin', label: 'Change church settings' },
  { key: 'audit.view', group: 'Admin', label: 'See the activity log' },
  { key: 'api.manage', group: 'Admin', label: 'Create keys for other apps (Gather…)' },
] as const;
export type Permission = (typeof PERMISSIONS)[number]['key'];
export const ALL_PERMISSIONS = PERMISSIONS.map((p) => p.key) as Permission[];

export interface RoleDef {
  name: string;
  description: string;
  permissions: Permission[];
  scope: 'all' | 'own_groups';
}

/** Roles created on first start. They can be edited, and new ones added. */
export const DEFAULT_ROLES: RoleDef[] = [
  { name: 'Administrator', description: 'Everything, including staff accounts and security.', permissions: ALL_PERMISSIONS, scope: 'all' },
  {
    name: 'Secretary',
    description: 'People, groups, services, events and announcements. No money.',
    permissions: ['people.view', 'people.contact', 'people.edit', 'people.delete', 'groups.manage', 'services.view', 'services.edit', 'announcements.edit', 'ai.use', 'import.run'],
    scope: 'all',
  },
  {
    name: 'Finance officer',
    description: 'Records and approves money, sees giving. Can look people up.',
    permissions: ['people.view', 'finance.view', 'finance.record', 'finance.approve', 'giving.view', 'ai.use'],
    scope: 'all',
  },
  {
    name: 'Finance recorder',
    description: 'Records money for approval. Cannot void or approve.',
    permissions: ['people.view', 'finance.view', 'finance.record', 'ai.use'],
    scope: 'all',
  },
  {
    name: 'Group leader',
    description: 'Sees and follows up only the people in the departments and cells they lead.',
    permissions: ['people.view', 'people.contact', 'people.edit', 'services.view', 'ai.use'],
    scope: 'own_groups',
  },
  {
    name: 'Attendance taker',
    description: 'Records attendance and service details.',
    permissions: ['people.view', 'services.view', 'services.edit'],
    scope: 'all',
  },
];

export const API_SCOPES = [
  { key: 'people:read', label: 'Read people (names, status, groups)' },
  { key: 'people:contact', label: 'Read phone numbers, email and address' },
  { key: 'people:write', label: 'Add visitors and contacts, update contact details' },
  { key: 'interactions:write', label: 'Add notes and follow-ups to a person (e.g. visit feedback from Gather)' },
  { key: 'groups:read', label: 'Read departments and cells' },
  { key: 'events:read', label: 'Read services and events' },
] as const;
export type ApiScope = (typeof API_SCOPES)[number]['key'];

// ------------------------------------------------------------------ people
export const STATUSES = [
  { value: 'contact', label: 'Contact', hint: 'Met during evangelism' },
  { value: 'visitor', label: 'Visitor', hint: 'Came to church once' },
  { value: 'potential', label: 'Potential member', hint: 'Coming, not yet joined' },
  { value: 'new', label: 'New member' },
  { value: 'member', label: 'Member', hint: 'Regular member' },
  { value: 'inactive', label: 'Inactive', hint: 'Has stopped coming' },
  { value: 'moved', label: 'Moved away' },
  { value: 'deceased', label: 'Deceased' },
] as const;
export type Status = (typeof STATUSES)[number]['value'];
export const MEMBER_STATUSES: Status[] = ['new', 'member'];
export const statusLabel = (s: string) => STATUSES.find((x) => x.value === s)?.label ?? s;

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const INTERACTION_KINDS = [
  { value: 'note', label: 'Note' },
  { value: 'visit', label: 'Visit' },
  { value: 'call', label: 'Call' },
  { value: 'follow_up', label: 'Follow-up' },
  { value: 'prayer', label: 'Prayer request' },
  { value: 'counselling', label: 'Counselling' },
  { value: 'message', label: 'Message' },
] as const;

export const HOW_JOINED = ['Evangelism', 'Invited by a member', 'Walked in', 'Transfer from another church', 'Online', 'Born into the church', 'Other'];

// ------------------------------------------------------------------ events
export const EVENT_KINDS = [
  { value: 'sunday_service', label: 'Sunday service' },
  { value: 'midweek_service', label: 'Midweek service' },
  { value: 'special_service', label: 'Special service' },
  { value: 'event', label: 'Event' },
  { value: 'outreach', label: 'Outreach' },
  { value: 'meeting', label: 'Meeting' },
] as const;
export type EventKind = (typeof EVENT_KINDS)[number]['value'];
export const eventKindLabel = (k: string) => EVENT_KINDS.find((x) => x.value === k)?.label ?? k;

/** Service record roles that aren't on the weekly rota (taken from the old Sunday Service sheet). */
export const SERVICE_ROLES = ['Opening prayer', 'Praise & worship', 'Announcer', 'Lead usher', 'Sound', 'Moderator', 'Preacher', 'Coordinator of special activity'];

/** The weekly ministration rota, as in the old "Ministration Schedule" sheet. */
export const DEFAULT_DUTIES: { group: string; name: string; team: string }[] = [
  { group: 'Prayer', name: 'Opening prayer', team: 'Opening Prayer' },
  { group: 'Ushering', name: 'Pulpit', team: 'Ushering' },
  { group: 'Ushering', name: 'Pulpit (2)', team: 'Ushering' },
  { group: 'Ushering', name: 'Audience', team: 'Ushering' },
  { group: 'Praise & worship', name: 'Keyboard', team: 'Music' },
  { group: 'Praise & worship', name: 'Drums', team: 'Music' },
  { group: 'Praise & worship', name: 'Singer', team: 'Music' },
  { group: 'Ministration', name: 'Keyboard', team: 'Music' },
  { group: 'Ministration', name: 'Drums', team: 'Music' },
  { group: 'Ministration', name: 'Singer', team: 'Music' },
  { group: 'Offertory', name: 'Keyboard', team: 'Music' },
  { group: 'Offertory', name: 'Drums', team: 'Music' },
  { group: 'Offertory', name: 'Singer', team: 'Music' },
  { group: 'Announcements', name: 'Announcer', team: 'Announcements' },
  { group: 'Media', name: 'Projection', team: 'Projection' },
  { group: 'Media', name: 'Sound', team: 'Sound' },
  { group: 'Media', name: 'Video coverage', team: 'Video Coverage' },
];

// ------------------------------------------------------------------ finance
export const DEFAULT_CATEGORIES: { name: string; direction: 'income' | 'expense'; group: string; giving?: boolean }[] = [
  { name: 'Tithe', direction: 'income', group: 'Giving', giving: true },
  { name: 'Offering', direction: 'income', group: 'Giving' },
  { name: 'Seed', direction: 'income', group: 'Giving', giving: true },
  { name: 'Thanksgiving', direction: 'income', group: 'Giving', giving: true },
  { name: 'Project support', direction: 'income', group: 'Giving', giving: true },
  { name: 'Special offering', direction: 'income', group: 'Giving', giving: true },
  { name: 'Donation', direction: 'income', group: 'Other income', giving: true },
  { name: 'Event income', direction: 'income', group: 'Other income' },
  { name: 'Other income', direction: 'income', group: 'Other income' },
  { name: 'Church project', direction: 'expense', group: 'Project' },
  { name: 'Rent', direction: 'expense', group: 'Premises' },
  { name: 'Electricity & water', direction: 'expense', group: 'Premises' },
  { name: 'Maintenance & repairs', direction: 'expense', group: 'Premises' },
  { name: 'Fittings & fixtures', direction: 'expense', group: 'Premises' },
  { name: 'Cleaning & sanitation', direction: 'expense', group: 'Premises' },
  { name: 'Motivation & allowances', direction: 'expense', group: 'People' },
  { name: 'Transport', direction: 'expense', group: 'Operations' },
  { name: 'Communion', direction: 'expense', group: 'Worship' },
  { name: 'Consumables', direction: 'expense', group: 'Operations' },
  { name: "Children's ministry", direction: 'expense', group: 'Ministry' },
  { name: 'Welfare & support', direction: 'expense', group: 'People' },
  { name: 'Hospitality & food', direction: 'expense', group: 'Operations' },
  { name: 'Printing & signage', direction: 'expense', group: 'Operations' },
  { name: 'Equipment & instruments', direction: 'expense', group: 'Worship' },
  { name: 'Communication & data', direction: 'expense', group: 'Operations' },
  { name: 'Events & programmes', direction: 'expense', group: 'Ministry' },
  { name: 'Loan repayment', direction: 'expense', group: 'Finance' },
  { name: 'Bank charges', direction: 'expense', group: 'Finance' },
  { name: 'General expense', direction: 'expense', group: 'Operations' },
];
export const LOAN_RECEIVED_CATEGORY = 'Loan received';

export const ACCOUNT_KINDS = [
  { value: 'cash', label: 'Cash held by a person' },
  { value: 'bank', label: 'Bank account' },
  { value: 'mobile_money', label: 'Mobile money' },
  { value: 'investment', label: 'Investment' },
  { value: 'memo', label: 'Record only (not real money)' },
] as const;

export const METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'mobile_money', label: 'Mobile money' },
  { value: 'bank', label: 'Bank' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'card', label: 'Card' },
  { value: 'other', label: 'Other' },
] as const;

/** Expenses at or above this need a second person to approve them (changeable in Settings). */
export const DEFAULT_APPROVAL_LIMIT = 2000;

export const fullName = (p: { first_name?: string | null; last_name?: string | null; preferred_name?: string | null }) =>
  [p.preferred_name || p.first_name, p.last_name].filter(Boolean).join(' ').trim();

/** Ghana phone numbers to one form: 0XXXXXXXXX. Returns null for junk. */
export function tidyPhone(raw: unknown): string | null {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (!s || /^(n\/?a|nil|none|-|—)$/i.test(s)) return null;
  if (/^\d+\.0$/.test(s)) s = s.slice(0, -2);
  s = s.replace(/^="?|"$/g, '').replace(/[\s().-]/g, '');
  if (/^\+?233\d{9}$/.test(s)) return '0' + s.replace(/^\+?233/, '');
  if (/^0\d{9}$/.test(s)) return s;
  if (/^\d{9}$/.test(s) && /^[2-5]/.test(s)) return '0' + s;
  if (/^\+?\d{7,15}$/.test(s)) return s; // foreign or unusual: keep as given
  return null;
}

/** All phone numbers in a messy cell ("0244.. / 0249..", "233244000001 233200000002"). */
export function splitPhones(raw: unknown): string[] {
  if (raw == null) return [];
  const s = String(raw);
  const parts = s.split(/\s*(?:\/|,|;|\bor\b|\s{2,}|\s(?=\+?\d{9,}))\s*/i);
  const out: string[] = [];
  for (const p of parts) {
    const t = tidyPhone(p);
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

export const money = (n: number | string | null | undefined, currency = 'GHS') => {
  const v = Number(n ?? 0);
  const s = Math.abs(v).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sym = currency === 'GHS' ? 'GH₵' : currency === 'USD' ? 'US$' : currency + ' ';
  return `${v < 0 ? '−' : ''}${sym}${s}`;
};
