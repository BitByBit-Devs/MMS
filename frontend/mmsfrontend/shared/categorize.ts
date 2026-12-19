/**
 * Guesses the category of a money entry from its description, with no AI needed.
 * Used by quick entry, the importer and as a fallback when the AI is not set up.
 * Rules are checked in order; the first match wins.
 */
type Rule = [RegExp, string];

const EXPENSE_RULES: Rule[] = [
  [/\b(loan|pay ?back|repay)/i, 'Loan repayment'],
  [/\b(bank charge|e-?levy|momo (charge|fee)|transfer fee|charges?)\b/i, 'Bank charges'],
  [/communion|wafer|\bwine\b|grape/i, 'Communion'],
  [/church project|project work|\bsite\b|iron rods?|\d+mm\b|wawa|bamboo|binding wire|carpent|concrete|consultancy|gallery|staircase|\bdeck\b|2x4|chisel|labou?r(ers)?\b|stones?\b|\bsand\b|form ?work|building materials|steel ?bend|blockwork|blocks?\b|cement|casting|pillar|mats? and pillars|welder|nails|\bwood\b|roofing|sand and stone|labou?r for/i, 'Church project'],
  [/\brent\b(?! of)|rent for|payment (of|for) rent/i, 'Rent'],
  [/\becg\b|electricity|prepaid|water\s+bill|gwcl/i, 'Electricity & water'],
  [/allowance|motivation|honorarium|keyboardist|drummer|soloist|songstress|\bpay(ment)? for (the )?(musician|instrumentalist)/i, 'Motivation & allowances'],
  [/child|kids?\b|kids'|children/i, "Children's ministry"],
  [/repair|fixing|replacing|installation|hiring of|renting of|partition|plumb|electrician|workmanship|maintenance|paint|servicing|mend/i, 'Maintenance & repairs'],
  [/\bfans?\b|curtain|bulbs?\b|lamp|light|toilet seat|table|chairs?\b|\block\b|padlock|door|signage|frame|rods?\b|carpet|clock|socket|switch|backdrop|decoration|tripod|stand\b|blinds|ceiling|wall ?paper|tiles?\b|mount\b|extension board|electricals|window/i, 'Fittings & fixtures'],
  [/tissue|toilet roll|t-?\s?roll|toilet brush|\bmob\b|\bmop\b|fumigat|weed|air fresh|refreshner|disposable|cups\b|saucer|soap|parazone|dustbin|bin liner|rubbish|waste|broom|duster|thinner|sand ?paper|mask|hand wash|detergent|cleaning|sanit/i, 'Cleaning & sanitation'],
  [/transport|fuel|\btaxi\b|uber|bolt\b|trotro|car hire|vehicle/i, 'Transport'],
  [/data\b|airtime|credit|bundle|internet|wi-?fi/i, 'Communication & data'],
  [/print|flyer|banner|\ba4\b|\brim\b|marker|poster|t-?shirt|lacoste|sticker/i, 'Printing & signage'],
  [/sachet water|bottled? water|water \(|\bfood\b|lunch|breakfast|supper|snack|drink|biscuit|provisions|chocolate|refreshment|\blaunch\b|foodstuff|\bgoat\b/i, 'Hospitality & food'],
  [/batter(y|ies)|charger|microphone|\bmics?\b|cable|speaker|mixer|keyboard|\bdrums?\b|cymbal|instrument|monitor|projector|guitar|\btv\b|television|hard drive|phone\b|sound card|transformer|software|laptop|computer|turbo ?net|router/i, 'Equipment & instruments'],
  [/support|welfare|school|hospital|medical|funeral|bereave|wedding gift|given to .* on visit|student/i, 'Welfare & support'],
  [/outreach|programme|program\b|summit|conference|crusade|mother'?s day|father'?s day|val'?s day|celebration|anniversary|his presence|retreat|christmas|bread-?breaking|get together|fellowship|training/i, 'Events & programmes'],
  [/consumable|olive oil|anointing oil/i, 'Consumables'],
];

const INCOME_RULES: Rule[] = [
  [/\bloan\b|borrow/i, 'Loan received'],
  [/thanks ?giving|thaksgiving/i, 'Thanksgiving'],
  [/special offering/i, 'Special offering'],
  [/offering|collection/i, 'Offering'],
  [/tithe/i, 'Tithe'],
  [/\bseed\b/i, 'Seed'],
  [/project|building|cement|blocks?\b/i, 'Project support'],
  [/donation|support|gift|refund/i, 'Donation'],
  [/ticket|registration|sales?\b|proceeds/i, 'Event income'],
];

/** The old spreadsheet's own categories, mapped to ours. Empty means "use the description". */
const SHEET_CATEGORIES: Record<string, { income?: string; expense?: string }> = {
  tithe: { income: 'Tithe' },
  offering: { income: 'Offering' },
  project: { income: 'Project support', expense: 'Church project' },
  seed: { income: 'Seed' },
  motivation: { expense: 'Motivation & allowances' },
  'fittings & fixtures': { expense: 'Fittings & fixtures' },
  support: { income: 'Donation', expense: 'Welfare & support' },
  "children's expense": { expense: "Children's ministry" },
  maintenance: { expense: 'Maintenance & repairs' },
};

export interface Guess {
  category: string;
  /** high: a clear rule matched; low: a fallback, worth a look */
  confidence: 'high' | 'low';
}

export function guessCategory(description: string, direction: 'income' | 'expense', sheetCategory?: string | null): Guess {
  const d = description ?? '';
  const sheet = sheetCategory?.trim().toLowerCase();
  const mapped = sheet ? SHEET_CATEGORIES[sheet]?.[direction] : undefined;
  // "Seed" in the old sheet also held thanksgiving and gifts in kind
  if (mapped && !(mapped === 'Seed' && /thanks ?giving|thaksgiving/i.test(d))) return { category: mapped, confidence: 'high' };
  if (direction === 'income' && /thanks ?giving|thaksgiving/i.test(d)) return { category: 'Thanksgiving', confidence: 'high' };
  for (const [re, cat] of direction === 'income' ? INCOME_RULES : EXPENSE_RULES) if (re.test(d)) return { category: cat, confidence: 'high' };
  if (sheet?.startsWith('consumable')) return { category: 'Consumables', confidence: 'high' };
  return { category: direction === 'income' ? 'Other income' : 'General expense', confidence: 'low' };
}

/** Pulls a giver's name out of "Seed from Ama Mensah", "Thanksgiving offering from Mr. & Mrs. Arthur (25th…)", "Seed (Celestine)". */
export function giverFromText(description: string): string | null {
  const d = description.replace(/\s+/g, ' ').trim();
  let m = d.match(/\b(?:from|by)\s+([A-Z][^()\d,]+?)(?:\s*\(|,|$|\s+for\b)/i);
  if (!m) m = d.match(/^(?:seed|tithe|thanks ?giving)(?: offering)?\s*\(([^)]+)\)/i);
  if (!m) m = d.match(/^(?:thanks ?giving|thaksgiving)\s+(?!offering)([A-Z][\w.&' -]+)$/i);
  const name = m?.[1]?.trim().replace(/\s+(and\s+)?family$/i, '').replace(/\s+and$/i, '').replace(/[.\s]+$/, '');
  if (!name || /^(anonymous|the church|church|members?)$/i.test(name)) return null;
  return name;
}

/** True when a ledger line is just someone's name (the old sheet recorded tithes this way). */
export function looksLikeName(description: string): boolean {
  // "Ama Mensah (January)", "Mr. and Mrs. Arthur (additional) for October"
  const d = description.replace(/\s+/g, ' ').trim().replace(/\s*\((additional|[a-z]+( to [a-z]+)?)\)(\s+for\s+[a-z]+)?$/i, '');
  if (!d || d.length > 50 || /\d/.test(d)) return false;
  if (/offering|seed|tithe|thanks|project|loan|support|balance|refund|withdraw|deposit|service|fund|bank|money|payment|sales?|church/i.test(d)) return false;
  const words = d.replace(/^(mr|mrs|ms|miss|dr|ps|pastor|rev|elder|deacon(ess)?|madam|maame|bro|sis)\.?\s+/i, '').split(/\s+/);
  return words.length >= 1 && words.length <= 5 && words.every((w) => /^[A-Z&][\w.'’&-]*$/i.test(w));
}
