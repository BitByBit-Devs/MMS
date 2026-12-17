import { ArrowLeftRight, Calculator, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { MONTHS } from '../../shared/model';
import { post, qs } from '../lib/api';
import { cedis, dateShort, today } from '../lib/format';
import { useAction, useGet } from '../lib/hooks';
import { useSession } from '../lib/session';
import { BarChart, MONEY_SERIES, RankBars } from '../ui/charts';
import { ErrorNote, Field, FormModal, Loading, Money, Notice, PageHead, Select } from '../ui';
import { EntryForm } from './Entries';

/** The cash each person holds. Negative means they paid out of their own pocket: the church owes them. */
export function Holders({ holders, total }: { holders: { id: string; name: string; holder: string | null; balance: number }[]; total?: number }) {
  return (
    <div className="holders">
      {holders.map((h) => {
        const owed = h.balance < 0;
        const who = h.holder?.split(' ')[0] ?? h.name.replace(/^Cash with /, '');
        return (
          <div className={`holder${owed ? ' owed' : ''}`} key={h.id}>
            <div className="who">{owed ? `The church owes ${who}` : h.name}</div>
            <div className="amt">
              <small>GH₵</small>
              {cedis(Math.abs(h.balance)).replace(/^−?GH₵/, '')}
            </div>
            <div className="note">{owed ? `${who} paid more than they received` : 'in hand'}</div>
          </div>
        );
      })}
      {total != null && (
        <div className="holder total">
          <div className="who">All accounts together</div>
          <div className="amt">
            {total < 0 && '−'}
            <small>GH₵</small>
            {cedis(Math.abs(total)).replace(/^GH₵/, '')}
          </div>
          <div className="note">{total < 0 ? 'more is owed to people than is held' : 'cash, bank and mobile money'}</div>
        </div>
      )}
    </div>
  );
}

export default function Finance() {
  const { can } = useSession();
  const year = new Date().getFullYear();
  const [range, setRange] = useState('year');
  const r =
    range === 'month'
      ? { from: today().slice(0, 8) + '01', to: today() }
      : range === 'last'
        ? { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` }
        : { from: `${year}-01-01`, to: today() };
  const { data, error, loading, reload } = useGet<any>(`/api/finance/summary${qs(r)}`);
  const [entry, setEntry] = useState<null | 'income' | 'expense' | 'transfer'>(null);
  const [count, setCount] = useState(false);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  const real = data.accounts.filter((a: any) => a.active && a.kind !== 'memo');
  const cash = real.filter((a: any) => a.kind === 'cash');
  const others = real.filter((a: any) => a.kind !== 'cash');
  const income = data.byCategory.filter((c: any) => c.kind === 'income');
  const expense = data.byCategory.filter((c: any) => c.kind === 'expense');
  const tin = income.reduce((s: number, c: any) => s + c.total, 0), tout = expense.reduce((s: number, c: any) => s + c.total, 0);
  return (
    <>
      <PageHead
        title="Finance"
        sub="Where the church’s money is, what came in and what went out."
        actions={
          <>
            {can('finance.approve') && (
              <button className="btn" onClick={() => setCount(true)}>
                <Calculator /> Count cash
              </button>
            )}
            {can('finance.record') && (
              <>
                <button className="btn" onClick={() => setEntry('transfer')}>
                  <ArrowLeftRight /> Hand over money
                </button>
                <button className="btn primary" onClick={() => setEntry('income')}>
                  <Plus /> Record money
                </button>
              </>
            )}
          </>
        }
      />
      {(data.pending > 0 || data.needsReview > 0) && (
        <div style={{ marginBottom: 16 }}>
          <Notice kind="warn">
            {data.pending > 0 && `${data.pending} ${data.pending === 1 ? 'expense is' : 'expenses are'} waiting for approval. `}
            {data.needsReview > 0 && `${data.needsReview} ${data.needsReview === 1 ? 'entry needs' : 'entries need'} checking (mostly from the old records). `}
            <Link to="/finance/entries?view=attention">Open them</Link>
          </Notice>
        </div>
      )}
      <Holders holders={cash.map((a: any) => ({ id: a.id, name: a.name, holder: a.holder_name, balance: a.balance }))} total={data.cashPosition} />
      {others.length > 0 && (
        <div className="row small muted" style={{ marginTop: 10, gap: 18 }}>
          {others.map((a: any) => (
            <span key={a.id}>
              {a.name}: <Money v={a.balance} />
            </span>
          ))}
        </div>
      )}

      <div className="toolbar section">
        <h2 style={{ flex: 1 }}>Money in and out</h2>
        <Select aria-label="Period" value={range} onChange={setRange} options={[{ value: 'month', label: 'This month' }, { value: 'year', label: `This year (${year})` }, { value: 'last', label: `Last year (${year - 1})` }]} />
      </div>
      <div className="figures" style={{ marginBottom: 18 }}>
        <div className="figure">
          <b>{cedis(tin, { whole: true })}</b>
          <span>came in</span>
        </div>
        <div className="figure">
          <b>{cedis(tout, { whole: true })}</b>
          <span>went out</span>
        </div>
        <div className="figure">
          <b className={tin - tout < 0 ? 'neg' : ''}>{cedis(tin - tout, { whole: true, sign: true })}</b>
          <span>difference</span>
        </div>
      </div>
      {data.byMonth.length > 1 && (
        <div className="panel panel-pad" style={{ marginBottom: 18 }}>
          <BarChart mode="grouped" money series={MONEY_SERIES} data={data.byMonth.map((m: any) => ({ label: MONTHS[Number(m.month.slice(5)) - 1].slice(0, 3), title: `${MONTHS[Number(m.month.slice(5)) - 1]} ${m.month.slice(0, 4)}`, values: { income: m.income, expense: m.expense } }))} />
        </div>
      )}
      <div className="grid two">
        <div className="panel panel-pad">
          <h2 style={{ marginBottom: 12 }}>Where it came from</h2>
          <RankBars rows={income.map((c: any) => ({ label: c.category, value: c.total, sub: `${c.n} entries` }))} max={Math.max(tin ? income[0]?.total ?? 1 : 1, expense[0]?.total ?? 1)} />
        </div>
        <div className="panel panel-pad">
          <h2 style={{ marginBottom: 12 }}>What it was spent on</h2>
          <RankBars out rows={expense.map((c: any) => ({ label: c.category, value: c.total, sub: `${c.n} entries` }))} max={Math.max(income[0]?.total ?? 1, expense[0]?.total ?? 1)} />
        </div>
      </div>
      {data.loans.length > 0 && (
        <div className="panel section">
          <div className="panel-title">
            <h2>Money owed</h2>
            <Link to="/finance/book" className="small" style={{ paddingRight: 20 }}>
              Loans
            </Link>
          </div>
          <div className="table-wrap" style={{ marginTop: 8 }}>
            <table className="t">
              <tbody>
                {data.loans.map((l: any) => (
                  <tr key={l.id}>
                    <td>{l.direction === 'borrowed' ? `Borrowed from ${l.party}` : `Lent to ${l.party}`}</td>
                    <td className="muted">{dateShort(l.taken_on)}</td>
                    <td className="r">
                      <Money v={l.outstanding} /> <span className="muted small">of {cedis(l.principal)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {entry && <EntryForm kind={entry} onClose={() => setEntry(null)} onSaved={reload} />}
      {count && <CountForm accounts={real} onClose={() => setCount(false)} onSaved={reload} />}
    </>
  );
}

function CountForm({ accounts, onClose, onSaved }: { accounts: any[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ account: accounts[0]?.id ?? '', counted: '', on: today(), note: '' });
  const acc = accounts.find((a) => a.id === f.account);
  const diff = f.counted === '' || !acc ? null : Number(f.counted) - acc.balance;
  const { busy, run } = useAction();
  return (
    <FormModal
      title="Count the cash"
      submit="Save count"
      onClose={onClose}
      busy={busy}
      onSubmit={() =>
        run(() => post(`/api/finance/accounts/${f.account}/count`, { counted: Number(f.counted), on: f.on, note: f.note || null }), { ok: 'Count saved' }).then((r) => r && (onSaved(), onClose()))
      }
    >
      <div className="form-grid">
        <Field label="Whose cash, or which account">
          <Select value={f.account} onChange={(v) => setF({ ...f, account: v })} options={accounts.map((a) => ({ value: a.id, label: a.name }))} />
        </Field>
        <Field label="Date">
          <input className="input" type="date" value={f.on} onChange={(e) => setF({ ...f, on: e.target.value })} />
        </Field>
        <Field label="Amount counted (GH₵)" hint={acc ? `The records say ${cedis(acc.balance)}` : undefined}>
          <input className="input" type="number" step="0.01" value={f.counted} onChange={(e) => setF({ ...f, counted: e.target.value })} required />
        </Field>
        <Field label="Note">
          <input className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        </Field>
        {diff != null && (
          <div className="wide">
            {Math.abs(diff) < 0.005 ? (
              <Notice kind="ok">It matches the records.</Notice>
            ) : (
              <Notice kind="warn">
                {cedis(Math.abs(diff))} {diff > 0 ? 'more' : 'less'} than the records. Saving adds an adjustment entry so the books match the cash, and it’s marked in the activity log.
              </Notice>
            )}
          </div>
        )}
      </div>
    </FormModal>
  );
}
