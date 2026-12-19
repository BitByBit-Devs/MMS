import { Check, Download, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { METHODS } from '../../shared/model';
import { patch, post, qs } from '../lib/api';
import { cedis, dateShort, dateTime, today } from '../lib/format';
import { toast, useAction, useDebounced, useGet } from '../lib/hooks';
import { useSession } from '../lib/session';
import { Badge, Empty, ErrorNote, Field, FormModal, Loading, Modal, Money, Notice, PageHead, Pager, PersonPicker, type PersonLite, SearchBox, Select, Tabs } from '../ui';
import { VoiceButton } from '../ui/Voice';

const LIMIT = 100;

export default function Entries() {
  const { can } = useSession();
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState(sp.get('q') ?? '');
  const dq = useDebounced(q);
  const view = sp.get('view') ?? 'all';
  const page = Number(sp.get('page')) || 1;
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    if (k !== 'page') n.delete('page');
    setSp(n, { replace: true });
  };
  const year = new Date().getFullYear();
  const from = sp.get('from') ?? (view === 'all' ? `${year}-01-01` : '');
  const to = sp.get('to') ?? '';
  const path = `/api/finance/transactions${qs({
    q: dq, from, to, kind: sp.get('kind'), account: sp.get('account'), category: sp.get('category'),
    status: view === 'pending' ? 'pending' : view === 'void' ? 'void' : '', review: view === 'review' ? 1 : '', include_void: view === 'void' ? 1 : '', limit: LIMIT, page,
  })}`;
  const attention = view === 'attention';
  const { data, error, loading, reload } = useGet<any>(attention ? null : path);
  const pending = useGet<any>(attention ? '/api/finance/transactions?status=pending&limit=200' : null);
  const review = useGet<any>(attention ? '/api/finance/transactions?review=1&limit=300' : null);
  const lists = useLists();
  const [entry, setEntry] = useState<null | { kind: string; txn?: any }>(null);
  const [quick, setQuick] = useState(false);
  const [open, setOpen] = useState<any>(null);
  // the installed app's "Record money" shortcut opens /finance/entries?new=1
  useEffect(() => {
    if (sp.get('new') === '1' && can('finance.record')) {
      setEntry({ kind: 'income' });
      sp.delete('new');
      setSp(sp, { replace: true });
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const reloadAll = () => (attention ? (pending.reload(), review.reload()) : reload());
  const rows: any[] = attention ? [...(pending.data?.transactions ?? []), ...(review.data?.transactions ?? []).filter((t: any) => t.status !== 'pending')] : data?.transactions ?? [];
  return (
    <>
      <PageHead
        title="Entries"
        sub="Every amount that came in, went out or moved between people. Mistakes are voided, never deleted."
        actions={
          <>
            {can('finance.view', 'giving.view') && (
              <a className="btn" href="/api/admin/export/transactions" download>
                <Download /> Download
              </a>
            )}
            {can('finance.record') && (
              <>
                <button className="btn" onClick={() => setQuick(true)}>
                  <Sparkles /> Quick entry
                </button>
                <button className="btn primary" onClick={() => setEntry({ kind: 'income' })}>
                  <Plus /> Record money
                </button>
              </>
            )}
          </>
        }
      />
      <Tabs
        value={view}
        onChange={(v) => setSp(v === 'all' ? {} : { view: v })}
        tabs={[
          { value: 'all', label: 'All entries' },
          { value: 'attention', label: 'Needs attention' },
          { value: 'void', label: 'Voided' },
        ]}
      />
      {!attention && (
        <div className="toolbar">
          <SearchBox value={q} onChange={(v) => (setQ(v), set('q', v))} placeholder="Description, name or TX number" />
          <input className="input" type="date" style={{ width: 160 }} value={from} onChange={(e) => set('from', e.target.value)} aria-label="From" />
          <input className="input" type="date" style={{ width: 160 }} value={to} onChange={(e) => set('to', e.target.value)} aria-label="To" />
          <Select aria-label="Kind" value={sp.get('kind') ?? ''} onChange={(v) => set('kind', v)} placeholder="In and out" options={[{ value: 'income', label: 'Money in' }, { value: 'expense', label: 'Money out' }, { value: 'transfer', label: 'Handed over' }]} />
          <Select aria-label="Account" value={sp.get('account') ?? ''} onChange={(v) => set('account', v)} placeholder="Every account" options={lists.accounts.map((a: any) => ({ value: a.id, label: a.name }))} />
          <Select aria-label="Category" value={sp.get('category') ?? ''} onChange={(v) => set('category', v)} placeholder="Every category" options={lists.categories.map((c: any) => ({ value: c.id, label: `${c.name}${c.direction === 'income' ? ' (in)' : ' (out)'}` }))} />
        </div>
      )}
      {attention && (
        <p className="muted" style={{ marginBottom: 12 }}>
          Expenses waiting for a second person to approve, and entries marked to check: usually a guessed category from the old records. Open one to fix it; saving clears the mark.
        </p>
      )}
      {error && <ErrorNote error={error} retry={reload} />}
      {(attention ? pending.loading || review.loading : loading) && !rows.length ? (
        <Loading />
      ) : rows.length === 0 ? (
        <div className="panel">
          <Empty title={attention ? 'Nothing needs attention' : 'No entries match'} />
        </div>
      ) : (
        <>
          {!attention && data && (
            <div className="row small" style={{ marginBottom: 8, gap: 18 }}>
              <span>
                In: <Money v={data.sums.income} />
              </span>
              <span>
                Out: <Money v={data.sums.expense} />
              </span>
              <span className="muted">{data.total} entries</span>
            </div>
          )}
          <div className="table-wrap">
            <table className="t stack">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>What</th>
                  <th>Category</th>
                  <th>Account</th>
                  <th className="r">Amount</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id} className={`click${t.status === 'void' ? ' void' : ''}`} onClick={() => setOpen(t)}>
                    <td className="nowrap">
                      {dateShort(t.occurred_on)}
                      <span className="sub">TX-{t.txn_no}</span>
                    </td>
                    <td className="m-lead">
                      {t.description || t.category}
                      <span className="sub">
                        {t.person_name ?? t.party_name ?? ''}
                        {t.event_title ? ` (${t.event_title})` : ''}
                      </span>
                      {t.status === 'pending' && <Badge tone="gold">Waiting for approval</Badge>} {t.needs_review && <Badge tone="gold">Check</Badge>}
                    </td>
                    <td>{t.kind === 'transfer' ? <span className="muted">Handed over</span> : t.category}</td>
                    <td>
                      {t.account}
                      {t.to_account && <span className="sub">to {t.to_account}</span>}
                    </td>
                    <td className="r">{t.kind === 'transfer' ? <span className="num muted">{cedis(t.amount * t.fx_rate)}</span> : <Money v={t.kind === 'income' ? t.amount * t.fx_rate : -t.amount * t.fx_rate} sign />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!attention && data && <Pager page={page} total={data.total} limit={LIMIT} onPage={(p) => set('page', String(p))} />}
        </>
      )}
      {entry && <EntryForm kind={entry.kind} txn={entry.txn} onClose={() => setEntry(null)} onSaved={reloadAll} />}
      {quick && <QuickEntry onClose={() => setQuick(false)} onSaved={reloadAll} />}
      {open && (
        <EntryDetail
          t={open}
          onClose={() => setOpen(null)}
          onEdit={() => (setEntry({ kind: open.kind, txn: open }), setOpen(null))}
          onChanged={() => (setOpen(null), reloadAll())}
        />
      )}
    </>
  );
}

export function useLists() {
  const c = useGet<any>('/api/finance/categories');
  const a = useGet<any>('/api/finance/accounts');
  return {
    categories: (c.data?.categories ?? []).filter((x: any) => x.active),
    funds: c.data?.funds ?? [],
    accounts: (a.data?.accounts ?? []).filter((x: any) => x.active),
    ready: !!c.data && !!a.data,
  };
}

function EntryDetail({ t, onClose, onEdit, onChanged }: { t: any; onClose: () => void; onEdit: () => void; onChanged: () => void }) {
  const { can, me } = useSession();
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const { busy, run } = useAction();
  const editable = t.status !== 'void' && (can('finance.approve') || (t.status === 'pending' && t.created_by_name === me?.user.display_name));
  return (
    <Modal
      title={`TX-${t.txn_no}`}
      onClose={onClose}
      foot={
        <>
          {t.status !== 'void' && can('finance.approve') && !voiding && (
            <button className="btn danger" onClick={() => setVoiding(true)}>
              <Trash2 /> Void
            </button>
          )}
          <span className="spacer" />
          {t.needs_review && editable && (
            <button className="btn" disabled={busy} onClick={() => run(() => patch(`/api/finance/transactions/${t.id}`, { needs_review: false }), { ok: 'Marked as checked' }).then(onChanged)}>
              <Check /> It’s right
            </button>
          )}
          {t.status === 'pending' && can('finance.approve') && (
            <button className="btn primary" disabled={busy} onClick={() => run(() => post(`/api/finance/transactions/${t.id}/approve`), { ok: 'Approved' }).then((r) => r && onChanged())}>
              Approve
            </button>
          )}
          {editable && (
            <button className="btn primary" onClick={onEdit}>
              Edit
            </button>
          )}
        </>
      }
    >
      <dl className="kv">
        <dt>Date</dt>
        <dd>{dateShort(t.occurred_on)}</dd>
        <dt>Amount</dt>
        <dd>
          <b>{t.currency !== 'GHS' ? `${t.currency} ${t.amount} (${cedis(t.amount * t.fx_rate)})` : cedis(t.amount)}</b> {t.kind === 'income' ? 'came in' : t.kind === 'expense' ? 'went out' : 'handed over'}
        </dd>
        {t.kind !== 'transfer' && (
          <>
            <dt>Category</dt>
            <dd>{t.category}</dd>
          </>
        )}
        <dt>{t.kind === 'transfer' ? 'From' : 'Account'}</dt>
        <dd>{t.account}</dd>
        {t.to_account && (
          <>
            <dt>To</dt>
            <dd>{t.to_account}</dd>
          </>
        )}
        {(t.person_name || t.party_name) && (
          <>
            <dt>{t.kind === 'income' ? 'Given by' : 'Paid to'}</dt>
            <dd>{t.person_name ?? t.party_name}</dd>
          </>
        )}
        <dt>Description</dt>
        <dd>{t.description || '—'}</dd>
        {t.method && (
          <>
            <dt>Paid by</dt>
            <dd>{METHODS.find((m) => m.value === t.method)?.label ?? t.method}</dd>
          </>
        )}
        {t.reference && (
          <>
            <dt>Reference</dt>
            <dd>{t.reference}</dd>
          </>
        )}
        {t.event_title && (
          <>
            <dt>Event</dt>
            <dd>{t.event_title}</dd>
          </>
        )}
        {t.fund && (
          <>
            <dt>Fund</dt>
            <dd>{t.fund}</dd>
          </>
        )}
        {t.notes && (
          <>
            <dt>Notes</dt>
            <dd>{t.notes}</dd>
          </>
        )}
        <dt>Recorded</dt>
        <dd>
          {t.created_by_name ?? (t.source === 'import' ? 'Imported from the old records' : '—')}, {dateTime(t.created_at)}
          {t.approved_by_name && t.approved_by_name !== t.created_by_name && `. Approved by ${t.approved_by_name}`}
        </dd>
        {t.status === 'void' && (
          <>
            <dt>Voided</dt>
            <dd className="neg">{t.void_reason}</dd>
          </>
        )}
      </dl>
      {voiding && (
        <form
          className="stack"
          style={{ marginTop: 16 }}
          onSubmit={(e) => {
            e.preventDefault();
            run(() => post(`/api/finance/transactions/${t.id}/void`, { reason }), { ok: 'Voided' }).then((r) => r && onChanged());
          }}
        >
          <Notice kind="warn">Voiding keeps the entry for the record but stops it counting. Say why.</Notice>
          <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Entered twice" required autoFocus />
          <button className="btn danger" disabled={busy} style={{ justifySelf: 'start' }}>
            Void this entry
          </button>
        </form>
      )}
    </Modal>
  );
}

/** Record income, an expense, or money handed from one person to another. */
export function EntryForm({ kind: initialKind, txn, onClose, onSaved }: { kind: string; txn?: any; onClose: () => void; onSaved: () => void }) {
  const { can } = useSession();
  const lists = useLists();
  const events = useGet<any>(`/api/events?from=${new Date(Date.now() - 45 * 864e5).toISOString().slice(0, 10)}&to=${today()}`);
  const [kind, setKind] = useState(txn?.kind ?? initialKind);
  const [f, setF] = useState({
    occurred_on: txn?.occurred_on ?? today(), amount: txn ? String(txn.amount) : '', currency: txn?.currency ?? 'GHS', fx_rate: txn ? String(txn.fx_rate) : '1', category_id: txn?.category_id ?? '',
    account_id: txn?.account_id ?? '', to_account_id: txn?.to_account_id ?? '', person: txn?.person_id ? ({ id: txn.person_id, first_name: txn.person_name, last_name: '' } as PersonLite) : null,
    party_name: txn?.party_name ?? '', description: txn?.description ?? '', method: txn?.method ?? 'cash', reference: txn?.reference ?? '', event_id: txn?.event_id ?? '', fund_id: txn?.fund_id ?? '', notes: txn?.notes ?? '',
  });
  const [more, setMore] = useState(!!(txn && (txn.currency !== 'GHS' || txn.reference || txn.fund_id || txn.notes)));
  const { busy, run } = useAction();
  useEffect(() => {
    if (!f.account_id && lists.accounts.length) {
      const cash = lists.accounts.find((a: any) => a.kind === 'cash' && a.balance >= 0) ?? lists.accounts[0];
      setF((x) => ({ ...x, account_id: cash.id }));
    }
  }, [lists.accounts.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const cats = lists.categories.filter((c: any) => c.direction === kind);
  const cat = cats.find((c: any) => c.id === f.category_id);
  const giving = kind === 'income' && cat?.is_giving;
  const submit = () =>
    run(async () => {
      const body = {
        occurred_on: f.occurred_on, kind, amount: Number(f.amount), currency: f.currency || 'GHS', fx_rate: Number(f.fx_rate) || 1, category_id: kind === 'transfer' ? null : f.category_id || null,
        account_id: f.account_id, to_account_id: kind === 'transfer' ? f.to_account_id || null : null, person_id: f.person?.id ?? null, party_name: f.person ? null : f.party_name || null,
        description: f.description, method: f.method || null, reference: f.reference || null, event_id: f.event_id || null, fund_id: f.fund_id || null, notes: f.notes || null,
      };
      const r = txn ? await patch(`/api/finance/transactions/${txn.id}`, { ...body, needs_review: false }) : await post<{ pending: boolean }>('/api/finance/transactions', body);
      onSaved();
      onClose();
      return r;
    }).then((r: any) => r && toast(r.pending ? 'Saved. It needs approval because of its size.' : 'Saved'));
  if (!lists.ready) return <Modal title="Record money" onClose={onClose}><Loading /></Modal>;
  return (
    <FormModal title={txn ? `Edit TX-${txn.txn_no}` : 'Record money'} onClose={onClose} onSubmit={submit} busy={busy} wide>
      {!txn && (
        <Tabs
          value={kind}
          onChange={(k) => (setKind(k), setF({ ...f, category_id: '' }))}
          tabs={[
            { value: 'income', label: 'Money in' },
            { value: 'expense', label: 'Money out' },
            { value: 'transfer', label: 'Handed over' },
          ]}
        />
      )}
      <div className="form-grid">
        <Field label="Date">
          <input className="input" type="date" value={f.occurred_on} onChange={(e) => setF({ ...f, occurred_on: e.target.value })} required max={today()} />
        </Field>
        <Field label={`Amount (${f.currency})`}>
          <input className="input" type="number" step="0.01" min="0.01" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required autoFocus />
        </Field>
        {kind !== 'transfer' && (
          <Field label="Category">
            <select className="input" value={f.category_id} onChange={(e) => setF({ ...f, category_id: e.target.value })} required>
              <option value="">Choose…</option>
              {[...new Set(cats.map((c: any) => c.group_name ?? ''))].map((g) => (
                <optgroup key={String(g)} label={String(g) || 'Other'}>
                  {cats
                    .filter((c: any) => (c.group_name ?? '') === g)
                    .map((c: any) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </Field>
        )}
        <Field label={kind === 'transfer' ? 'From' : kind === 'income' ? 'Received by' : 'Paid from'} hint={kind === 'expense' ? 'If someone paid from their own pocket, choose their cash: the church will owe them.' : undefined}>
          <Select value={f.account_id} onChange={(v) => setF({ ...f, account_id: v })} options={lists.accounts.map((a: any) => ({ value: a.id, label: `${a.name}${a.kind !== 'memo' && can('finance.view') ? ` (${cedis(a.balance)})` : ''}` }))} required />
        </Field>
        {kind === 'transfer' && (
          <Field label="To">
            <Select value={f.to_account_id} onChange={(v) => setF({ ...f, to_account_id: v })} placeholder="Choose…" options={lists.accounts.filter((a: any) => a.id !== f.account_id).map((a: any) => ({ value: a.id, label: a.name }))} required />
          </Field>
        )}
        {kind !== 'transfer' && (
          <Field label={kind === 'income' ? (giving ? 'Given by' : 'From (optional)') : 'Paid to (optional)'} hint={giving ? 'Pick the member so it shows on their giving statement' : undefined}>
            <PersonPicker value={f.person} allowText onChange={(p, t) => setF({ ...f, person: p, party_name: t ?? (p ? '' : f.party_name) })} placeholder={f.party_name || 'Type a name'} />
          </Field>
        )}
        <Field label="Description" wide={kind === 'transfer'}>
          <input className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder={kind === 'income' ? 'Sunday service offering' : kind === 'expense' ? 'What was bought or paid for' : 'Why it was handed over'} />
        </Field>
        <Field label="How">
          <Select value={f.method} onChange={(v) => setF({ ...f, method: v })} options={METHODS.map((m) => ({ value: m.value, label: m.label }))} />
        </Field>
        <Field label="For a service or event">
          <Select value={f.event_id} onChange={(v) => setF({ ...f, event_id: v })} placeholder="None" options={(events.data?.events ?? []).map((e: any) => ({ value: e.id, label: `${e.title}, ${dateShort(e.starts_at)}` }))} />
        </Field>
        {!more ? (
          <button type="button" className="linkish wide" style={{ justifySelf: 'start' }} onClick={() => setMore(true)}>
            More: other currency, receipt number, fund, notes
          </button>
        ) : (
          <>
            <Field label="Currency">
              <Select value={f.currency} onChange={(v) => setF({ ...f, currency: v, fx_rate: v === 'GHS' ? '1' : f.fx_rate })} options={['GHS', 'USD', 'GBP', 'EUR'].map((c) => ({ value: c, label: c }))} />
            </Field>
            {f.currency !== 'GHS' && (
              <Field label={`Cedis per ${f.currency}`} hint={f.amount ? `= ${cedis(Number(f.amount) * Number(f.fx_rate))}` : undefined}>
                <input className="input" type="number" step="0.0001" value={f.fx_rate} onChange={(e) => setF({ ...f, fx_rate: e.target.value })} />
              </Field>
            )}
            <Field label="Receipt or reference number">
              <input className="input" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />
            </Field>
            <Field label="Fund">
              <Select value={f.fund_id} onChange={(v) => setF({ ...f, fund_id: v })} placeholder="General" options={lists.funds.map((x: any) => ({ value: x.id, label: x.name }))} />
            </Field>
            <Field label="Notes" wide>
              <textarea className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
            </Field>
          </>
        )}
      </div>
    </FormModal>
  );
}

/** Paste or say the week's money; check the lines; save them together. */
export function QuickEntry({ onClose, onSaved, initialText, initialDate }: { onClose: () => void; onSaved: () => void; initialText?: string; initialDate?: string }) {
  const lists = useLists();
  const ai = useGet<any>('/api/ai/status');
  const [text, setText] = useState(initialText ?? '');
  const [date, setDate] = useState(initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) ? initialDate : today());
  const [account, setAccount] = useState('');
  const [drafts, setDrafts] = useState<any[] | null>(null);
  const [usedAi, setUsedAi] = useState(false);
  const { busy, run } = useAction();
  const read = () =>
    run(() => post<any>('/api/ai/quick-entry', { text, date, account_id: account || null })).then((r) => {
      if (r) {
        setDrafts(r.drafts.map((d: any) => ({ ...d, keep: true })));
        setUsedAi(r.usedAi);
      }
    });
  const save = () =>
    run(
      () =>
        post('/api/finance/transactions/batch', {
          transactions: drafts!
            .filter((d) => d.keep)
            .map((d) => ({
              occurred_on: d.occurred_on, kind: d.kind, amount: Number(d.amount), currency: 'GHS', fx_rate: 1, category_id: d.kind === 'transfer' ? null : d.category_id, account_id: d.account_id,
              to_account_id: d.kind === 'transfer' ? d.to_account_id : null, person_id: d.person_id, party_name: d.person_id ? null : d.party_name, description: d.description, method: d.method,
            })),
        }),
      { ok: 'Saved' },
    ).then((r) => r && (onSaved(), onClose()));
  const upd = (i: number, p: any) => setDrafts(drafts!.map((d, j) => (j === i ? { ...d, ...p } : d)));
  const incomplete = !!drafts?.some((d) => d.keep && (!d.account_id || !(Number(d.amount) > 0) || (d.kind === 'transfer' ? !d.to_account_id : !d.category_id)));
  return (
    <Modal
      title="Quick entry"
      wide
      onClose={onClose}
      foot={
        drafts ? (
          <>
            <button className="btn" onClick={() => setDrafts(null)}>
              Back
            </button>
            <span className="spacer" />
            {incomplete && <span className="small muted">Choose the account and category on every ticked line</span>}
            <button className="btn primary" disabled={busy || !drafts.some((d) => d.keep) || incomplete} onClick={save}>
              Save {drafts.filter((d) => d.keep).length} entries
            </button>
          </>
        ) : (
          <>
            <span className="spacer" />
            <button className="btn primary" disabled={busy || text.trim().length < 3} onClick={read}>
              <Sparkles /> Read it
            </button>
          </>
        )
      }
    >
      {!drafts ? (
        <div className="stack">
          <p className="muted">
            Type or paste the money as you would in a notebook, one item per line. For example:
            <br />
            <span className="small">Sunday offering 520, tithe Ama Mensah 200, seed from Kofi 50, bought sachet water 25, Kofi gave Ama 300</span>
          </p>
          <textarea className="input" rows={7} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
          <div className="row">
            {ai.data?.voice && <VoiceButton onText={(t) => setText((x) => (x ? x + '\n' : '') + t)} />}
            <Field label="Date">
              <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Field label="Whose cash, unless said otherwise">
              <Select value={account} onChange={setAccount} placeholder="Choose…" options={lists.accounts.map((a: any) => ({ value: a.id, label: a.name }))} />
            </Field>
          </div>
          {!ai.data?.chat && <p className="small muted">The AI helper isn’t set up, so simple rules are used: one amount per line.</p>}
        </div>
      ) : (
        <div className="stack">
          <p className="small muted">{usedAi ? 'Read by the AI helper.' : 'Read with simple rules.'} Check each line; nothing is saved until you press Save.</p>
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th></th>
                  <th>Kind</th>
                  <th>Amount</th>
                  <th>Category</th>
                  <th>Account</th>
                  <th>Who / description</th>
                </tr>
              </thead>
              <tbody>
                {drafts.map((d, i) => (
                  <tr key={i}>
                    <td>
                      <input type="checkbox" checked={d.keep} onChange={(e) => upd(i, { keep: e.target.checked })} aria-label="Keep" />
                    </td>
                    <td>
                      <Select aria-label="Kind" value={d.kind} onChange={(v) => upd(i, { kind: v, category_id: null })} options={[{ value: 'income', label: 'In' }, { value: 'expense', label: 'Out' }, { value: 'transfer', label: 'Handed over' }]} />
                    </td>
                    <td>
                      <input className="input" style={{ width: 100 }} type="number" step="0.01" value={d.amount} onChange={(e) => upd(i, { amount: e.target.value })} aria-label="Amount" />
                    </td>
                    <td>
                      {d.kind === 'transfer' ? (
                        <Select aria-label="To" value={d.to_account_id ?? ''} onChange={(v) => upd(i, { to_account_id: v })} placeholder="To…" options={lists.accounts.map((a: any) => ({ value: a.id, label: a.name }))} />
                      ) : (
                        <Select aria-label="Category" value={d.category_id ?? ''} onChange={(v) => upd(i, { category_id: v })} placeholder="Choose…" options={lists.categories.filter((c: any) => c.direction === d.kind).map((c: any) => ({ value: c.id, label: c.name }))} />
                      )}
                    </td>
                    <td>
                      <Select aria-label="Account" value={d.account_id ?? ''} onChange={(v) => upd(i, { account_id: v })} placeholder="Choose…" options={lists.accounts.map((a: any) => ({ value: a.id, label: a.name }))} />
                    </td>
                    <td>
                      <input className="input" value={d.description} onChange={(e) => upd(i, { description: e.target.value })} aria-label="Description" />
                      <span className="sub">{d.person_name ? `Linked to ${d.person_name}` : d.party_name ?? ''}</span>
                      {d.check.map((c: string) => (
                        <Badge key={c} tone="gold">
                          {c}
                        </Badge>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Modal>
  );
}
