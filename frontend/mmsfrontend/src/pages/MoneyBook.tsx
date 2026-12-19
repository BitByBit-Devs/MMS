import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { ACCOUNT_KINDS } from '../../shared/model';
import { patch, post } from '../lib/api';
import { cedis, dateShort, today } from '../lib/format';
import { useAction, useGet } from '../lib/hooks';
import { useSession } from '../lib/session';
import { Badge, Empty, ErrorNote, Field, FormModal, Loading, Money, PageHead, PersonPicker, type PersonLite, Select, Tabs } from '../ui';
import { useLists } from './Entries';

export default function MoneyBook() {
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') ?? 'loans';
  return (
    <>
      <PageHead title="Loans, gifts and assets" sub="Money the church owes or is owed, gifts that weren’t cash, what the church owns, and how the books are set up." />
      <Tabs
        value={tab}
        onChange={(v) => setSp({ tab: v })}
        tabs={[
          { value: 'loans', label: 'Loans' },
          { value: 'gifts', label: 'Gifts in kind' },
          { value: 'assets', label: 'Assets' },
          { value: 'setup', label: 'Accounts and categories' },
        ]}
      />
      {tab === 'loans' && <Loans />}
      {tab === 'gifts' && <Gifts />}
      {tab === 'assets' && <Assets />}
      {tab === 'setup' && <Setup />}
    </>
  );
}

