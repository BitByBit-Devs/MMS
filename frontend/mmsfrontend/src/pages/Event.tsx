import { Copy, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { SERVICE_ROLES } from '../../shared/model';
import { del, patch, post, put } from '../lib/api';
import { dateLong, time } from '../lib/format';
import { toast, useAction, useGet } from '../lib/hooks';
import { useSession } from '../lib/session';
import { Badge, ErrorNote, Field, FormModal, Loading, Money, PageHead, PersonPicker, type PersonLite, SearchBox, Tabs, useConfirm } from '../ui';
import { EventForm, kindLabel } from './Services';

interface RoleRow {
  role: string;
  duty_role_id?: string | null;
  person: PersonLite | null;
  name: string;
}

export default function EventPage() {
  const { id } = useParams();
  const { can } = useSession();
  const nav = useNavigate();
  const { data, error, loading, reload } = useGet<any>(`/api/events/${id}`);
  const [tab, setTab] = useState<'record' | 'people' | 'money'>('record');
  const [edit, setEdit] = useState(false);
  const confirm = useConfirm();
  const { run } = useAction();
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  const e = data.event;
  const service = e.kind.endsWith('service');
  const link = e.slug ? `${location.origin}/e/${e.slug}` : null;
  return (
    <>
      <PageHead
        back={{ to: '/services', label: 'Services and events' }}
        title={e.title}
        sub={
          <>
            {dateLong(e.starts_at)}, {time(e.starts_at)}
            {e.ends_at && `–${time(e.ends_at)}`}. {kindLabel(e.kind)}
            {e.location && `, ${e.location}`}
          </>
        }
        actions={
          can('services.edit') && (
            <>
              <button
                className="btn danger"
                onClick={async () => {
                  if (await confirm.ask('Delete this?', 'Its duties, headcount and sign-ups are removed too. Money recorded against it must be moved first.', 'Delete', true))
                    run(() => del(`/api/events/${e.id}`), { ok: 'Deleted' }).then((r) => r && nav('/services'));
                }}
              >
                <Trash2 /> Delete
              </button>
              <button className="btn" onClick={() => setEdit(true)}>
                <Pencil /> Edit details
              </button>
            </>
          )
        }
      />
      {(e.message_title || e.preacher_name || e.preacher_id || e.special_activities || e.special_visitor || e.notes || e.description) && (
        <div className="panel panel-pad" style={{ marginBottom: 16 }}>
          <dl className="kv">
            {e.message_title && (
              <>
                <dt>Message</dt>
                <dd>
                  <b>{e.message_title}</b>
                </dd>
              </>
            )}
            {(e.preacher_name || e.preacher_id) && (
              <>
                <dt>Preacher</dt>
                <dd>{e.preacher_id ? <Link to={`/people/${e.preacher_id}`}>{data.roles.find((r: any) => r.person_id === e.preacher_id)?.name ?? 'Open profile'}</Link> : e.preacher_name}</dd>
              </>
            )}
            {e.special_activities && (
              <>
                <dt>Special activities</dt>
                <dd>{e.special_activities}</dd>
              </>
            )}
            {e.special_visitor && (
              <>
                <dt>Special visitor</dt>
                <dd>{e.special_visitor}</dd>
              </>
            )}
            {e.description && (
              <>
                <dt>About</dt>
                <dd style={{ whiteSpace: 'pre-wrap' }}>{e.description}</dd>
              </>
            )}
            {e.notes && (
              <>
                <dt>Notes</dt>
                <dd>{e.notes}</dd>
              </>
            )}
            {link && (
              <>
                <dt>Sign-up page</dt>
                <dd className="row">
                  <a href={link} target="_blank" rel="noreferrer">
                    {link}
                  </a>
                  <button className="btn ghost small" onClick={() => navigator.clipboard.writeText(link).then(() => toast('Link copied'))}>
                    <Copy /> Copy
                  </button>
                </dd>
              </>
            )}
          </dl>
        </div>
      )}
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'record', label: service ? 'Duties and headcount' : 'Duties and headcount' },
          { value: 'people', label: service ? 'Check-in' : 'Sign-ups and check-in', count: data.attendees.length },
          { value: 'money', label: 'Money', hidden: !data.money },
        ]}
      />
      {tab === 'record' && <RecordTab data={data} reload={reload} />}
      {tab === 'people' && <PeopleTab data={data} reload={reload} />}
      {tab === 'money' && (
        <div className="panel panel-pad">
          {data.money.length === 0 ? (
            <p className="muted">
              Nothing recorded against this {service ? 'service' : 'event'}. When adding an entry in <Link to="/finance/entries">Entries</Link>, choose this event to link it.
            </p>
          ) : (
            <table className="t">
              <tbody>
                {data.money.map((m: any) => (
                  <tr key={m.category + m.kind}>
                    <td>{m.category}</td>
                    <td className="muted">{m.kind === 'income' ? 'In' : 'Out'}</td>
                    <td className="r">{m.n} entries</td>
                    <td className="r">
                      <Money v={m.kind === 'income' ? m.total : -m.total} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
      {edit && <EventForm event={e} onClose={() => setEdit(false)} onSaved={reload} />}
      {confirm.node}
    </>
  );
}

function RecordTab({ data, reload }: { data: any; reload: () => void }) {
  const { can } = useSession();
  const editable = can('services.edit');
  const toRows = (): RoleRow[] => data.roles.map((r: any) => ({ role: r.role, duty_role_id: r.duty_role_id, person: r.person_id ? { id: r.person_id, first_name: r.name, last_name: '' } : null, name: r.person_id ? '' : r.name ?? '' }));
  const [rows, setRows] = useState<RoleRow[]>(toRows);
  const a = data.attendance ?? {};
  const [count, setCount] = useState({ men: String(a.men ?? ''), women: String(a.women ?? ''), children: String(a.children ?? ''), first_timers: String(a.first_timers ?? ''), notes: a.notes ?? '' });
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    setRows(toRows());
    setDirty(false);
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const { busy, run } = useAction();
  const total = ['men', 'women', 'children'].reduce((s, k) => s + (Number((count as any)[k]) || 0), 0);
  const save = () =>
    run(
      () =>
        put(`/api/events/${data.event.id}/record`, {
          roles: rows.filter((r) => r.role && (r.person || r.name)).map((r) => ({ role: r.role, duty_role_id: r.duty_role_id ?? null, person_id: r.person?.id ?? null, name: r.person ? null : r.name })),
          attendance:
            count.men !== '' || count.women !== '' || count.children !== ''
              ? { men: Number(count.men) || 0, women: Number(count.women) || 0, children: Number(count.children) || 0, first_timers: Number(count.first_timers) || 0, breakdown: a.breakdown ?? {}, notes: count.notes || null }
              : undefined,
        }),
      { ok: 'Saved' },
    ).then(reload);
  const unused = SERVICE_ROLES.filter((r) => !rows.some((x) => x.role === r));
  const upd = (i: number, patch: Partial<RoleRow>) => {
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
    setDirty(true);
  };
  return (
    <div className="grid two">
      <div className="panel">
        <div className="panel-title">
          <h2>Who did what</h2>
        </div>
        <div className="list" style={{ marginTop: 8 }}>
          {rows.length === 0 && <p className="muted">No duties recorded.</p>}
          {rows.map((r, i) => (
            <div className={editable ? 'li duty-li' : 'li'} key={i}>
              {editable ? (
                <>
                  <input className="input" style={{ maxWidth: 220 }} value={r.role} onChange={(e) => upd(i, { role: e.target.value })} aria-label="Duty" />
                  <div style={{ flex: 1 }}>
                    <PersonPicker value={r.person} allowText onChange={(p, t) => upd(i, { person: p, name: t ?? (p ? '' : r.name) })} placeholder={r.name || 'Name'} />
                    {!r.person && r.name && <span className="small muted">Written as “{r.name}” (not linked to a person)</span>}
                  </div>
                  <button className="btn ghost icon small" aria-label="Remove this duty" title="Remove this duty" onClick={() => (setRows(rows.filter((_, j) => j !== i)), setDirty(true))}>
                    <Trash2 />
                  </button>
                </>
              ) : (
                <>
                  <span style={{ minWidth: 200 }} className="muted">
                    {r.role}
                  </span>
                  <div>{r.person ? <Link to={`/people/${r.person.id}`}>{r.person.first_name}</Link> : r.name}</div>
                </>
              )}
            </div>
          ))}
        </div>
        {editable && (
          <div className="row" style={{ padding: '10px 20px 16px' }}>
            {unused.slice(0, 6).map((r) => (
              <button key={r} className="chip" onClick={() => (setRows([...rows, { role: r, person: null, name: '' }]), setDirty(true))}>
                + {r}
              </button>
            ))}
            <button className="chip" onClick={() => (setRows([...rows, { role: '', person: null, name: '' }]), setDirty(true))}>
              + Other
            </button>
          </div>
        )}
      </div>
      <div className="panel panel-pad">
        <h2 style={{ marginBottom: 12 }}>Headcount</h2>
        <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))' }}>
          {(['men', 'women', 'children', 'first_timers'] as const).map((k) => (
            <Field key={k} label={k === 'first_timers' ? 'First timers' : k[0].toUpperCase() + k.slice(1)}>
              <input className="input" type="number" min={0} inputMode="numeric" disabled={!editable} value={count[k]} onChange={(e) => (setCount({ ...count, [k]: e.target.value }), setDirty(true))} />
            </Field>
          ))}
        </div>
        <p style={{ marginTop: 12 }}>
          Total: <b style={{ fontFamily: 'var(--display)', fontSize: 22 }}>{total}</b>
        </p>
        {a.breakdown && Object.keys(a.breakdown).length > 0 && (
          <p className="small muted" style={{ marginTop: 6 }}>
            {Object.entries(a.breakdown)
              .map(([k, v]) => `${k}: ${v}`)
              .join(', ')}
          </p>
        )}
        {editable && (
          <Field label="Notes">
            <input className="input" value={count.notes} onChange={(e) => (setCount({ ...count, notes: e.target.value }), setDirty(true))} />
          </Field>
        )}
        {editable && (
          <div className="row end" style={{ marginTop: 16 }}>
            {dirty && <span className="small muted">Unsaved changes</span>}
            <button className="btn primary" disabled={busy || !dirty} onClick={save}>
              Save duties and headcount
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function PeopleTab({ data, reload }: { data: any; reload: () => void }) {
  const { can } = useSession();
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const { run } = useAction();
  const list = data.attendees.filter((a: any) => !q || a.name.toLowerCase().includes(q.toLowerCase()) || (a.phone ?? '').includes(q));
  const present = data.attendees.filter((a: any) => a.present).length;
  const fields: { key: string; label: string }[] = data.event.registration_fields ?? [];
  return (
    <>
      <div className="toolbar">
        <SearchBox value={q} onChange={setQ} placeholder="Find a name" />
        <span className="muted">
          {present} checked in of {data.attendees.length}
        </span>
        <span className="spacer" />
        {can('services.edit') && (
          <button className="btn primary" onClick={() => setAdding(true)}>
            <Plus /> Check someone in
          </button>
        )}
      </div>
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th>Here</th>
              <th>Name</th>
              {can('people.contact') && <th>Phone</th>}
              {fields.map((f) => (
                <th key={f.key}>{f.label}</th>
              ))}
              <th></th>
            </tr>
          </thead>
          <tbody>
            {list.length === 0 && (
              <tr>
                <td colSpan={4 + fields.length} className="muted">
                  No one yet.
                </td>
              </tr>
            )}
            {list.map((a: any) => (
              <tr key={a.id}>
                <td>
                  <input type="checkbox" aria-label={`${a.name} is here`} disabled={!can('services.edit')} checked={a.present} onChange={(ev) => run(() => patch(`/api/attendees/${a.id}`, { present: ev.target.checked })).then(reload)} style={{ width: 18, height: 18, accentColor: 'var(--fern)' }} />
                </td>
                <td>
                  {a.person_id ? <Link to={`/people/${a.person_id}`}>{a.name}</Link> : a.name} {a.first_time && <Badge tone="blue">First time</Badge>} {a.registered && <Badge>Signed up</Badge>}
                </td>
                {can('people.contact') && <td>{a.phone}</td>}
                {fields.map((f) => (
                  <td key={f.key}>{String(a.answers?.[f.key] ?? '')}</td>
                ))}
                <td className="r">
                  {can('services.edit') && (
                    <button className="btn ghost small" onClick={() => run(() => del(`/api/attendees/${a.id}`)).then(reload)}>
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {adding && <CheckIn eventId={data.event.id} onClose={() => setAdding(false)} onSaved={reload} />}
    </>
  );
}

function CheckIn({ eventId, onClose, onSaved }: { eventId: string; onClose: () => void; onSaved: () => void }) {
  const { can } = useSession();
  const [person, setPerson] = useState<PersonLite | null>(null);
  const [f, setF] = useState({ name: '', phone: '', first_time: false, save: true });
  const { busy, run } = useAction();
  return (
    <FormModal
      title="Check someone in"
      submit="Check in"
      onClose={onClose}
      busy={busy}
      onSubmit={() =>
        run(() => post(`/api/events/${eventId}/attendees`, person ? { person_id: person.id, present: true } : { name: f.name, phone: f.phone || null, present: true, first_time: f.first_time, save_as_visitor: f.save && can('people.edit') }), { ok: 'Checked in' }).then((r) => {
          if (r) {
            onSaved();
            setPerson(null);
            setF({ name: '', phone: '', first_time: false, save: true });
          }
        })
      }
    >
      <div className="stack">
        <Field label="Someone we know">
          <PersonPicker value={person} onChange={setPerson} />
        </Field>
        {!person && (
          <>
            <p className="muted small">Or someone new:</p>
            <div className="form-grid">
              <Field label="Name">
                <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required={!person} />
              </Field>
              <Field label="Phone">
                <input className="input" type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
              </Field>
            </div>
            <label className="check">
              <input type="checkbox" checked={f.first_time} onChange={(e) => setF({ ...f, first_time: e.target.checked })} /> First time at church
            </label>
            {can('people.edit') && (
              <label className="check">
                <input type="checkbox" checked={f.save} onChange={(e) => setF({ ...f, save: e.target.checked })} /> Save them as a visitor so they can be followed up
              </label>
            )}
          </>
        )}
        <p className="small muted">The window stays open so you can check in the next person.</p>
      </div>
    </FormModal>
  );
}
