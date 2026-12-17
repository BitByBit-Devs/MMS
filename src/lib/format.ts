import { MONTHS, STATUSES } from '../../shared/model';

const nf = new Intl.NumberFormat('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf0 = new Intl.NumberFormat('en-GH', { maximumFractionDigits: 0 });
export const cedis = (n: number | string | null | undefined, opts: { sign?: boolean; whole?: boolean } = {}) => {
  const v = Number(n ?? 0);
  const s = (opts.whole ? nf0 : nf).format(Math.abs(v));
  return `${v < 0 ? '−' : opts.sign && v > 0 ? '+' : ''}GH₵${s}`;
};
export const count = (n: number) => nf0.format(n);

export const today = () => new Date().toISOString().slice(0, 10);
const toD = (d: string | Date) => (typeof d === 'string' ? new Date(d.length === 10 ? d + 'T12:00:00Z' : d) : d);
export const dateLong = (d: string | Date | null | undefined) => (d ? toD(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
export const dateShort = (d: string | Date | null | undefined) => (d ? toD(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
export const dayMonth = (d: string | Date | null | undefined) => (d ? toD(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '');
export const time = (d: string | Date | null | undefined) => (d ? toD(d).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }) : '');
export const dateTime = (d: string | Date | null | undefined) => (d ? new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
export const ago = (d: string | Date | null | undefined) => {
  if (!d) return '';
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} days ago`;
  return dateShort(d);
};
export const birthday = (d?: number | null, m?: number | null, y?: number | null) => (d && m ? `${d} ${MONTHS[m - 1]}${y ? ` ${y}` : ''}` : '');
export const statusLabel = (s: string) => STATUSES.find((x) => x.value === s)?.label ?? s;
export const statusTone = (s: string) => ({ member: 'green', new: 'gold', potential: 'blue', visitor: 'blue', contact: '', inactive: '', moved: '', deceased: '' } as Record<string, string>)[s] ?? '';
export const initials = (first?: string | null, last?: string | null) => `${(first ?? '').trim()[0] ?? ''}${(last ?? '').trim()[0] ?? ''}`.toUpperCase() || '?';
export const fullName = (p: { first_name?: string | null; last_name?: string | null } | null | undefined) => (p ? `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim() : '');
export const plural = (n: number, one: string, many = one + 's') => `${count(n)} ${n === 1 ? one : many}`;
