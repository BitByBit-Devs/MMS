import { Printer, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { MONTHS } from '../../shared/model';
import { post, put } from '../lib/api';
import { cedis, dateShort, today } from '../lib/format';
import { useAction, useGet } from '../lib/hooks';
import { useSession } from '../lib/session';
import { BarChart, MONEY_SERIES } from '../ui/charts';
import { Empty, ErrorNote, FormModal, Loading, Money, Notice, PageHead, PersonPicker, type PersonLite, SearchBox, Select, Tabs } from '../ui';

export default function Reports() {
  const { can } = useSession();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') ?? 'year';
  return (
    <>
      <PageHead title="Reports and giving" sub="The year by category and month, giving by person, statements, and a written monthly summary." />
      <Tabs
        value={tab}
        onChange={(v) => setSp({ tab: v })}
        tabs={[
          { value: 'year', label: 'Year by category' },
          { value: 'giving', label: 'Giving by person', hidden: !can('giving.view') },
          { value: 'statement', label: 'Giving statement', hidden: !can('giving.view') },
          { value: 'summary', label: 'Monthly summary' },
        ]}
      />
      {tab === 'year' && <YearReport />}
      {tab === 'giving' && <Giving onOpen={(id) => setSp({ tab: 'statement', person: id })} />}
      {tab === 'statement' && <Statement personId={sp.get('person')} />}
      {tab === 'summary' && <Summary />}
    </>
  );
}

function YearReport() {
  const { can } = useSession();
  const [year, setYear] = useState(new Date().getFullYear());
  const { data, error, loading, reload } = useGet<any>(`/api/finance/report?year=${year}`);
  const [budget, setBudget] = useState(false);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  const cats = new Map<string, { id: string; name: string; kind: string; months: number[]; total: number }>();
  for (const r of data.rows) {
    const c = cats.get(r.category_id) ?? { id: r.category_id, name: r.category, kind: r.kind, months: Array(12).fill(0), total: 0 };
    c.months[r.month - 1] += r.total;
    c.total += r.total;
    cats.set(r.category_id, c);
  }
  const budgets = new Map<string, number>(data.budgets.map((b: any) => [b.category_id, b.amount]));
  const list = [...cats.values()].sort((a, b) => b.total - a.total);
  const section = (kind: string) => list.filter((c) => c.kind === kind);
  const monthTotals = (kind: string) => Array.from({ length: 12 }, (_, i) => section(kind).reduce((s, c) => s + c.months[i], 0));
  const inM = monthTotals('income'), outM = monthTotals('expense');
  const lastMonth = year === new Date().getFullYear() ? new Date().getMonth() + 1 : 12;
  const years = data.years.length ? data.years : [year];
  const block = (kind: string, label: string) => (
    <>
      <tr>
        <td colSpan={15} style={{ background: '#fafbf8' }}>
          <b>{label}</b>
        </td>
      </tr>
      {section(kind).map((c) => (
        <tr key={c.id}>
          <td className="nowrap">{c.name}</td>
          {c.months.slice(0, lastMonth).map((v, i) => (
            <td key={i} className="r small">
              {v ? cedis(v, { whole: true }).replace('GH₵', '') : ''}
            </td>
          ))}
          <td className="r">
            <b>{cedis(c.total, { whole: true })}</b>
          </td>
          <td className="r small muted">{budgets.get(c.id) ? `${Math.round((c.total / budgets.get(c.id)!) * 100)}% of ${cedis(budgets.get(c.id)!, { whole: true })}` : ''}</td>
        </tr>
      ))}
      <tr>
        <td>
          <b>Total</b>
        </td>
        {(kind === 'income' ? inM : outM).slice(0, lastMonth).map((v, i) => (
          <td key={i} className="r small">
            <b>{v ? cedis(v, { whole: true }).replace('GH₵', '') : ''}</b>
          </td>
        ))}
        <td className="r">
          <b>{cedis((kind === 'income' ? inM : outM).reduce((s, v) => s + v, 0), { whole: true })}</b>
        </td>
        <td></td>
      </tr>
    </>
  );
  return (
    <>
      <div className="toolbar">
        <Select aria-label="Year" value={String(year)} onChange={(v) => setYear(Number(v))} options={years.map((y: number) => ({ value: String(y), label: String(y) }))} />
        <span className="spacer" />
        {can('finance.approve') && (
          <button className="btn" onClick={() => setBudget(true)}>
            Set {year} budget
          </button>
        )}
        <button className="btn" onClick={() => window.print()}>
          <Printer /> Print
        </button>
      </div>
      {list.length === 0 ? (
        <div className="panel">
          <Empty title={`Nothing recorded in ${year}`} />
        </div>
      ) : (
        <>
          <div className="panel panel-pad" style={{ marginBottom: 16 }}>
            <BarChart mode="grouped" money series={MONEY_SERIES} data={inM.slice(0, lastMonth).map((v, i) => ({ label: MONTHS[i].slice(0, 3), title: `${MONTHS[i]} ${year}`, values: { income: v, expense: outM[i] } }))} />
          </div>
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th>Category</th>
                  {MONTHS.slice(0, lastMonth).map((m) => (
                    <th key={m} className="r">
                      {m.slice(0, 3)}
                    </th>
                  ))}
                  <th className="r">Year</th>
                  <th className="r">Budget</th>
                </tr>
              </thead>
              <tbody>
                {block('income', 'Money in')}
                {block('expense', 'Money out')}
              </tbody>
            </table>
          </div>
          <p className="small muted" style={{ marginTop: 8 }}>
            Amounts in GH₵. Money handed between people isn’t counted, and neither are the old giving records kept only for statements.
          </p>
        </>
      )}
      {budget && <BudgetForm year={year} current={budgets} onClose={() => setBudget(false)} onSaved={reload} />}
    </>
  );
}

function BudgetForm({ year, current, onClose, onSaved }: { year: number; current: Map<string, number>; onClose: () => void; onSaved: () => void }) {
  const cats = useGet<any>('/api/finance/categories');
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries([...current.entries()].map(([k, v]) => [k, String(v)])));
  const { busy, run } = useAction();
  return (
    <FormModal
      title={`${year} budget`}
      onClose={onClose}
      busy={busy}
      onSubmit={() => run(() => put('/api/finance/budgets', { year, budgets: Object.entries(vals).filter(([, v]) => Number(v) > 0).map(([category_id, v]) => ({ category_id, amount: Number(v) })) }), { ok: 'Budget saved' }).then((r) => r && (onSaved(), onClose()))}
    >
      <p className="muted small" style={{ marginBottom: 10 }}>
        The amount you expect for the whole year. Leave empty for no budget.
      </p>
      {(cats.data?.categories ?? [])
        .filter((c: any) => c.active)
        .map((c: any) => (
          <div className="row" key={c.id} style={{ marginBottom: 6 }}>
            <span style={{ flex: 1 }}>
              {c.name} <span className="faint small">{c.direction === 'income' ? 'in' : 'out'}</span>
            </span>
            <input className="input" style={{ width: 140 }} type="number" min={0} value={vals[c.id] ?? ''} onChange={(e) => setVals({ ...vals, [c.id]: e.target.value })} aria-label={c.name} />
          </div>
        ))}
    </FormModal>
  );
}

