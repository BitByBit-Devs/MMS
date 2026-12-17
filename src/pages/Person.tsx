import { Archive, CheckCircle2, Circle, GitMerge, Pencil, Plus, Trash2, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { INTERACTION_KINDS } from '../../shared/model';
import { del, patch, post, put } from '../lib/api';
import { ago, birthday, dateLong, dateShort, dateTime, statusLabel, today } from '../lib/format';
import { useAction, useGet } from '../lib/hooks';
import { useSession } from '../lib/session';
import { Avatar, Badge, Empty, ErrorNote, Field, FormModal, Loading, Money, PageHead, PersonPicker, type PersonLite, Select, Status, Tabs, useConfirm } from '../ui';
import { PersonForm } from './People';

export default function Person() {
  const { id } = useParams();
  const { can } = useSession();
  const nav = useNavigate();
  const { data, error, loading, reload } = useGet<any>(`/api/people/${id}`);
  const [tab, setTab] = useState<'overview' | 'notes' | 'service' | 'giving' | 'history'>('overview');
  const [edit, setEdit] = useState(false);
  const [groups, setGroups] = useState(false);
  const [note, setNote] = useState<null | { kind: string }>(null);
  const [merge, setMerge] = useState(false);
  const { run } = useAction();
  const confirm = useConfirm();
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  const { person: p, departments, positions, cell, family, interactions, served, attended, giving, history, aliases } = data;
  const open = interactions.filter((i: any) => i.due_on && !i.done_at);
  const archive = async () => {
    if (!(await confirm.ask(`Archive ${p.first_name}?`, 'They disappear from lists but nothing is deleted. You can restore them from People → filters.', 'Archive'))) return;
    await run(() => post(`/api/people/${p.id}/archive`, { archived: !p.archived_at }), { ok: p.archived_at ? 'Restored' : 'Archived' });
    reload();
  };
  const kv: [string, React.ReactNode][] = [
    ['Member number', p.member_no],
    ['Phone', [p.phone, p.phone2].filter(Boolean).join(', ')],
    ['Email', p.email],
    ['Lives at', p.address],
    ['Digital address', p.digital_address],
    ['Birthday', birthday(p.birth_day, p.birth_month, p.birth_year)],
    ['Gender', p.gender ? p.gender[0].toUpperCase() + p.gender.slice(1) : null],
    ['Marital status', p.marital_status],
    ['Work or school', p.occupation],
    ['First visit', dateShort(p.first_visit_on)],
    ['Joined', dateShort(p.joined_on)],
    ['Baptised', dateShort(p.baptized_on)],
    ['How they came', p.how_joined],
    ['Emergency contact', [p.emergency_name, p.emergency_phone].filter(Boolean).join(', ')],
    ['Also written as', aliases.join(', ')],
  ];
  return (
    <>
      <PageHead
        back={{ to: '/people', label: 'People' }}
        title={
          <span className="row" style={{ gap: 14 }}>
            <Avatar first={p.first_name} last={p.last_name} lg />
            <span>
              {p.title ? `${p.title} ` : ''}
              {p.first_name} {p.last_name}
              {p.preferred_name && <span className="muted" style={{ fontSize: 18 }}> ({p.preferred_name})</span>}
            </span>
          </span>
        }
        sub={
          <span className="row" style={{ gap: 8 }}>
            <Status s={p.status} />
            {p.labels?.map((l: string) => (
              <Badge key={l} tone={l === 'Check details' ? 'gold' : undefined}>
                {l}
              </Badge>
            ))}
            {p.archived_at && <Badge tone="red">Archived</Badge>}
            {data.login && <Badge tone="blue">Can sign in as {data.login.username}</Badge>}
          </span>
        }
        actions={
          <>
            {can('people.edit') && (
              <button className="btn" onClick={() => setNote({ kind: 'note' })}>
                <Plus /> Note or follow-up
              </button>
            )}
            {can('people.edit') && (
              <button className="btn primary" onClick={() => setEdit(true)}>
                <Pencil /> Edit
              </button>
            )}
          </>
        }
      />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'overview', label: 'Overview' },
          { value: 'notes', label: 'Notes and follow-ups', count: interactions.length },
          { value: 'service', label: 'Serving and attendance', count: served.length + attended.length },
          { value: 'giving', label: 'Giving', hidden: !giving },
          { value: 'history', label: 'Changes', hidden: !history },
        ]}
      />
      {tab === 'overview' && (
        <div className="grid two">
          <div className="panel panel-pad">
            <h2 style={{ marginBottom: 12 }}>Details</h2>
            <dl className="kv">
              {kv
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <div key={k} style={{ display: 'contents' }}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              {Object.entries(p.custom ?? {})
                .filter(([, v]) => v != null && v !== '')
                .map(([k, v]) => (
                  <div key={k} style={{ display: 'contents' }}>
                    <dt>{k.replace(/_/g, ' ')}</dt>
                    <dd>{typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v)}</dd>
                  </div>
                ))}
            </dl>
            {p.notes && <p style={{ marginTop: 14, whiteSpace: 'pre-wrap' }}>{p.notes}</p>}
            {!can('people.contact') && <p className="small muted" style={{ marginTop: 12 }}>Phone numbers, addresses and birthdays are hidden for your role.</p>}
            {can('people.edit') && <AliasForm personId={p.id} onSaved={reload} />}
          </div>
          <div className="stack">
            <div className="panel panel-pad">
              <div className="section-head">
                <h2>Groups</h2>
                {can('groups.manage') && (
                  <button className="btn small" onClick={() => setGroups(true)}>
                    <Users /> Change
                  </button>
                )}
              </div>
              {departments.length === 0 && positions.length === 0 && !cell && <p className="muted">Not in any department or cell yet.</p>}
              <div className="stack" style={{ gap: 8 }}>
                {positions.length > 0 && (
                  <div className="chips">
                    {positions.map((x: any) => (
                      <Badge key={x.id} tone="gold">
                        {x.name}
                      </Badge>
                    ))}
                  </div>
                )}
                {departments.map((d: any) => (
                  <div key={d.id} className="row">
                    <Link to={`/departments/${d.id}`}>{d.name}</Link>
                    {d.role !== 'member' && <Badge tone="green">{d.role === 'leader' ? 'Leader' : 'Assistant'}</Badge>}
                    {d.title && <span className="muted small">{d.title}</span>}
                  </div>
                ))}
                {cell && (
                  <div className="row">
                    Cell: <Link to={`/cells/${cell.id}`}>{cell.name}</Link> {cell.is_leader && <Badge tone="green">Leader</Badge>}
                  </div>
                )}
              </div>
            </div>
            {open.length > 0 && (
              <div className="panel panel-pad">
                <h2 style={{ marginBottom: 10 }}>To do</h2>
                <NoteList items={open} reload={reload} />
              </div>
            )}
            {family.length > 0 && (
              <div className="panel panel-pad">
                <h2 style={{ marginBottom: 10 }}>Family</h2>
                {family.map((m: any) => (
                  <div key={m.id} className="row">
                    <Link to={`/people/${m.id}`}>
                      {m.first_name} {m.last_name}
                    </Link>
                    <span className="muted small">{m.family_role}</span>
                  </div>
                ))}
              </div>
            )}
            {can('people.delete') && (
              <div className="row">
                <button className="btn small" onClick={archive}>
                  <Archive /> {p.archived_at ? 'Restore' : 'Archive'}
                </button>
                <button className="btn small" onClick={() => setMerge(true)}>
                  <GitMerge /> Merge a duplicate
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      {tab === 'notes' && (
        <div className="panel panel-pad">
          {interactions.length === 0 ? (
            <Empty title="No notes yet" action={can('people.edit') ? <button className="btn primary" onClick={() => setNote({ kind: 'note' })}>Add a note</button> : undefined}>
              Record visits, calls, prayer requests and follow-ups here.
            </Empty>
          ) : (
            <NoteList items={interactions} reload={reload} />
          )}
        </div>
      )}
      {tab === 'service' && (
        <div className="grid two">
          <div className="panel">
            <div className="panel-title">
              <h2>Duties at services</h2>
            </div>
            <div className="list" style={{ marginTop: 8 }}>
              {served.length === 0 && <p className="muted">No duties recorded.</p>}
              {served.map((s: any, i: number) => (
                <Link key={i} className="li" to={`/services/${s.id}`}>
                  <div>{s.role}</div>
                  <span className="muted small">{dateShort(s.starts_at)}</span>
                </Link>
              ))}
            </div>
          </div>
          <div className="panel">
            <div className="panel-title">
              <h2>Events</h2>
            </div>
            <div className="list" style={{ marginTop: 8 }}>
              {attended.length === 0 && <p className="muted">No event sign-ups or check-ins.</p>}
              {attended.map((s: any, i: number) => (
                <Link key={i} className="li" to={`/services/${s.id}`}>
                  <div>{s.title}</div>
                  {s.present ? <Badge tone="green">Came</Badge> : <Badge>Registered</Badge>}
                  <span className="muted small">{dateShort(s.starts_at)}</span>
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}
      {tab === 'giving' && giving && (
        <div className="grid two">
          <div className="panel">
            <div className="panel-title">
              <h2>By year</h2>
              <Link className="small" style={{ paddingRight: 20 }} to={`/finance/reports?tab=statement&person=${p.id}`}>
                Giving statement
              </Link>
            </div>
            <div className="table-wrap" style={{ marginTop: 8 }}>
              <table className="t">
                <tbody>
                  {giving.byYear.length === 0 && (
                    <tr>
                      <td className="muted">No giving recorded.</td>
                    </tr>
                  )}
                  {giving.byYear.map((g: any) => (
                    <tr key={g.year + g.category}>
                      <td>{g.year}</td>
                      <td>{g.category}</td>
                      <td className="r">{g.times}×</td>
                      <td className="r">
                        <Money v={g.total} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="panel">
            <div className="panel-title">
              <h2>Latest</h2>
            </div>
            <div className="table-wrap" style={{ marginTop: 8 }}>
              <table className="t">
                <tbody>
                  {giving.recent.map((g: any) => (
                    <tr key={g.id}>
                      <td className="nowrap">{dateShort(g.occurred_on)}</td>
                      <td>{g.category}</td>
                      <td className="r">
                        <Money v={g.amount} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
      {tab === 'history' && history && (
        <div className="panel panel-pad">
          <div className="timeline">
            {history.map((h: any) => (
              <div className="ev" key={h.id}>
                <span className="when">{dateShort(h.at)}</span>
                <div>
                  {h.summary} <span className="muted small">by {h.user_name}</span>
                  <Changes changes={h.changes} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {edit && <PersonForm person={p} onClose={() => setEdit(false)} onSaved={reload} />}
      {groups && <GroupsForm personId={p.id} current={{ departments, positions, cell }} onClose={() => setGroups(false)} onSaved={reload} />}
      {note && <NoteForm personId={p.id} kind={note.kind} onClose={() => setNote(null)} onSaved={reload} />}
      {merge && <MergeForm person={p} onClose={() => setMerge(false)} onDone={(into) => nav(`/people/${into}`)} />}
      {confirm.node}
    </>
  );
}

export function Changes({ changes }: { changes: Record<string, unknown> }) {
  const entries = Object.entries(changes ?? {}).filter(([, v]) => Array.isArray(v) && v.length === 2);
  if (!entries.length) return null;
  const show = (v: unknown) => (v == null || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v).slice(0, 80) : String(v));
  return (
    <div className="small muted" style={{ marginTop: 2 }}>
      {entries.map(([k, v]) => (
        <div key={k}>
          {k.replace(/_/g, ' ')}: {show((v as unknown[])[0])} → {show((v as unknown[])[1])}
        </div>
      ))}
    </div>
  );
}

function NoteList({ items, reload }: { items: any[]; reload: () => void }) {
  const { can } = useSession();
  const { run } = useAction();
  const kind = (k: string) => INTERACTION_KINDS.find((x) => x.value === k)?.label ?? k;
  return (
    <div className="timeline">
      {items.map((i) => (
        <div className="ev" key={i.id}>
          <span className="when">
            {dateShort(i.occurred_at)}
            <br />
            {kind(i.kind)}
          </span>
          <div>
            <div className="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
              {i.due_on && can('people.edit') && (
                <button className="btn ghost icon small" title={i.done_at ? 'Mark not done' : 'Mark done'} onClick={() => run(() => patch(`/api/interactions/${i.id}`, { done: !i.done_at })).then(reload)}>
                  {i.done_at ? <CheckCircle2 color="var(--fern)" /> : <Circle />}
                </button>
              )}
              <div style={{ flex: 1 }}>
                <b style={{ textDecoration: i.done_at && i.due_on ? 'line-through' : undefined }}>{i.summary}</b>
                {i.details && <p style={{ whiteSpace: 'pre-wrap' }}>{i.details}</p>}
                <div className="small muted">
                  {i.due_on && !i.done_at && <Badge tone={i.due_on < today() ? 'red' : 'gold'}>Due {dateShort(i.due_on)}</Badge>} {i.created_by_name ? `by ${i.created_by_name}` : i.source !== 'manual' ? `from ${i.source.replace('api:', '')}` : ''} · {ago(i.created_at)}
                </div>
              </div>
              {can('people.edit') && (
                <button className="btn ghost icon small" aria-label="Delete note" onClick={() => run(() => del(`/api/interactions/${i.id}`), { ok: 'Note deleted' }).then(reload)}>
                  <Trash2 />
                </button>
              )}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function NoteForm({ personId, kind, onClose, onSaved }: { personId: string; kind: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ kind, summary: '', details: '', due_on: '', when: today() });
  const { busy, run } = useAction();
  return (
    <FormModal
      title="Add a note or follow-up"
      onClose={onClose}
      busy={busy}
      onSubmit={() =>
        run(() => post(`/api/people/${personId}/interactions`, { kind: f.kind, summary: f.summary, details: f.details || null, due_on: f.due_on || null, occurred_at: `${f.when}T12:00:00Z` }), { ok: 'Saved' }).then((r) => {
          if (r) {
            onSaved();
            onClose();
          }
        })
      }
    >
      <div className="form-grid">
        <Field label="Kind">
          <Select value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={INTERACTION_KINDS.map((k) => ({ value: k.value, label: k.label }))} />
        </Field>
        <Field label="Date">
          <input className="input" type="date" value={f.when} onChange={(e) => setF({ ...f, when: e.target.value })} />
        </Field>
        <Field label="What happened, or what needs doing" wide>
          <input className="input" value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} required placeholder="e.g. Visited at home, wife is unwell" />
        </Field>
        <Field label="More details" wide>
          <textarea className="input" value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} />
        </Field>
        <Field label="Follow up by" hint="Set a date to put it on the follow-up list">
          <input className="input" type="date" value={f.due_on} onChange={(e) => setF({ ...f, due_on: e.target.value })} />
        </Field>
      </div>
    </FormModal>
  );
}

function GroupsForm({ personId, current, onClose, onSaved }: { personId: string; current: any; onClose: () => void; onSaved: () => void }) {
  const depts = useGet<any>('/api/departments');
  const pos = useGet<any>('/api/positions');
  const cells = useGet<any>('/api/cells');
  const [sel, setSel] = useState<Record<string, { role: string; title: string }>>(() => Object.fromEntries(current.departments.map((d: any) => [d.id, { role: d.role, title: d.title ?? '' }])));
  const [ps, setPs] = useState<string[]>(current.positions.map((x: any) => x.id));
  const [cell, setCell] = useState<string>(current.cell?.id ?? '');
  const { busy, run } = useAction();
  return (
    <FormModal
      title="Departments, positions and cell"
      wide
      onClose={onClose}
      busy={busy}
      onSubmit={() =>
        run(
          () =>
            put(`/api/people/${personId}/groups`, {
              departments: Object.entries(sel).map(([id, v]) => ({ id, role: v.role, title: v.title || null })),
              positions: ps.map((id) => ({ id })),
              cell_id: cell || null,
            }),
          { ok: 'Saved' },
        ).then((r) => {
          if (r) {
            onSaved();
            onClose();
          }
        })
      }
    >
      {!depts.data ? (
        <Loading />
      ) : (
        <div className="stack">
          <h3>Departments and teams</h3>
          <p className="small muted">Tick every one they belong to.</p>
          <div className="table-wrap">
            <table className="t">
              <tbody>
                {depts.data.departments.map((d: any) => (
                  <tr key={d.id}>
                    <td>
                      <label className="check">
                        <input type="checkbox" checked={!!sel[d.id]} onChange={(e) => setSel((s) => (e.target.checked ? { ...s, [d.id]: { role: 'member', title: '' } } : Object.fromEntries(Object.entries(s).filter(([k]) => k !== d.id))))} />
                        {d.name}
                      </label>
                    </td>
                    <td>
                      {sel[d.id] && (
                        <Select aria-label="Role" value={sel[d.id].role} onChange={(v) => setSel({ ...sel, [d.id]: { ...sel[d.id], role: v } })} options={[{ value: 'member', label: 'Member' }, { value: 'assistant', label: 'Assistant leader' }, { value: 'leader', label: 'Leader' }]} />
                      )}
                    </td>
                    <td>{sel[d.id] && <input className="input" placeholder="Role in the team, e.g. Keyboard" value={sel[d.id].title} onChange={(e) => setSel({ ...sel, [d.id]: { ...sel[d.id], title: e.target.value } })} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3>Positions</h3>
          <div className="checks">
            {(pos.data?.positions ?? []).map((x: any) => (
              <label className="check" key={x.id}>
                <input type="checkbox" checked={ps.includes(x.id)} onChange={(e) => setPs(e.target.checked ? [...ps, x.id] : ps.filter((y) => y !== x.id))} />
                {x.name}
              </label>
            ))}
          </div>
          <Field label="Cell">
            <Select value={cell} onChange={setCell} placeholder="No cell" options={(cells.data?.cells ?? []).map((c: any) => ({ value: c.id, label: c.name }))} />
          </Field>
        </div>
      )}
    </FormModal>
  );
}

function MergeForm({ person, onClose, onDone }: { person: any; onClose: () => void; onDone: (into: string) => void }) {
  const [into, setInto] = useState<PersonLite | null>(null);
  const { busy, run } = useAction();
  return (
    <FormModal
      title={`Merge ${person.first_name} ${person.last_name} into someone else`}
      submit="Merge"
      onClose={onClose}
      busy={busy}
      onSubmit={() => into && run(() => post(`/api/people/${person.id}/merge`, { into: into.id }), { ok: 'Merged' }).then((r) => r && onDone(into.id))}
    >
      <div className="stack">
        <p>
          Use this when the same person was saved twice. Everything about <b>{person.first_name}</b> (notes, groups, giving, duties) moves to the person you pick, missing details are filled in, and this record is archived. {statusLabel(person.status)} since {dateLong(person.created_at)}.
        </p>
        <Field label="The record to keep">
          <PersonPicker value={into} onChange={setInto} exclude={[person.id]} />
        </Field>
        <p className="small muted">Changed: {dateTime(person.updated_at)}</p>
      </div>
    </FormModal>
  );
}

/** Other ways the name is written in old records (nicknames, misspellings), so imports and quick entry find them. */
function AliasForm({ personId, onSaved }: { personId: string; onSaved: () => void }) {
  const [v, setV] = useState('');
  const [open, setOpen] = useState(false);
  const { busy, run } = useAction();
  if (!open)
    return (
      <button className="linkish small" style={{ marginTop: 12 }} onClick={() => setOpen(true)}>
        Add another way their name is written
      </button>
    );
  return (
    <form className="row" style={{ marginTop: 12 }} onSubmit={(e) => (e.preventDefault(), run(() => post(`/api/people/${personId}/aliases`, { alias: v }), { ok: 'Saved' }).then(() => (setV(''), setOpen(false), onSaved())))}>
      <input className="input" style={{ maxWidth: 240 }} value={v} onChange={(e) => setV(e.target.value)} placeholder="e.g. KB, or a misspelling" required autoFocus />
      <button className="btn small" disabled={busy}>
        Add
      </button>
    </form>
  );
}