function Loans() {
  const { can } = useSession();
  const { data, error, loading, reload } = useGet<any>('/api/finance/loans');
  const [form, setForm] = useState(false);
  const [pay, setPay] = useState<any>(null);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  return (
    <>
      <div className="toolbar">
        <p className="muted" style={{ flex: 1 }}>
          When someone lends the church money. If a person simply paid for something from their own pocket, record it as an expense from their cash instead: it shows as owed to them.
        </p>
        {can('finance.approve') && (
          <button className="btn primary" onClick={() => setForm(true)}>
            <Plus /> New loan
          </button>
        )}
      </div>
      {data.loans.length === 0 ? (
        <div className="panel">
          <Empty title="No loans" />
        </div>
      ) : (
        <div className="stack">
          {data.loans.map((l: any) => (
            <div className="panel panel-pad" key={l.id}>
              <div className="row">
                <div style={{ flex: '1 1 240px' }}>
                  <h3>
                    {l.direction === 'borrowed' ? `Borrowed from ${l.party}` : `Lent to ${l.party}`} {l.outstanding <= 0.005 ? <Badge tone="green">Paid back</Badge> : <Badge tone="gold">{cedis(l.outstanding)} left</Badge>}
                  </h3>
                  <p className="small muted">
                    {cedis(l.principal)} on {dateShort(l.taken_on)}
                    {l.purpose && ` for ${l.purpose}`}
                  </p>
                </div>
                {can('finance.record') && l.outstanding > 0.005 && (
                  <button className="btn" onClick={() => setPay(l)}>
                    Record a repayment
                  </button>
                )}
              </div>
              {data.payments.filter((p: any) => p.loan_id === l.id).length > 0 && (
                <table className="t stack" style={{ marginTop: 10 }}>
                  <tbody>
                    {data.payments
                      .filter((p: any) => p.loan_id === l.id)
                      .map((p: any) => (
                        <tr key={p.id}>
                          <td className="nowrap">{dateShort(p.occurred_on)}</td>
                          <td className="m-lead">{p.kind === 'income' ? (l.direction === 'borrowed' ? 'Money received' : 'Repaid to the church') : l.direction === 'borrowed' ? 'Paid back' : 'Money lent'}</td>
                          <td className="muted">{p.account}</td>
                          <td className="r">
                            <Money v={p.amount} />
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              )}
            </div>
          ))}
        </div>
      )}
      {form && <LoanForm onClose={() => setForm(false)} onSaved={reload} />}
      {pay && <RepayForm loan={pay} onClose={() => setPay(null)} onSaved={reload} />}
    </>
  );
}

function LoanForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const lists = useLists();
  const [f, setF] = useState({ direction: 'borrowed', person: null as PersonLite | null, party_name: '', principal: '', taken_on: today(), purpose: '', account_id: '' });
  const { busy, run } = useAction();
  return (
    <FormModal
      title="New loan"
      onClose={onClose}
      busy={busy}
      onSubmit={() =>
        run(() => post('/api/finance/loans', { direction: f.direction, person_id: f.person?.id ?? null, party_name: f.person ? null : f.party_name || null, principal: Number(f.principal), taken_on: f.taken_on, purpose: f.purpose || null, account_id: f.account_id || null }), { ok: 'Loan saved' }).then(
          (r) => r && (onSaved(), onClose()),
        )
      }
    >
      <div className="form-grid">
        <Field label="Kind">
          <Select value={f.direction} onChange={(v) => setF({ ...f, direction: v })} options={[{ value: 'borrowed', label: 'The church borrowed' }, { value: 'lent', label: 'The church lent' }]} />
        </Field>
        <Field label={f.direction === 'borrowed' ? 'From' : 'To'}>
          <PersonPicker value={f.person} allowText onChange={(p, t) => setF({ ...f, person: p, party_name: t ?? '' })} />
        </Field>
        <Field label="Amount (GH₵)">
          <input className="input" type="number" step="0.01" min="0.01" value={f.principal} onChange={(e) => setF({ ...f, principal: e.target.value })} required />
        </Field>
        <Field label="Date">
          <input className="input" type="date" value={f.taken_on} onChange={(e) => setF({ ...f, taken_on: e.target.value })} />
        </Field>
        <Field label="For">
          <input className="input" value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} placeholder="e.g. Iron rods for the building" />
        </Field>
        <Field label={f.direction === 'borrowed' ? 'Money went to' : 'Money came from'} hint="Leave empty to record the loan only">
          <Select value={f.account_id} onChange={(v) => setF({ ...f, account_id: v })} placeholder="Don’t record the cash" options={lists.accounts.map((a: any) => ({ value: a.id, label: a.name }))} />
        </Field>
      </div>
    </FormModal>
  );
}

function RepayForm({ loan, onClose, onSaved }: { loan: any; onClose: () => void; onSaved: () => void }) {
  const lists = useLists();
  const [f, setF] = useState({ amount: String(loan.outstanding), occurred_on: today(), account_id: '', notes: '' });
  const { busy, run } = useAction();
  return (
    <FormModal
      title={`Repayment: ${loan.party}`}
      onClose={onClose}
      busy={busy}
      onSubmit={() => run(() => post(`/api/finance/loans/${loan.id}/payments`, { amount: Number(f.amount), occurred_on: f.occurred_on, account_id: f.account_id, notes: f.notes || null }), { ok: 'Saved' }).then((r) => r && (onSaved(), onClose()))}
    >
      <div className="form-grid">
        <Field label="Amount (GH₵)" hint={`${cedis(loan.outstanding)} still owed`}>
          <input className="input" type="number" step="0.01" min="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required />
        </Field>
        <Field label="Date">
          <input className="input" type="date" value={f.occurred_on} onChange={(e) => setF({ ...f, occurred_on: e.target.value })} />
        </Field>
        <Field label={loan.direction === 'borrowed' ? 'Paid from' : 'Received by'}>
          <Select value={f.account_id} onChange={(v) => setF({ ...f, account_id: v })} placeholder="Choose…" required options={lists.accounts.map((a: any) => ({ value: a.id, label: a.name }))} />
        </Field>
        <Field label="Note">
          <input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
      </div>
    </FormModal>
  );
}

function Gifts() {
  const { can } = useSession();
  const { data, error, loading, reload } = useGet<any>('/api/finance/in-kind');
  const [form, setForm] = useState<any>(null);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  return (
    <>
      <div className="toolbar">
        <p className="muted" style={{ flex: 1 }}>
          Cement, food, instruments… gifts that weren’t money. They show on the giver’s statement but don’t change the cash.
        </p>
        {can('finance.record') && (
          <button className="btn primary" onClick={() => setForm({})}>
            <Plus /> Record a gift
          </button>
        )}
      </div>
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th>Date</th>
              <th>Gift</th>
              <th>From</th>
              <th className="r">Worth about</th>
            </tr>
          </thead>
          <tbody>
            {data.gifts.length === 0 && (
              <tr>
                <td colSpan={4} className="muted">
                  None recorded.
                </td>
              </tr>
            )}
            {data.gifts.map((g: any) => (
              <tr key={g.id} className={can('finance.record') ? 'click' : ''} onClick={() => can('finance.record') && setForm(g)}>
                <td className="nowrap">{dateShort(g.given_on)}</td>
                <td>
                  {g.quantity ? `${g.quantity} × ` : ''}
                  {g.item}
                  {g.purpose && <span className="sub">{g.purpose}</span>}
                </td>
                <td>{g.giver ?? <span className="faint">Hidden</span>}</td>
                <td className="r">{g.estimated_value ? cedis(g.estimated_value) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {form && <GiftForm gift={form.id ? form : null} onClose={() => setForm(null)} onSaved={reload} />}
    </>
  );
}

function GiftForm({ gift, onClose, onSaved }: { gift: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    given_on: gift?.given_on ?? today(), person: gift?.person_id ? ({ id: gift.person_id, first_name: gift.giver, last_name: '' } as PersonLite) : null, giver_name: gift && !gift.person_id ? gift.giver ?? '' : '',
    item: gift?.item ?? '', quantity: gift?.quantity ? String(gift.quantity) : '', estimated_value: gift?.estimated_value ? String(gift.estimated_value) : '', purpose: gift?.purpose ?? '', notes: gift?.notes ?? '',
  });
  const { busy, run } = useAction();
  return (
    <FormModal
      title={gift ? 'Edit gift' : 'Record a gift in kind'}
      onClose={onClose}
      busy={busy}
      onSubmit={() =>
        run(
          () =>
            post('/api/finance/in-kind', {
              id: gift?.id, given_on: f.given_on, person_id: f.person?.id ?? null, giver_name: f.person ? null : f.giver_name || null, item: f.item, quantity: f.quantity ? Number(f.quantity) : null,
              estimated_value: f.estimated_value ? Number(f.estimated_value) : null, purpose: f.purpose || null, notes: f.notes || null,
            }),
          { ok: 'Saved' },
        ).then((r) => r && (onSaved(), onClose()))
      }
    >
      <div className="form-grid">
        <Field label="What">
          <input className="input" value={f.item} onChange={(e) => setF({ ...f, item: e.target.value })} required placeholder="Bags of cement" />
        </Field>
        <Field label="How many">
          <input className="input" type="number" min={0} value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} />
        </Field>
        <Field label="From">
          <PersonPicker value={f.person} allowText onChange={(p, t) => setF({ ...f, person: p, giver_name: t ?? '' })} />
        </Field>
        <Field label="Date">
          <input className="input" type="date" value={f.given_on} onChange={(e) => setF({ ...f, given_on: e.target.value })} />
        </Field>
        <Field label="Worth about (GH₵)">
          <input className="input" type="number" min={0} step="0.01" value={f.estimated_value} onChange={(e) => setF({ ...f, estimated_value: e.target.value })} />
        </Field>
        <Field label="For">
          <input className="input" value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} />
        </Field>
      </div>
    </FormModal>
  );
}

function Assets() {
  const { can } = useSession();
  const { data, error, loading, reload } = useGet<any>('/api/finance/assets');
  const [form, setForm] = useState<any>(null);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  return (
    <>
      <div className="toolbar">
        <p className="muted" style={{ flex: 1 }}>
          Instruments, speakers, chairs and other things the church owns, and who looks after them.
        </p>
        {can('finance.record') && (
          <button className="btn primary" onClick={() => setForm({})}>
            <Plus /> Add an asset
          </button>
        )}
      </div>
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th>Item</th>
              <th>Serial number</th>
              <th>Bought</th>
              <th>Condition</th>
              <th>Kept by</th>
              <th className="r">Cost</th>
            </tr>
          </thead>
          <tbody>
            {data.assets.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">
                  None recorded.
                </td>
              </tr>
            )}
            {data.assets.map((a: any) => (
              <tr key={a.id} className={can('finance.record') ? 'click' : ''} onClick={() => can('finance.record') && setForm(a)}>
                <td>
                  {a.name}
                  {a.model && <span className="sub">{a.model}</span>}
                  {a.disposed_on && <Badge>Gone since {dateShort(a.disposed_on)}</Badge>}
                </td>
                <td>{a.serial_no}</td>
                <td className="nowrap">{dateShort(a.acquired_on)}</td>
                <td>{a.condition}</td>
                <td>
                  {a.custodian}
                  {a.location && <span className="sub">{a.location}</span>}
                </td>
                <td className="r">{a.cost ? cedis(a.cost) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {form && <AssetForm asset={form.id ? form : null} onClose={() => setForm(null)} onSaved={reload} />}
    </>
  );
}

function AssetForm({ asset, onClose, onSaved }: { asset: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    name: asset?.name ?? '', model: asset?.model ?? '', serial_no: asset?.serial_no ?? '', acquired_on: asset?.acquired_on ?? '', cost: asset?.cost ? String(asset.cost) : '', condition: asset?.condition ?? 'good',
    location: asset?.location ?? '', custodian: asset?.custodian_id ? ({ id: asset.custodian_id, first_name: asset.custodian, last_name: '' } as PersonLite) : null, notes: asset?.notes ?? '', disposed_on: asset?.disposed_on ?? '',
  });
  const { busy, run } = useAction();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <FormModal
      title={asset ? `Edit ${asset.name}` : 'Add an asset'}
      onClose={onClose}
      busy={busy}
      onSubmit={() =>
        run(
          () =>
            post('/api/finance/assets', {
              id: asset?.id, name: f.name, model: f.model || null, serial_no: f.serial_no || null, acquired_on: f.acquired_on || null, cost: f.cost ? Number(f.cost) : null, condition: f.condition,
              location: f.location || null, custodian_id: f.custodian?.id ?? null, notes: f.notes || null, disposed_on: f.disposed_on || null,
            }),
          { ok: 'Saved' },
        ).then((r) => r && (onSaved(), onClose()))
      }
    >
      <div className="form-grid">
        <Field label="Item">
          <input className="input" value={f.name} onChange={set('name')} required />
        </Field>
        <Field label="Make and model">
          <input className="input" value={f.model} onChange={set('model')} />
        </Field>
        <Field label="Serial number">
          <input className="input" value={f.serial_no} onChange={set('serial_no')} />
        </Field>
        <Field label="Bought on">
          <input className="input" type="date" value={f.acquired_on} onChange={set('acquired_on')} />
        </Field>
        <Field label="Cost (GH₵)">
          <input className="input" type="number" step="0.01" value={f.cost} onChange={set('cost')} />
        </Field>
        <Field label="Condition">
          <Select value={f.condition} onChange={(v) => setF({ ...f, condition: v })} options={['new', 'good', 'fair', 'poor', 'broken'].map((c) => ({ value: c, label: c[0].toUpperCase() + c.slice(1) }))} />
        </Field>
        <Field label="Kept by">
          <PersonPicker value={f.custodian} onChange={(p) => setF({ ...f, custodian: p })} />
        </Field>
        <Field label="Where">
          <input className="input" value={f.location} onChange={set('location')} />
        </Field>
        <Field label="No longer owned since" hint="Sold, lost or thrown away">
          <input className="input" type="date" value={f.disposed_on} onChange={set('disposed_on')} />
        </Field>
      </div>
    </FormModal>
  );
}

function Setup() {
  const { can } = useSession();
  const acc = useGet<any>('/api/finance/accounts');
  const cats = useGet<any>('/api/finance/categories');
  const [account, setAccount] = useState<any>(null);
  const [cat, setCat] = useState<any>(null);
  const [fund, setFund] = useState('');
  const { run } = useAction();
  if (!acc.data || !cats.data) return <Loading />;
  const editable = can('finance.approve');
  return (
    <div className="grid two">
      <div className="panel">
        <div className="panel-title">
          <h2>Accounts</h2>
          {editable && (
            <button className="btn small" style={{ marginRight: 20 }} onClick={() => setAccount({})}>
              <Plus /> Add
            </button>
          )}
        </div>
        <p className="muted small" style={{ padding: '4px 20px' }}>
          Each person who holds church cash gets their own account, so you always know who has what.
        </p>
        <div className="list">
          {acc.data.accounts.map((a: any) => (
            <button key={a.id} className="li" style={{ background: 'none', border: 0, textAlign: 'left', width: '100%', cursor: editable ? 'pointer' : 'default' }} onClick={() => editable && setAccount(a)}>
              <div>
                <b>{a.name}</b> {!a.active && <Badge>Closed</Badge>}
                <div className="small muted">
                  {ACCOUNT_KINDS.find((k) => k.value === a.kind)?.label}
                  {a.holder_name && `, held by ${a.holder_name}`}
                </div>
              </div>
              <Money v={a.balance} />
            </button>
          ))}
        </div>
      </div>
      <div className="stack">
        <div className="panel">
          <div className="panel-title">
            <h2>Categories</h2>
            {editable && (
              <button className="btn small" style={{ marginRight: 20 }} onClick={() => setCat({ direction: 'expense' })}>
                <Plus /> Add
              </button>
            )}
          </div>
          {(['income', 'expense'] as const).map((d) => (
            <div key={d} style={{ padding: '8px 20px' }}>
              <b className="small">{d === 'income' ? 'Money in' : 'Money out'}</b>
              <div className="chips" style={{ marginTop: 6 }}>
                {cats.data.categories
                  .filter((c: any) => c.direction === d)
                  .map((c: any) => (
                    <button key={c.id} className="chip" style={{ opacity: c.active ? 1 : 0.5 }} onClick={() => editable && setCat(c)} title={c.is_giving ? 'Shows on giving statements' : undefined}>
                      {c.name}
                      {c.is_giving && ' ★'}
                    </button>
                  ))}
              </div>
            </div>
          ))}
          <p className="small muted" style={{ padding: '0 20px 14px' }}>★ counts as personal giving.</p>
        </div>
        <div className="panel panel-pad">
          <h2 style={{ marginBottom: 8 }}>Funds</h2>
          <p className="small muted">Money set aside for a purpose, like the building project. Pick a fund when recording.</p>
          <div className="chips" style={{ margin: '8px 0' }}>
            {cats.data.funds.map((f: any) => (
              <span key={f.id} className="chip">
                {f.name}
              </span>
            ))}
          </div>
          {editable && (
            <form className="row" onSubmit={(e) => (e.preventDefault(), run(() => post('/api/finance/funds', { name: fund }), { ok: 'Fund added' }).then(() => (setFund(''), cats.reload())))}>
              <input className="input" style={{ maxWidth: 240 }} value={fund} onChange={(e) => setFund(e.target.value)} placeholder="New fund" required />
              <button className="btn">Add</button>
            </form>
          )}
        </div>
      </div>
      {account && <AccountForm account={account.id ? account : null} onClose={() => setAccount(null)} onSaved={acc.reload} />}
      {cat && <CategoryForm cat={cat} onClose={() => setCat(null)} onSaved={cats.reload} />}
    </div>
  );
}

function AccountForm({ account, onClose, onSaved }: { account: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    name: account?.name ?? '', kind: account?.kind ?? 'cash', holder: account?.holder_id ? ({ id: account.holder_id, first_name: account.holder_name, last_name: '' } as PersonLite) : null, details: account?.details ?? '',
    opening_balance: account ? String(account.opening_balance) : '0', opening_date: account?.opening_date ?? today(), active: account?.active ?? true,
  });
  const { busy, run } = useAction();
  return (
    <FormModal
      title={account ? `Edit ${account.name}` : 'New account'}
      onClose={onClose}
      busy={busy}
      onSubmit={() =>
        run(() => {
          const body = { name: f.name, kind: f.kind, holder_id: f.holder?.id ?? null, details: f.details || null, opening_balance: Number(f.opening_balance) || 0, opening_date: f.opening_date || null, active: f.active };
          return account ? patch(`/api/finance/accounts/${account.id}`, body) : post('/api/finance/accounts', body);
        }, { ok: 'Saved' }).then((r) => r && (onSaved(), onClose()))
      }
    >
      <div className="form-grid">
        <Field label="Name">
          <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required placeholder="Cash with the treasurer" />
        </Field>
        <Field label="Kind">
          <Select value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={ACCOUNT_KINDS.map((k) => ({ value: k.value, label: k.label }))} />
        </Field>
        <Field label="Held by">
          <PersonPicker value={f.holder} onChange={(p) => setF({ ...f, holder: p })} />
        </Field>
        <Field label="Details" hint="Bank name, account or MoMo number">
          <input className="input" value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} />
        </Field>
        <Field label="Starting balance (GH₵)">
          <input className="input" type="number" step="0.01" value={f.opening_balance} onChange={(e) => setF({ ...f, opening_balance: e.target.value })} />
        </Field>
        <Field label="On">
          <input className="input" type="date" value={f.opening_date} onChange={(e) => setF({ ...f, opening_date: e.target.value })} />
        </Field>
        <label className="check wide">
          <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> In use
        </label>
      </div>
    </FormModal>
  );
}

function CategoryForm({ cat, onClose, onSaved }: { cat: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: cat.name ?? '', direction: cat.direction, group_name: cat.group_name ?? '', is_giving: cat.is_giving ?? false, active: cat.active ?? true });
  const { busy, run } = useAction();
  return (
    <FormModal
      title={cat.id ? `Edit ${cat.name}` : 'New category'}
      onClose={onClose}
      busy={busy}
      onSubmit={() => run(() => post('/api/finance/categories', { id: cat.id, ...f, group_name: f.group_name || null }), { ok: 'Saved' }).then((r) => r && (onSaved(), onClose()))}
    >
      <div className="form-grid">
        <Field label="Name">
          <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
        </Field>
        <Field label="Money">
          <Select value={f.direction} onChange={(v) => setF({ ...f, direction: v })} disabled={!!cat.id} options={[{ value: 'income', label: 'In' }, { value: 'expense', label: 'Out' }]} />
        </Field>
        <Field label="Group">
          <input className="input" value={f.group_name} onChange={(e) => setF({ ...f, group_name: e.target.value })} placeholder="Giving, Premises, Ministry…" />
        </Field>
        {f.direction === 'income' && (
          <label className="check">
            <input type="checkbox" checked={f.is_giving} onChange={(e) => setF({ ...f, is_giving: e.target.checked })} /> Personal giving (on statements)
          </label>
        )}
        <label className="check">
          <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> In use
        </label>
      </div>
    </FormModal>
  );
}