function Giving({ onOpen }: { onOpen: (id: string) => void }) {
  const [year, setYear] = useState(new Date().getFullYear());
  const [q, setQ] = useState('');
  const { data, error, loading, reload } = useGet<any>(`/api/finance/giving?year=${year}`);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  const people = new Map<string, { id: string | null; name: string; total: number; cats: Record<string, number>; months: number; last: string }>();
  for (const r of data.rows) {
    const k = r.person_id ?? `name:${r.name}`;
    const p = people.get(k) ?? { id: r.person_id, name: r.name, total: 0, cats: {} as Record<string, number>, months: 0, last: '' };
    p.total += r.total;
    p.cats[r.category] = (p.cats[r.category] ?? 0) + r.total;
    p.months = Math.max(p.months, r.months);
    if (r.last_given > p.last) p.last = r.last_given;
    people.set(k, p);
  }
  const cats = [...new Set(data.rows.map((r: any) => r.category))] as string[];
  const list = [...people.values()].filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase())).sort((a, b) => b.total - a.total);
  return (
    <>
      <div className="toolbar">
        <Select aria-label="Year" value={String(year)} onChange={(v) => setYear(Number(v))} options={Array.from({ length: 8 }, (_, i) => String(new Date().getFullYear() - i)).map((y) => ({ value: y, label: y }))} />
        <SearchBox value={q} onChange={setQ} placeholder="Find a giver" />
      </div>
      <Notice>Giving is private. Only people with the giving permission see this page, and every statement opened is recorded in the activity log.</Notice>
      <div className="table-wrap" style={{ marginTop: 12 }}>
        <table className="t">
          <thead>
            <tr>
              <th>Name</th>
              {cats.map((c) => (
                <th key={c} className="r">
                  {c}
                </th>
              ))}
              <th className="r">Total</th>
              <th className="r">Months</th>
              <th>Last</th>
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id ?? p.name} className={p.id ? 'click' : ''} onClick={() => p.id && onOpen(p.id)}>
                <td>{p.id ? <a>{p.name}</a> : <span className="muted">{p.name}</span>}</td>
                {cats.map((c) => (
                  <td key={c} className="r">
                    {p.cats[c] ? cedis(p.cats[c]) : ''}
                  </td>
                ))}
                <td className="r">
                  <b>{cedis(p.total)}</b>
                </td>
                <td className="r">{p.months}</td>
                <td className="nowrap">{dateShort(p.last)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Statement({ personId }: { personId: string | null }) {
  const [person, setPerson] = useState<PersonLite | null>(personId ? { id: personId, first_name: '', last_name: '' } : null);
  const [year, setYear] = useState(new Date().getFullYear());
  const { data, error, loading } = useGet<any>(person ? `/api/finance/giving/${person.id}?year=${year}` : null);
  const church = useGet<any>('/api/settings');
  const c = church.data?.settings?.church ?? {};
  return (
    <>
      <div className="toolbar">
        <div style={{ minWidth: 260 }}>
          <PersonPicker value={person && person.first_name ? person : data ? { id: data.person.id, first_name: data.person.first_name, last_name: data.person.last_name } : person} onChange={setPerson} placeholder="Whose statement?" />
        </div>
        <Select aria-label="Year" value={String(year)} onChange={(v) => setYear(Number(v))} options={Array.from({ length: 8 }, (_, i) => String(new Date().getFullYear() - i)).map((y) => ({ value: y, label: y }))} />
        <span className="spacer" />
        {data && (
          <button className="btn" onClick={() => window.print()}>
            <Printer /> Print
          </button>
        )}
      </div>
      {error && <ErrorNote error={error} />}
      {!person && <p className="muted">Pick a person to see what they gave in a year, ready to print or send.</p>}
      {loading && <Loading />}
      {data && (
        <div className="panel panel-pad" style={{ maxWidth: 760 }}>
          <div className="row between" style={{ alignItems: 'flex-start' }}>
            <div>
              <h2>{c.name}</h2>
              <p className="muted small">{[c.address, c.phone, c.email].filter(Boolean).join(' · ')}</p>
            </div>
            <img src="/logo.png" alt="" style={{ width: 56 }} />
          </div>
          <h3 style={{ marginTop: 20 }}>
            Giving statement for {data.person.first_name} {data.person.last_name}, {year}
          </h3>
          {data.person.member_no && <p className="small muted">Member {data.person.member_no}</p>}
          <table className="t" style={{ marginTop: 12 }}>
            <thead>
              <tr>
                <th>Date</th>
                <th>Kind</th>
                <th>Note</th>
                <th className="r">Amount</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.length === 0 && (
                <tr>
                  <td colSpan={4} className="muted">
                    Nothing recorded for {year}.
                  </td>
                </tr>
              )}
              {data.rows.map((r: any) => (
                <tr key={r.txn_no}>
                  <td className="nowrap">{dateShort(r.occurred_on)}</td>
                  <td>{r.category}</td>
                  <td className="muted small">{r.currency !== 'GHS' ? `${r.currency} ${r.amount}` : ''}</td>
                  <td className="r">
                    <Money v={r.amount_ghs} />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={3}>Total</td>
                <td className="r">
                  <Money v={data.rows.reduce((s: number, r: any) => s + r.amount_ghs, 0)} />
                </td>
              </tr>
            </tfoot>
          </table>
          {data.inKind.length > 0 && (
            <>
              <h3 style={{ marginTop: 18 }}>Gifts in kind</h3>
              <table className="t">
                <tbody>
                  {data.inKind.map((g: any, i: number) => (
                    <tr key={i}>
                      <td>{dateShort(g.given_on)}</td>
                      <td>
                        {g.quantity ? `${g.quantity} × ` : ''}
                        {g.item}
                      </td>
                      <td className="r">{g.estimated_value ? `about ${cedis(g.estimated_value)}` : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          <p className="small muted" style={{ marginTop: 18 }}>
            Thank you for your faithful giving. Printed {dateShort(today())}.
          </p>
        </div>
      )}
    </>
  );
}

function Summary() {
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const [month, setMonth] = useState(`${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`);
  const [res, setRes] = useState<any>(null);
  const { busy, run } = useAction();
  const f = res?.facts;
  return (
    <>
      <div className="toolbar">
        <input className="input" type="month" style={{ width: 180 }} value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" />
        <button className="btn primary" disabled={busy} onClick={() => run(() => post('/api/ai/summary', { month })).then((r) => r && setRes(r))}>
          <Sparkles /> Write the summary
        </button>
      </div>
      {res && (
        <div className="grid two">
          <div className="panel panel-pad">
            <h2 style={{ marginBottom: 10 }}>{f.month}</h2>
            {res.text ? <p style={{ whiteSpace: 'pre-wrap' }}>{res.text}</p> : <p className="muted">The AI helper isn’t set up or is busy, so here are the numbers only.</p>}
            {res.text && (
              <button className="btn small" style={{ marginTop: 12 }} onClick={() => navigator.clipboard.writeText(res.text)}>
                Copy
              </button>
            )}
          </div>
          <div className="panel panel-pad">
            <h2 style={{ marginBottom: 10 }}>The numbers</h2>
            {f.money && (
              <table className="t">
                <tbody>
                  {f.money.map((m: any) => (
                    <tr key={m.kind + m.category}>
                      <td>{m.category}</td>
                      <td className="r">
                        <Money v={m.kind === 'income' ? m.total : -m.total} sign />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {f.services && <p style={{ marginTop: 12 }}>{f.services.filter((s: any) => s.men != null).length} services counted.</p>}
            {f.people && (
              <p>
                {f.people.new_visitors} new visitors, {f.people.joined} joined, {f.people.new_contacts} new contacts.
              </p>
            )}
          </div>
        </div>
      )}
    </>
  );
}
