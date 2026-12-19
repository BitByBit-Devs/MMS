/**
 * Made-up church data for demo mode. Every name, number and amount here is invented.
 * Dates are relative to today, so the demo always looks current.
 */
import type { Plan, PlanEvent, PlanPerson, PlanTxn } from '../../shared/legacy';

let seed = 20261219;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
const round = (n: number, to = 5) => Math.max(to, Math.round(n / to) * to);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 864e5);

const FIRST_M = ['Kwame', 'Kofi', 'Kwabena', 'Yaw', 'Kwaku', 'Kojo', 'Kwesi', 'Emmanuel', 'Samuel', 'Daniel', 'Joseph', 'Isaac', 'Prince', 'Michael', 'Richard', 'Ebenezer', 'Francis', 'Felix', 'Godfred', 'Nana', 'Elikem', 'Selorm', 'Bright', 'Eric'];
const FIRST_F = ['Akosua', 'Ama', 'Abena', 'Adwoa', 'Yaa', 'Afua', 'Esi', 'Efua', 'Akua', 'Grace', 'Mercy', 'Gifty', 'Comfort', 'Esther', 'Priscilla', 'Joyce', 'Deborah', 'Rita', 'Patience', 'Mavis', 'Dzifa', 'Elinam', 'Naa', 'Abigail'];
const LAST = ['Mensah', 'Owusu', 'Boateng', 'Asante', 'Osei', 'Agyeman', 'Appiah', 'Addo', 'Ofori', 'Darko', 'Amponsah', 'Tetteh', 'Quaye', 'Lartey', 'Nkrumah', 'Danso', 'Sarpong', 'Acheampong', 'Badu', 'Frimpong', 'Antwi', 'Kumi', 'Ansah', 'Gyamfi', 'Agbeko', 'Dogbe', 'Amoako', 'Yeboah'];
const AREAS = ['Kasoa', 'Gbawe', 'Mallam', 'Weija', 'Dansoman', 'Lapaz', 'Awoshie', 'Kaneshie', 'Ablekuma', 'McCarthy Hill', 'Tetegu', 'Old Barrier'];
const MESSAGES = ['Walking in Purpose', 'The Faith that Moves Mountains', 'Rooted and Flourishing', 'Grace for Every Season', 'Kingdom Mindset', 'The Power of Prayer', 'Faithful in Little Things', 'A Heart of Worship', 'Seeds of Increase', 'Light of the World', 'Overcoming Fear', 'The Good Shepherd', 'Built on the Rock', 'Fruit of the Spirit', 'Called to Serve', 'Peace that Passes Understanding'];

import { DEMO_ACCOUNTS, DEMO_PASSWORD } from './accounts';
export { DEMO_ACCOUNTS, DEMO_PASSWORD };

/** People who matter to the story: the pastor, the money holders, team leaders. */
const KEY_PEOPLE: [string, string, 'male' | 'female'][] = [
  ['Daniel', 'Owusu', 'male'],
  ['Akosua', 'Mensah', 'female'],
  ['Kwame', 'Boateng', 'male'],
  ['Abena', 'Asante', 'female'],
  ['Yaw', 'Appiah', 'male'],
  ['Grace', 'Ofori', 'female'],
  ['Emmanuel', 'Tetteh', 'male'],
  ['Esther', 'Quaye', 'female'],
];

const phone = (i: number) => `020${String(5550000 + i * 37).padStart(7, '0')}`;

