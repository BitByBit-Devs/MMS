import { Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { DAYS } from '../../shared/model';
import { patch, post } from '../lib/api';
import { dateShort, today } from '../lib/format';
import { useAction, useGet } from '../lib/hooks';
import { useSession } from '../lib/session';
import { Empty, ErrorNote, Field, FormModal, Loading, PageHead, PersonPicker, type PersonLite, Select, Status } from '../ui';

export default function Cells() {
  const { can } = useSession();
  const { data, error, loading, reload } = useGet<any>('/api/cells');
  const [form, setForm] = useState(false);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  return (
    <>
      <PageHead
        title="Cells"
        sub="Small groups that meet in homes during the week. Each member belongs to one cell; leaders record who came."
        actions={
          can('groups.manage') && (
            <button className="btn primary" onClick={() => setForm(true)}>
              <Plus /> New cell
            </button>
          )
        }
      />
      {data.cells.length === 0 ? (
        <div className="panel">
          <Empty title="No cells yet" action={can('groups.manage') ? <button className="btn primary" onClick={() => setForm(true)}>Create the first cell</button> : undefined}>
            When the church starts cells, create one per area with a leader and a meeting day. {data.membersWithoutCell} members will need a cell.
          </Empty>
        </div>
      ) : (
        <>
          <div className="table-wrap">
            <table className="t stack">
              <thead>
                <tr>
                  <th>Cell</th>
                  <th>Leader</th>
                  <th>Meets</th>
                  <th className="r">Members</th>
                  <th>Last met</th>
                </tr>
              </thead>
              <tbody>
                {data.cells.map((c: any) => (
                  <tr key={c.id}>
                    <td>
                      <Link to={`/cells/${c.id}`}>{c.name}</Link>
                      {c.location && <span className="sub">{c.location}</span>}
                    </td>
                    <td>
                      {c.leader_name ?? <span className="faint">None</span>}
                      {c.assistant_name && <span className="sub">Assistant: {c.assistant_name}</span>}
                    </td>
                    <td>{c.meeting_day != null ? `${DAYS[c.meeting_day]}s${c.meeting_time ? `, ${c.meeting_time}` : ''}` : ''}</td>
                    <td className="r" data-m="members">{c.members}</td>
                    <td className="m-hide">{c.last_met ? dateShort(c.last_met) : <span className="faint">Not yet</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.membersWithoutCell > 0 && (
            <p className="muted small section">
              <Link to="/people?status=member&status=new&cell=none">{data.membersWithoutCell} members</Link> are not in a cell yet.
            </p>
          )}
        </>
      )}
      {form && <CellForm onClose={() => setForm(false)} onSaved={reload} />}
    </>
  );
}

function CellForm({ cell, onClose, onSaved }: { cell?: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    name: cell?.name ?? '', meeting_day: cell?.meeting_day != null ? String(cell.meeting_day) : '', meeting_time: cell?.meeting_time ?? '', location: cell?.location ?? '', digital_address: cell?.digital_address ?? '', notes: cell?.notes ?? '',
    leader: cell?.leader ?? (null as PersonLite | null), assistant: cell?.assistant ?? (null as PersonLite | null), active: cell?.active ?? true,
  });
  const { busy, run } = useAction();
  const nav = useNavigate();
  return (
    <FormModal
      title={cell ? `Edit ${cell.name}` : 'New cell'}
      onClose={onClose}
      busy={busy}
      onSubmit={() =>
        run(async () => {
          const body = {
            name: f.name, meeting_day: f.meeting_day === '' ? null : Number(f.meeting_day), meeting_time: f.meeting_time || null, location: f.location || null, digital_address: f.digital_address || null, notes: f.notes || null,
            leader_id: f.leader?.id ?? null, assistant_id: f.assistant?.id ?? null, active: f.active,
          };
          if (cell) await patch(`/api/cells/${cell.id}`, body);
          else nav(`/cells/${(await post<{ id: string }>('/api/cells', body)).id}`);
          onSaved();
          onClose();
        }, { ok: 'Saved' })
      }
    >
      <div className="form-grid">
        <Field label="Name" hint="Usually the area, e.g. Gbawe Cell">
          <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
        </Field>
        <Field label="Leader">
          <PersonPicker value={f.leader} onChange={(p) => setF({ ...f, leader: p })} />
        </Field>
        <Field label="Assistant">
          <PersonPicker value={f.assistant} onChange={(p) => setF({ ...f, assistant: p })} />
        </Field>
        <Field label="Meets on">
          <Select value={f.meeting_day} onChange={(v) => setF({ ...f, meeting_day: v })} placeholder="Not set" options={DAYS.map((d, i) => ({ value: String(i), label: d }))} />
        </Field>
        <Field label="Time">
          <input className="input" value={f.meeting_time} onChange={(e) => setF({ ...f, meeting_time: e.target.value })} placeholder="6:30pm" />
        </Field>
        <Field label="Where">
          <input className="input" value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} placeholder="Host's house, landmark" />
        </Field>
        <Field label="Digital address">
          <input className="input" value={f.digital_address} onChange={(e) => setF({ ...f, digital_address: e.target.value })} />
        </Field>
        <Field label="Notes" wide>
          <textarea className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
      </div>
    </FormModal>
  );
}

export function CellPage() {
  const { id } = useParams();
  const { can, me } = useSession();
  const { data, error, loading, reload } = useGet<any>(`/api/cells/${id}`);
  const [edit, setEdit] = useState(false);
  const [meeting, setMeeting] = useState<any>(null);
  const [adding, setAdding] = useState<PersonLite | null>(null);
  const { run } = useAction();
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  const c = data.cell;
  const leads = can('groups.manage') || (me?.user.person_id && [c.leader_id, c.assistant_id].includes(me.user.person_id));
  const nameOf = (pid: string | null) => data.members.find((m: any) => m.id === pid);
  return (
    <>
      <PageHead
        back={{ to: '/cells', label: 'Cells' }}
        title={c.name}
        sub={[c.meeting_day != null && `Meets ${DAYS[c.meeting_day]}s${c.meeting_time ? ` at ${c.meeting_time}` : ''}`, c.location].filter(Boolean).join(', ')}
        actions={
          <>
            {can('groups.manage') && (
              <button className="btn" onClick={() => setEdit(true)}>
                <Pencil /> Edit
              </button>
            )}
            {leads && (
              <button className="btn primary" onClick={() => setMeeting({ met_on: today(), present: [] })}>
                <Plus /> Record a meeting
              </button>
            )}
          </>
        }
      />
      <div className="grid two">
        <div className="panel">
          <div className="panel-title">
            <h2>Members ({data.members.length})</h2>
          </div>
          {can('groups.manage') && (
            <form
              className="row"
              style={{ padding: '10px 20px' }}
              onSubmit={(e) => {
                e.preventDefault();
                if (adding) run(() => post(`/api/cells/${c.id}/members`, { add: [adding.id] }), { ok: 'Added' }).then(() => (setAdding(null), reload()));
              }}
            >
              <div style={{ flex: 1 }}>
                <PersonPicker value={adding} onChange={setAdding} placeholder="Add a member" />
              </div>
              <button className="btn" disabled={!adding}>
                Add
              </button>
            </form>
          )}
          <div className="list">
            {data.members.map((m: any) => (
              <div className="li" key={m.id}>
                <div>
                  <Link to={`/people/${m.id}`}>
                    {m.first_name} {m.last_name}
                  </Link>{' '}
                  {m.id === c.leader_id && <span className="badge green">Leader</span>}
                  {m.id === c.assistant_id && <span className="badge green">Assistant</span>}
                  <div className="small muted">{[m.phone, m.address].filter(Boolean).join(', ')}</div>
                </div>
                <Status s={m.status} />
                {can('groups.manage') && (
                  <button className="btn ghost small" onClick={() => run(() => post(`/api/cells/${c.id}/members`, { remove: [m.id] })).then(reload)}>
                    Remove
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
        <div className="panel">
          <div className="panel-title">
            <h2>Meetings</h2>
          </div>
          <div className="list" style={{ marginTop: 8 }}>
            {data.meetings.length === 0 && <p className="muted">No meetings recorded yet.</p>}
            {data.meetings.map((m: any) => (
              <button key={m.id} className="li" style={{ background: 'none', border: 0, textAlign: 'left', cursor: leads ? 'pointer' : 'default', width: '100%' }} onClick={() => leads && setMeeting({ ...m, met_on: String(m.met_on).slice(0, 10), present: m.present_ids })}>
                <div>
                  <b>{dateShort(m.met_on)}</b> {m.topic && <span className="muted">{m.topic}</span>}
                  <div className="small muted">
                    {m.present} of {data.members.length} came{m.visitors ? `, ${m.visitors} visitors` : ''}
                    {m.present_ids.length > 0 && data.members.length - m.present > 0 && `. Missed: ${data.members.filter((x: any) => !m.present_ids.includes(x.id)).map((x: any) => x.first_name).join(', ')}`}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
      {edit && <CellForm cell={{ ...c, leader: nameOf(c.leader_id) ?? null, assistant: nameOf(c.assistant_id) ?? null }} onClose={() => setEdit(false)} onSaved={reload} />}
      {meeting && (
        <MeetingForm
          cellId={c.id}
          members={data.members}
          meeting={meeting}
          onClose={() => setMeeting(null)}
          onSaved={reload}
        />
      )}
    </>
  );
}

function MeetingForm({ cellId, members, meeting, onClose, onSaved }: { cellId: string; members: any[]; meeting: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ met_on: meeting.met_on, topic: meeting.topic ?? '', visitors: String(meeting.visitors ?? 0), offering: meeting.offering != null ? String(meeting.offering) : '', notes: meeting.notes ?? '', present: meeting.present as string[] });
  const { busy, run } = useAction();
  return (
    <FormModal
      title="Cell meeting"
      onClose={onClose}
      busy={busy}
      onSubmit={() =>
        run(() => post(`/api/cells/${cellId}/meetings`, { id: meeting.id, met_on: f.met_on, topic: f.topic || null, visitors: Number(f.visitors) || 0, offering: f.offering ? Number(f.offering) : null, notes: f.notes || null, present: f.present }), { ok: 'Meeting saved' }).then(
          (r) => r && (onSaved(), onClose()),
        )
      }
    >
      <div className="form-grid">
        <Field label="Date">
          <input className="input" type="date" value={f.met_on} onChange={(e) => setF({ ...f, met_on: e.target.value })} required />
        </Field>
        <Field label="Topic">
          <input className="input" value={f.topic} onChange={(e) => setF({ ...f, topic: e.target.value })} />
        </Field>
        <Field label="Visitors">
          <input className="input" type="number" min={0} value={f.visitors} onChange={(e) => setF({ ...f, visitors: e.target.value })} />
        </Field>
        <Field label="Offering (GH₵)">
          <input className="input" type="number" min={0} step="0.01" value={f.offering} onChange={(e) => setF({ ...f, offering: e.target.value })} />
        </Field>
        <Field label={`Who came (${f.present.length})`} wide>
          <div className="checks">
            {members.map((m) => (
              <label className="check" key={m.id}>
                <input type="checkbox" checked={f.present.includes(m.id)} onChange={(e) => setF({ ...f, present: e.target.checked ? [...f.present, m.id] : f.present.filter((x) => x !== m.id) })} />
                {m.first_name} {m.last_name}
              </label>
            ))}
          </div>
        </Field>
        <Field label="Notes" wide>
          <textarea className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
      </div>
    </FormModal>
  );
}
