import { Pencil, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { del, patch, post } from '../lib/api';
import { useAction, useGet } from '../lib/hooks';
import { useSession } from '../lib/session';
import { Badge, Empty, ErrorNote, Field, FormModal, Loading, PageHead, PersonPicker, type PersonLite, Select, Status, useConfirm } from '../ui';

const KINDS = [
  { value: 'department', label: 'Department' },
  { value: 'ministry', label: 'Ministry' },
  { value: 'team', label: 'Service team' },
  { value: 'committee', label: 'Committee' },
];
const kindLabel = (k: string) => KINDS.find((x) => x.value === k)?.label ?? k;

export default function Groups() {
  const { can } = useSession();
  const { data, error, loading, reload } = useGet<any>('/api/departments');
  const pos = useGet<any>('/api/positions');
  const [form, setForm] = useState<any>(null);
  const [newPos, setNewPos] = useState('');
  const { run } = useAction();
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  const byKind = KINDS.map((k) => ({ ...k, items: data.departments.filter((d: any) => d.kind === k.value) })).filter((k) => k.items.length);
  return (
    <>
      <PageHead
        title="Departments and teams"
        sub="A person can belong to as many as they serve in, with a role in each. Service teams supply the people for the rota."
        actions={
          can('groups.manage') && (
            <button className="btn primary" onClick={() => setForm({})}>
              <Plus /> New department
            </button>
          )
        }
      />
      {byKind.length === 0 && (
        <div className="panel">
          <Empty title="No departments yet" />
        </div>
      )}
      {byKind.map((k) => (
        <div className="section" key={k.value}>
          <h2 style={{ marginBottom: 10 }}>{k.label}s</h2>
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Leaders</th>
                  <th className="r">Members</th>
                </tr>
              </thead>
              <tbody>
                {k.items.map((d: any) => (
                  <tr key={d.id}>
                    <td>
                      <Link to={`/departments/${d.id}`}>{d.name}</Link>
                      {!d.active && <Badge>Not active</Badge>}
                      {d.description && <span className="sub">{d.description}</span>}
                    </td>
                    <td>{d.leaders.map((l: any) => `${l.name}${l.role === 'assistant' ? ' (assistant)' : ''}`).join(', ') || <span className="faint">No leader yet</span>}</td>
                    <td className="r">{d.members}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      <div className="section panel panel-pad">
        <div className="section-head">
          <h2>Church positions</h2>
          <span className="muted small">Head Pastor, Elders, Deacons… set on each person’s page.</span>
        </div>
        <div className="stack" style={{ gap: 8 }}>
          {(pos.data?.positions ?? []).map((x: any) => (
            <div className="row" key={x.id}>
              <b style={{ minWidth: 160 }}>{x.name}</b>
              <span className="muted">{x.holders.map((h: any) => h.name).join(', ') || 'No one yet'}</span>
              {can('groups.manage') && x.holders.length === 0 && (
                <button className="btn ghost icon small" aria-label={`Remove ${x.name}`} onClick={() => run(() => del(`/api/positions/${x.id}`)).then(pos.reload)}>
                  <X />
                </button>
              )}
            </div>
          ))}
          {can('groups.manage') && (
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                run(() => post('/api/positions', { name: newPos }), { ok: 'Position added' }).then(() => {
                  setNewPos('');
                  pos.reload();
                });
              }}
            >
              <input className="input" style={{ maxWidth: 260 }} placeholder="New position, e.g. Youth Pastor" value={newPos} onChange={(e) => setNewPos(e.target.value)} required />
              <button className="btn">Add</button>
            </form>
          )}
        </div>
      </div>
      {form && <DeptForm dept={form.id ? form : null} all={data.departments} onClose={() => setForm(null)} onSaved={reload} />}
    </>
  );
}

function DeptForm({ dept, all, onClose, onSaved }: { dept: any; all: any[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: dept?.name ?? '', kind: dept?.kind ?? 'department', description: dept?.description ?? '', parent_id: dept?.parent_id ?? '', active: dept?.active ?? true });
  const { busy, run } = useAction();
  const nav = useNavigate();
  return (
    <FormModal
      title={dept ? `Edit ${dept.name}` : 'New department'}
      onClose={onClose}
      busy={busy}
      onSubmit={() =>
        run(async () => {
          const body = { ...f, description: f.description || null, parent_id: f.parent_id || null };
          if (dept) await patch(`/api/departments/${dept.id}`, body);
          else {
            const r = await post<{ id: string }>('/api/departments', body);
            nav(`/departments/${r.id}`);
          }
          onSaved();
          onClose();
        }, { ok: 'Saved' })
      }
    >
      <div className="form-grid">
        <Field label="Name">
          <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
        </Field>
        <Field label="Kind">
          <Select value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={KINDS} />
        </Field>
        <Field label="Part of" hint="Optional, e.g. a team inside a ministry">
          <Select value={f.parent_id} onChange={(v) => setF({ ...f, parent_id: v })} placeholder="Nothing" options={all.filter((d) => d.id !== dept?.id).map((d) => ({ value: d.id, label: d.name }))} />
        </Field>
        <Field label="What it does" wide>
          <textarea className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </Field>
        <label className="check wide">
          <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active
        </label>
      </div>
    </FormModal>
  );
}

export function DepartmentPage() {
  const { id } = useParams();
  const { can } = useSession();
  const nav = useNavigate();
  const { data, error, loading, reload } = useGet<any>(`/api/departments/${id}`);
  const all = useGet<any>(can('groups.manage') ? '/api/departments' : null);
  const [edit, setEdit] = useState(false);
  const [adding, setAdding] = useState<PersonLite | null>(null);
  const [role, setRole] = useState('member');
  const [title, setTitle] = useState('');
  const { run } = useAction();
  const confirm = useConfirm();
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  const d = data.department;
  const change = (body: unknown, ok: string) => run(() => post(`/api/departments/${d.id}/members`, body), { ok }).then(reload);
  return (
    <>
      <PageHead
        back={{ to: '/departments', label: 'Departments' }}
        title={d.name}
        sub={
          <>
            {kindLabel(d.kind)}
            {d.description ? `. ${d.description}` : ''}
          </>
        }
        actions={
          can('groups.manage') && (
            <>
              <button
                className="btn danger"
                onClick={async () => {
                  if (await confirm.ask(`Delete ${d.name}?`, 'Members stay in the system; they just leave this department.', 'Delete', true)) run(() => del(`/api/departments/${d.id}`), { ok: 'Deleted' }).then(() => nav('/departments'));
                }}
              >
                <Trash2 /> Delete
              </button>
              <button className="btn" onClick={() => setEdit(true)}>
                <Pencil /> Edit
              </button>
            </>
          )
        }
      />
      {can('groups.manage') && (
        <div className="panel panel-pad" style={{ marginBottom: 16 }}>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              if (adding) change({ add: [{ person_id: adding.id, role, title: title || null }] }, `${adding.first_name} added`).then(() => (setAdding(null), setTitle('')));
            }}
          >
            <div style={{ flex: '1 1 220px' }}>
              <PersonPicker value={adding} onChange={setAdding} placeholder="Add someone: type a name" exclude={data.members.map((m: any) => m.id)} />
            </div>
            <Select aria-label="Role" value={role} onChange={setRole} options={[{ value: 'member', label: 'Member' }, { value: 'assistant', label: 'Assistant leader' }, { value: 'leader', label: 'Leader' }]} />
            <input className="input" style={{ maxWidth: 200 }} placeholder="Role in team (optional)" value={title} onChange={(e) => setTitle(e.target.value)} />
            <button className="btn primary" disabled={!adding}>
              Add
            </button>
          </form>
        </div>
      )}
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th>Name</th>
              <th>Role</th>
              <th>Status</th>
              {can('people.contact') && <th>Phone</th>}
              {can('groups.manage') && <th></th>}
            </tr>
          </thead>
          <tbody>
            {data.members.length === 0 && (
              <tr>
                <td colSpan={5} className="muted">
                  No one yet.
                </td>
              </tr>
            )}
            {data.members.map((m: any) => (
              <tr key={m.id}>
                <td>
                  <Link to={`/people/${m.id}`}>
                    {m.first_name} {m.last_name}
                  </Link>
                  {m.title && <span className="sub">{m.title}</span>}
                </td>
                <td>
                  {can('groups.manage') ? (
                    <Select aria-label="Role" value={m.role} onChange={(v) => change({ add: [{ person_id: m.id, role: v }] }, 'Role changed')} options={[{ value: 'member', label: 'Member' }, { value: 'assistant', label: 'Assistant leader' }, { value: 'leader', label: 'Leader' }]} />
                  ) : m.role === 'member' ? (
                    'Member'
                  ) : (
                    <Badge tone="green">{m.role === 'leader' ? 'Leader' : 'Assistant'}</Badge>
                  )}
                </td>
                <td>
                  <Status s={m.status} />
                </td>
                {can('people.contact') && <td className="nowrap">{m.phone}</td>}
                {can('groups.manage') && (
                  <td className="r">
                    <button className="btn ghost small" onClick={() => change({ remove: [m.id] }, `${m.first_name} removed`)}>
                      Remove
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.duties.length > 0 && (
        <p className="muted small section">
          This team supplies the rota for: {data.duties.map((x: any) => `${x.group_name ? x.group_name + ' – ' : ''}${x.name}`).join(', ')}.
        </p>
      )}
      {edit && <DeptForm dept={d} all={all.data?.departments ?? []} onClose={() => setEdit(false)} onSaved={reload} />}
      {confirm.node}
    </>
  );
}