export function demoPlan(): Plan {
  seed = 20261219;
  const plan: Plan = { people: [], interactions: [], occupations: [], events: [], teams: [], accounts: [], loans: [], transactions: [], gifts: [], assets: [], holderBalances: [], notes: [], found: [] };
  const today = new Date(new Date().toISOString().slice(0, 10) + 'T12:00:00Z');
  const names = new Set<string>();
  const members: { name: string; gender: 'male' | 'female' }[] = [];

  const add = (first: string, last: string, gender: 'male' | 'female', status: PlanPerson['status'], extra: Partial<PlanPerson> = {}) => {
    const name = `${first} ${last}`;
    if (names.has(name)) return null;
    names.add(name);
    const i = plan.people.length;
    const bd = addDays(today, int(-20, 340));
    plan.people.push({
      key: `demo:${i}`, first_name: first, last_name: last, phone: phone(i), address: pick(AREAS), status,
      birth_day: bd.getUTCDate(), birth_month: bd.getUTCMonth() + 1, birth_year: rand() < 0.4 ? int(1965, 2004) : null,
      occupation: rand() < 0.5 ? pick(['Teacher', 'Nurse', 'Trader', 'Engineer', 'Student', 'Accountant', 'Driver', 'Hairdresser', 'Civil servant', 'IT support', 'Tailor', 'Pharmacist']) : null,
      source: 'demo', ...extra,
    });
    if (status === 'member' || status === 'new') members.push({ name, gender });
    return name;
  };

  for (const [f, l, g] of KEY_PEOPLE) add(f, l, g, 'member');
  while (members.length < 78) {
    const g = rand() < 0.55 ? 'female' : 'male';
    add(pick(g === 'female' ? FIRST_F : FIRST_M), pick(LAST), g, rand() < 0.12 ? 'new' : 'member');
  }
  for (let i = 0; i < 18; i++) {
    const g = rand() < 0.5 ? 'female' : 'male';
    add(pick(g === 'female' ? FIRST_F : FIRST_M), pick(LAST), g, rand() < 0.4 ? 'potential' : 'visitor', { first_visit_on: iso(addDays(today, -int(3, 120))) });
  }
  for (let i = 0; i < 26; i++) {
    const g = rand() < 0.5 ? 'female' : 'male';
    const met = iso(addDays(today, -int(2, 200)));
    const name = add(pick(g === 'female' ? FIRST_F : FIRST_M), pick(LAST), g, 'contact', { how_joined: 'Evangelism' });
    if (!name) continue;
    const p = plan.people.at(-1)!;
    plan.interactions.push({ key: p.key, person_key: p.key, kind: 'visit', summary: `Met during evangelism (${(p.address ?? 'Kasoa').toLowerCase()})`, details: pick(['Open to visiting on Sunday', 'Asked for prayer for work', 'Already attends another church nearby', 'Family of five, children would like Sunday school', 'Wants a follow-up call next week']), occurred_on: met });
  }
  plan.found.push(`${plan.people.length} people`);

  // ---------- teams
  const memberNames = members.map((m) => m.name);
  const takeTeam = (n: number, lead: string | null) => {
    const pool = memberNames.filter((x) => x !== lead);
    const out: string[] = [];
    while (out.length < n) {
      const c = pick(pool);
      if (!out.includes(c)) out.push(c);
    }
    return out;
  };
  const teamDefs: [string, string | null, number, (string | null)[]][] = [
    ['Music', 'Yaw Appiah', 9, ['Keyboard', 'Keyboard', 'Drums', 'Drums', 'Singer', 'Singer', 'Singer', 'Singer', 'Singer']],
    ['Ushering', 'Grace Ofori', 6, []],
    ['Prayer', 'Esther Quaye', 5, []],
    ['Media', 'Emmanuel Tetteh', 5, ['Sound', 'Sound', 'Projection', 'Projection', 'Video coverage']],
    ['Announcements', 'Abena Asante', 3, []],
    ["Children's Ministry", 'Grace Ofori', 4, []],
  ];
  const teams = new Map<string, string[]>();
  for (const [dept, lead, n, titles] of teamDefs) {
    const people = takeTeam(n, lead);
    teams.set(dept, [lead!, ...people]);
    plan.teams.push({ department: dept, members: [{ name: lead!, role: 'leader', title: titles[0] ?? null }, ...people.map((p, i) => ({ name: p, role: 'member' as const, title: titles[i + 1] ?? titles[i] ?? null }))] });
  }

  // ---------- services: the last 30 Sundays and midweeks
  const lastSunday = addDays(today, -today.getUTCDay() - (today.getUTCDay() === 0 ? 7 : 0));
  const preachers = ['Daniel Owusu', 'Daniel Owusu', 'Daniel Owusu', 'Emmanuel Tetteh', 'Abena Asante'];
  for (let w = 0; w < 30; w++) {
    const d = addDays(lastSunday, -7 * w);
    const growth = 1 - w * 0.008;
    const men = round(int(24, 34) * growth, 1), women = round(int(32, 44) * growth, 1), children = round(int(16, 26) * growth, 1);
    const preacher = pick(preachers);
    const music = teams.get('Music')!;
    const ev: PlanEvent = {
      key: `demo:sun:${iso(d)}`, kind: 'sunday_service', title: 'Sunday service', date: iso(d), start: '07:30', end: '10:30',
      message_title: pick(MESSAGES), preacher, special_activities: w % 4 === 0 ? 'Holy communion' : w % 4 === 2 ? 'Tithe Sunday' : null,
      roles: [
        { role: 'Opening prayer', names: [pick(teams.get('Prayer')!)] },
        { role: 'Praise & worship', names: [pick(music.slice(5))] },
        { role: 'Announcer', names: [pick(teams.get('Announcements')!)] },
        { role: 'Lead usher', names: [pick(teams.get('Ushering')!)] },
        { role: 'Sound', names: [pick(teams.get('Media')!.slice(0, 3))] },
        { role: 'Preacher', names: [preacher] },
      ],
      attendance: { men, women, children, first_timers: int(0, 4), breakdown: {} },
    };
    plan.events.push(ev);
    const wd = addDays(d, -4);
    plan.events.push({
      key: `demo:mid:${iso(wd)}`, kind: 'midweek_service', title: 'Midweek service', date: iso(wd), start: '18:30', message_title: pick(MESSAGES), preacher: pick(preachers),
      roles: [{ role: 'Opening prayer', names: [pick(teams.get('Prayer')!)] }, { role: 'Preacher', names: [pick(preachers)] }],
      attendance: { men: int(9, 15), women: int(12, 20), children: 0, first_timers: 0, breakdown: {} },
    });
  }
  // a summit with registrations
  const summit = addDays(today, -int(40, 70));
  plan.events.push({
    key: 'demo:summit', kind: 'event', title: 'Flourish Youth Summit', date: iso(summit), start: '09:00', roles: [{ role: 'Preacher', names: ['Daniel Owusu'] }],
    attendees: plan.people.filter((_, i) => i % 3 === 0).slice(0, 34).map((p) => ({ name: `${p.first_name} ${p.last_name}`, phone: p.phone, person_key: p.key, registered: true, present: rand() < 0.8, answers: { member: p.status === 'member' ? 'Yes' : 'No' } })),
  });
  plan.found.push('30 weeks of services');

  // ---------- money
  plan.accounts.push(
    { key: 'demo:treasurer', name: 'Cash with Akosua', kind: 'cash', holder: 'Akosua Mensah', active: true },
    { key: 'demo:usher', name: 'Cash with Kwame', kind: 'cash', holder: 'Kwame Boateng', active: true },
    { key: 'demo:pastor', name: 'Cash with Rev. Owusu', kind: 'cash', holder: 'Daniel Owusu', active: true },
    { key: 'demo:momo', name: 'Church MoMo wallet', kind: 'cash', details: 'MTN Mobile Money', active: true },
    { key: 'demo:bank', name: 'Building fund (bank)', kind: 'bank', details: 'GCB savings account', active: true },
  );
  const tx: PlanTxn[] = plan.transactions;
  let n = 0;
  const T = (t: Omit<PlanTxn, 'key'>) => tx.push({ key: `demo:tx:${n++}`, ...t });
  const tithers = memberNames.filter(() => rand() < 0.5);
  const start = addDays(lastSunday, -7 * 51);
  T({ date: iso(addDays(start, -1)), kind: 'income', amount: 1850, category: 'Offering', account: 'demo:treasurer', description: 'Balance brought forward' });
  T({ date: iso(addDays(start, -1)), kind: 'income', amount: 12000, category: 'Project support', account: 'demo:bank', description: 'Building fund balance brought forward' });
  for (let w = 51; w >= 0; w--) {
    const sun = addDays(lastSunday, -7 * w);
    const d = iso(sun);
    const offering = round(int(380, 760), 0.5);
    T({ date: d, kind: 'income', amount: offering, category: 'Offering', account: 'demo:usher', description: 'Sunday service offering', notes: `Adults ${round(offering * 0.8, 0.5)}, children ${round(offering * 0.2, 0.5)}` });
    T({ date: iso(addDays(sun, -4)), kind: 'income', amount: round(int(60, 140), 0.5), category: 'Offering', account: 'demo:usher', description: 'Midweek service offering' });
    for (const t of tithers) if (rand() < (w % 4 === 1 ? 0.75 : 0.18)) T({ date: d, kind: 'income', amount: round(int(30, 400), 10), category: 'Tithe', account: 'demo:treasurer', person: t, description: `Tithe from ${t}` });
    if (rand() < 0.35) {
      const g = pick(memberNames);
      T({ date: d, kind: 'income', amount: round(int(50, 500), 10), category: 'Seed', account: 'demo:treasurer', person: g, description: `Seed from ${g}` });
    }
    if (rand() < 0.12) {
      const g = pick(memberNames);
      T({ date: d, kind: 'income', amount: round(int(100, 600), 10), category: 'Thanksgiving', account: 'demo:treasurer', person: g, description: `Thanksgiving offering from ${g}` });
    }
    // the usher hands the week's cash to the treasurer
    T({ date: iso(addDays(sun, 1)), kind: 'transfer', amount: offering, account: 'demo:usher', to_account: 'demo:treasurer', description: 'Sunday offering handed to the treasurer' });
    // weekly running costs
    T({ date: d, kind: 'expense', amount: round(int(25, 60), 5), category: 'Hospitality & food', account: 'demo:treasurer', description: 'Sachet water and refreshments' });
    T({ date: d, kind: 'expense', amount: 300, category: 'Motivation & allowances', account: 'demo:treasurer', description: 'Allowance for keyboardist and drummer' });
    if (w % 4 === 0) {
      T({ date: d, kind: 'expense', amount: round(int(250, 420), 10), category: 'Electricity & water', account: 'demo:treasurer', description: 'ECG prepaid units' });
      T({ date: d, kind: 'expense', amount: 1200, category: 'Rent', account: 'demo:treasurer', description: 'Monthly rent for the hall' });
      T({ date: d, kind: 'expense', amount: round(int(80, 150), 5), category: 'Communication & data', account: 'demo:treasurer', description: 'Data for live stream' });
      T({ date: d, kind: 'income', amount: round(int(200, 900), 10), category: 'Project support', account: 'demo:momo', description: 'Building fund contributions (MoMo)' });
    }
    if (w % 4 === 0 && w % 8 === 0) T({ date: d, kind: 'expense', amount: 90, category: 'Communion', account: 'demo:treasurer', description: 'Communion wine and wafers' });
    if (rand() < 0.15) T({ date: d, kind: 'expense', amount: round(int(60, 400), 10), category: pick(['Cleaning & sanitation', 'Transport', 'Maintenance & repairs', 'Printing & signage', "Children's ministry"]), account: 'demo:treasurer', description: pick(['Toilet rolls and soap', 'Transport for visiting minister', 'Repair of ceiling fan', 'Printing of programme outlines', 'Snacks for Sunday school']) });
    if (w % 13 === 6) T({ date: d, kind: 'transfer', amount: 2000, account: 'demo:treasurer', to_account: 'demo:bank', description: 'Deposit into the building fund' });
  }
  // the pastor paid for the building materials himself: the church owes him
  const build = addDays(today, -int(50, 80));
  T({ date: iso(build), kind: 'expense', amount: 8400, category: 'Church project', account: 'demo:pastor', person: 'Daniel Owusu', description: '20 bags of cement and iron rods for the new hall' });
  T({ date: iso(addDays(build, 9)), kind: 'expense', amount: 3600, category: 'Church project', account: 'demo:pastor', description: 'Mason and carpenter labour, week 1' });
  T({ date: iso(addDays(build, 30)), kind: 'transfer', amount: 2500, account: 'demo:treasurer', to_account: 'demo:pastor', description: 'Part repayment to Rev. Owusu for the building materials' });
  // a loan
  const loanDay = addDays(today, -int(100, 140));
  plan.loans.push({ key: 'demo:loan', lender: 'Emmanuel Tetteh', principal: 3000, taken_on: iso(loanDay), purpose: 'New speakers' });
  T({ date: iso(loanDay), kind: 'income', amount: 3000, category: 'Loan received', account: 'demo:treasurer', person: 'Emmanuel Tetteh', description: 'Loan from Emmanuel Tetteh', loan: 'demo:loan' });
  T({ date: iso(addDays(loanDay, 2)), kind: 'expense', amount: 5200, category: 'Equipment & instruments', account: 'demo:treasurer', description: 'Pair of active speakers and stands' });
  T({ date: iso(addDays(loanDay, 35)), kind: 'expense', amount: 1000, category: 'Loan repayment', account: 'demo:treasurer', person: 'Emmanuel Tetteh', description: 'Paid back to Emmanuel Tetteh', loan: 'demo:loan' });
  T({ date: iso(addDays(loanDay, 70)), kind: 'expense', amount: 1000, category: 'Loan repayment', account: 'demo:treasurer', person: 'Emmanuel Tetteh', description: 'Paid back to Emmanuel Tetteh', loan: 'demo:loan' });
  // two entries to check
  T({ date: iso(addDays(today, -9)), kind: 'expense', amount: 145, category: 'General expense', account: 'demo:treasurer', description: 'Bought items for the vestry', review: 'Check the category' });
  T({ date: iso(addDays(today, -16)), kind: 'income', amount: 200, category: 'Other income', account: 'demo:momo', description: 'MoMo transfer without a name', review: 'Who sent this?' });

  plan.gifts.push(
    { key: 'demo:gift1', date: iso(addDays(build, -5)), giver: pick(memberNames), item: 'Bags of cement', quantity: 10, value: 950 },
    { key: 'demo:gift2', date: iso(addDays(today, -25)), giver: pick(memberNames), item: 'Crates of soft drinks for the summit', quantity: 6, value: 540 },
  );
  plan.assets.push(
    { key: 'demo:a1', name: 'Keyboard', model: 'Yamaha PSR-E473', serial_no: 'DEMO-KB-001', acquired_on: '2021-03-14' },
    { key: 'demo:a2', name: 'Active speakers (pair)', model: 'JBL EON 715', serial_no: 'DEMO-SP-002', acquired_on: iso(addDays(loanDay, 2)) },
    { key: 'demo:a3', name: 'Projector', model: 'Epson EB-X51', serial_no: 'DEMO-PJ-003', acquired_on: '2023-08-20' },
  );
  plan.found.push(`${tx.length} money entries`);
  return plan;
}

export const DEMO_CELLS = [
  { name: 'Kasoa Cell', area: 'Kasoa', day: 3, time: '6:30pm' },
  { name: 'Gbawe Cell', area: 'Gbawe', day: 4, time: '7:00pm' },
];
