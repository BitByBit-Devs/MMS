import { Download, Plus, UploadCloud } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { HOW_JOINED, MONTHS, STATUSES } from '../../shared/model';
import { ApiError, patch, post, qs } from '../lib/api';
import { birthday, count, dateShort } from '../lib/format';
import { toast, useAction, useDebounced, useGet } from '../lib/hooks';
import { useSession } from '../lib/session';
import { Avatar, Empty, ErrorNote, Field, FormModal, Loading, Notice, Pager, PersonPicker, type PersonLite, SearchBox, Select, Status } from '../ui';

const LIMIT = 50;
const MISSING = [
  { value: 'phone', label: 'No phone number' },
  { value: 'birthday', label: 'No birthday' },
  { value: 'joined', label: 'No date joined' },
  { value: 'gender', label: 'No gender' },
  { value: 'department', label: 'Not in a department' },
];

export default function People() {
  const { can } = useSession();
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState(sp.get('q') ?? '');
  const dq = useDebounced(q);
  const statuses = sp.getAll('status');
  const page = Number(sp.get('page')) || 1;
  const set = (k: string, v: string | string[] | null) => {
    const n = new URLSearchParams(sp);
    n.delete(k);
    n.delete('page');
    if (Array.isArray(v)) v.forEach((x) => n.append(k, x));
    else if (v) n.set(k, v);
    setSp(n, { replace: true });
  };
  useEffect(() => {
    if ((sp.get('q') ?? '') !== dq) set('q', dq || null);
  }, [dq]); // eslint-disable-line react-hooks/exhaustive-deps
  const path = `/api/people${qs({ q: dq, status: statuses, department: sp.get('department'), cell: sp.get('cell'), label: sp.get('label'), missing: sp.get('missing'), sort: sp.get('sort'), archived: sp.get('archived') === '1', limit: LIMIT, page })}`;
  const { data, error, loading, reload } = useGet<any>(path);
  const depts = useGet<any>(can('people.view') ? '/api/departments' : null);
  const settings = useGet<any>('/api/settings');
  const [adding, setAdding] = useState(false);
  const nav = useNavigate();
  const counts = data?.counts ?? {};
  const all = Object.values(counts).reduce((s: number, n) => s + (n as number), 0) as number;
  const tabs = [
    { key: 'all', label: 'Everyone', statuses: [] as string[], n: all },
    { key: 'members', label: 'Members', statuses: ['member', 'new'], n: (counts.member ?? 0) + (counts.new ?? 0) },
    { key: 'visitors', label: 'Visitors', statuses: ['visitor', 'potential'], n: (counts.visitor ?? 0) + (counts.potential ?? 0) },
    { key: 'contacts', label: 'Contacts', statuses: ['contact'], n: counts.contact ?? 0 },
    { key: 'others', label: 'Inactive, moved', statuses: ['inactive', 'moved', 'deceased'], n: (counts.inactive ?? 0) + (counts.moved ?? 0) + (counts.deceased ?? 0) },
  ];
  const active = tabs.find((t) => t.statuses.join() === statuses.join())?.key ?? (statuses.length ? '' : 'all');

  return (
    <>
      <div className="page-head">
        <div>
          <h1>People</h1>
          <p>Members, visitors and the people met during evangelism. Click anyone to see their groups, notes and history.</p>
        </div>
        <div className="actions">
          {can('people.contact') && (
            <a className="btn" href="/api/admin/export/people" download>
              <Download /> Download
            </a>
          )}
          {can('import.run') && (
            <Link className="btn" to="/import">
              <UploadCloud /> Import
            </Link>
          )}
          {can('people.edit') && (
            <button className="btn primary" onClick={() => setAdding(true)}>
              <Plus /> Add person
            </button>
          )}
        </div>
      </div>

      <div className="tabs">
        {tabs.map((t) => (
          <button key={t.key} className={active === t.key ? 'on' : ''} onClick={() => set('status', t.statuses)}>
            {t.label}
            <span className="count">{count(t.n)}</span>
          </button>
        ))}
      </div>
      <div className="toolbar">
        <SearchBox value={q} onChange={setQ} placeholder={can('people.contact') ? 'Name, phone or member number' : 'Name or member number'} />
        <Select aria-label="Department" value={sp.get('department') ?? ''} onChange={(v) => set('department', v)} placeholder="Any department" options={(depts.data?.departments ?? []).map((d: any) => ({ value: d.id, label: d.name }))} />
        <Select aria-label="Label" value={sp.get('label') ?? ''} onChange={(v) => set('label', v)} placeholder="Any label" options={[...(settings.data?.settings?.member_labels ?? []), 'Check details'].map((l: string) => ({ value: l, label: l }))} />
        <Select aria-label="Missing details" value={sp.get('missing') ?? ''} onChange={(v) => set('missing', v)} placeholder="Missing details…" options={MISSING} />
        <Select
          aria-label="Sort"
          value={sp.get('sort') ?? ''}
          onChange={(v) => set('sort', v)}
          options={[
            { value: '', label: 'A to Z' },
            { value: 'recent', label: 'Newest first' },
            { value: 'joined', label: 'Date joined' },
            { value: 'birthday', label: 'Birthday' },
          ]}
        />
      </div>

      {error && <ErrorNote error={error} retry={reload} />}
      {loading && !data ? (
        <Loading />
      ) : data?.people?.length === 0 ? (
        <div className="panel">
          <Empty title="No one matches" action={can('people.edit') ? <button className="btn primary" onClick={() => setAdding(true)}>Add person</button> : undefined}>
            Try a different spelling, or clear the filters.
          </Empty>
        </div>
      ) : (
        data && (
          <>
            <div className="table-wrap">
              <table className="t stack avatars">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Status</th>
                    {can('people.contact') && <th>Phone</th>}
                    <th>Departments</th>
                    <th>Cell</th>
                    <th>Joined</th>
                    {can('people.contact') && <th>Birthday</th>}
                  </tr>
                </thead>
                <tbody>
                  {data.people.map((p: any) => (
                    <tr key={p.id} className="click" onClick={() => nav(`/people/${p.id}`)}>
                      <td>
                        <div className="row" style={{ flexWrap: 'nowrap' }}>
                          <Avatar first={p.first_name} last={p.last_name} />
                          <div>
                            <Link to={`/people/${p.id}`} onClick={(e) => e.stopPropagation()}>
                              {p.first_name} {p.last_name}
                            </Link>
                            <span className="sub">
                              {p.member_no ?? ''}
                              {p.labels?.length ? `${p.member_no ? ', ' : ''}${p.labels.join(', ')}` : ''}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="m-side">
                        <Status s={p.status} />
                      </td>
                      {can('people.contact') && <td className="nowrap">{p.phone}</td>}
                      <td>{p.departments.map((d: any) => d.name + (d.role !== 'member' ? ` (${d.role})` : '')).join(', ')}</td>
                      <td className="m-hide">{p.cell}</td>
                      <td className="nowrap m-hide">{dateShort(p.joined_on)}</td>
                      {can('people.contact') && <td className="nowrap m-hide">{birthday(p.birth_day, p.birth_month)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="row between">
              <span className="small muted">{count(data.total)} people</span>
              <Pager page={page} total={data.total} limit={LIMIT} onPage={(p) => set('page', String(p))} />
            </div>
          </>
        )
      )}
      {adding && <PersonForm onClose={() => setAdding(false)} onSaved={(id) => nav(`/people/${id}`)} />}
    </>
  );
}

const blank = {
  title: '', first_name: '', last_name: '', preferred_name: '', gender: '', status: 'member', phone: '', phone2: '', email: '', address: '', digital_address: '',
  birth_day: '', birth_month: '', birth_year: '', marital_status: '', occupation: '', joined_on: '', first_visit_on: '', baptized_on: '', how_joined: '',
  emergency_name: '', emergency_phone: '', notes: '', labels: [] as string[], custom: {} as Record<string, unknown>, invited_by: null as PersonLite | null,
};

/** Add or edit a person. */
export function PersonForm({ person, onClose, onSaved }: { person?: any; onClose: () => void; onSaved: (id: string) => void }) {
  const { can } = useSession();
  const settings = useGet<any>('/api/settings');
  const labels: string[] = settings.data?.settings?.member_labels ?? [];
  const custom: { key: string; label: string; type: string; options?: string[] }[] = settings.data?.settings?.custom_fields ?? [];
  const [f, setF] = useState(() => {
    if (!person) return blank;
    const o: any = { ...blank };
    for (const k of Object.keys(blank)) if (person[k] != null) o[k] = typeof person[k] === 'number' ? String(person[k]) : person[k];
    for (const k of ['joined_on', 'first_visit_on', 'baptized_on']) if (person[k]) o[k] = String(person[k]).slice(0, 10);
    o.invited_by = person.invited_by ? { id: person.invited_by, first_name: person.invited_by_name ?? 'Selected', last_name: '' } : null;
    return o as typeof blank;
  });
  const [dups, setDups] = useState<any[] | null>(null);
  const { busy, run } = useAction();
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const contact = can('people.contact');
  const body = (force = false) => {
    const n = (v: string) => (v === '' ? null : Number(v));
    const o: Record<string, unknown> = {
      title: f.title || null, first_name: f.first_name, last_name: f.last_name, preferred_name: f.preferred_name || null, gender: f.gender || null, status: f.status,
      marital_status: f.marital_status || null, occupation: f.occupation || null, joined_on: f.joined_on || null, first_visit_on: f.first_visit_on || null, baptized_on: f.baptized_on || null,
      how_joined: f.how_joined || null, notes: f.notes || null, labels: f.labels, custom: f.custom, invited_by: f.invited_by?.id ?? null, force,
    };
    if (contact)
      Object.assign(o, {
        phone: f.phone || null, phone2: f.phone2 || null, email: f.email || null, address: f.address || null, digital_address: f.digital_address || null,
        birth_day: n(f.birth_day), birth_month: n(f.birth_month), birth_year: n(f.birth_year), emergency_name: f.emergency_name || null, emergency_phone: f.emergency_phone || null,
      });
    return o;
  };
  const save = (force = false) =>
    run(
      async () => {
        if (person) {
          await patch(`/api/people/${person.id}`, body());
          onSaved(person.id);
        } else {
          const r = await post<{ id: string }>('/api/people', body(force));
          onSaved(r.id);
        }
        onClose();
      },
      {
        ok: person ? 'Saved' : 'Person added',
        onError: (e) => {
          const d = (e as ApiError).data?.details as { duplicates?: any[] } | undefined;
          if ((e as ApiError).status === 409 && d?.duplicates) setDups(d.duplicates);
          else toast(e.message, 'error');
        },
      },
    );
  return (
    <FormModal title={person ? `Edit ${person.first_name}` : 'Add a person'} onClose={onClose} onSubmit={() => save()} busy={busy} wide>
      {dups && (
        <div style={{ marginBottom: 16 }}>
          <Notice kind="warn">
            This might be someone already saved:{' '}
            {dups.map((d, i) => (
              <span key={d.id}>
                {i > 0 && ', '}
                <Link to={`/people/${d.id}`} onClick={onClose}>
                  {d.first_name} {d.last_name}
                </Link>
              </span>
            ))}
            .{' '}
            <button type="button" className="linkish" onClick={() => save(true)}>
              It’s someone else, save anyway
            </button>
          </Notice>
        </div>
      )}
      <div className="form-grid">
        <Field label="First name">
          <input className="input" value={f.first_name} onChange={set('first_name')} required />
        </Field>
        <Field label="Surname and other names">
          <input className="input" value={f.last_name} onChange={set('last_name')} />
        </Field>
        <Field label="Called" hint="Nickname, if different">
          <input className="input" value={f.preferred_name} onChange={set('preferred_name')} />
        </Field>
        <Field label="Title">
          <input className="input" value={f.title} onChange={set('title')} placeholder="Mr, Mrs, Dr, Ps…" />
        </Field>
        <Field label="Status">
          <Select value={f.status} onChange={(v) => setF({ ...f, status: v })} options={STATUSES.map((s) => ({ value: s.value, label: s.label }))} />
        </Field>
        <Field label="Gender">
          <Select value={f.gender} onChange={(v) => setF({ ...f, gender: v })} placeholder="Not recorded" options={[{ value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }]} />
        </Field>
        {contact && (
          <>
            <Field label="Phone">
              <input className="input" type="tel" value={f.phone} onChange={set('phone')} placeholder="024 123 4567" />
            </Field>
            <Field label="Other phone">
              <input className="input" type="tel" value={f.phone2} onChange={set('phone2')} />
            </Field>
            <Field label="Email">
              <input className="input" type="email" value={f.email} onChange={set('email')} />
            </Field>
            <Field label="Where they live">
              <input className="input" value={f.address} onChange={set('address')} placeholder="Area, landmark" />
            </Field>
            <Field label="Digital address" hint="Ghana Post GPS, e.g. GA-123-4567">
              <input className="input" value={f.digital_address} onChange={set('digital_address')} />
            </Field>
            <Field label="Birthday" hint="The year is optional">
              <div className="row" style={{ flexWrap: 'nowrap' }}>
                <input className="input" style={{ width: 70 }} inputMode="numeric" placeholder="Day" value={f.birth_day} onChange={set('birth_day')} aria-label="Day" />
                <Select aria-label="Month" value={String(f.birth_month)} onChange={(v) => setF({ ...f, birth_month: v })} placeholder="Month" options={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))} />
                <input className="input" style={{ width: 84 }} inputMode="numeric" placeholder="Year" value={f.birth_year} onChange={set('birth_year')} aria-label="Year" />
              </div>
            </Field>
          </>
        )}
        <Field label="Marital status">
          <Select value={f.marital_status} onChange={(v) => setF({ ...f, marital_status: v })} placeholder="Not recorded" options={['single', 'married', 'widowed', 'divorced', 'separated'].map((m) => ({ value: m, label: m[0].toUpperCase() + m.slice(1) }))} />
        </Field>
        <Field label="Work or school">
          <input className="input" value={f.occupation} onChange={set('occupation')} />
        </Field>
        <Field label="First visit">
          <input className="input" type="date" value={f.first_visit_on} onChange={set('first_visit_on')} />
        </Field>
        <Field label="Joined the church" hint="Leave empty if not known">
          <input className="input" type="date" value={f.joined_on} onChange={set('joined_on')} />
        </Field>
        <Field label="Baptised">
          <input className="input" type="date" value={f.baptized_on} onChange={set('baptized_on')} />
        </Field>
        <Field label="How they came">
          <Select value={f.how_joined} onChange={(v) => setF({ ...f, how_joined: v })} placeholder="Not recorded" options={[...new Set([...HOW_JOINED, ...(f.how_joined ? [f.how_joined] : [])])].map((h) => ({ value: h, label: h }))} />
        </Field>
        <Field label="Invited by">
          <PersonPicker value={f.invited_by} onChange={(p) => setF({ ...f, invited_by: p })} />
        </Field>
        {contact && (
          <>
            <Field label="Emergency contact">
              <input className="input" value={f.emergency_name} onChange={set('emergency_name')} placeholder="Name" />
            </Field>
            <Field label="Emergency phone">
              <input className="input" type="tel" value={f.emergency_phone} onChange={set('emergency_phone')} />
            </Field>
          </>
        )}
        {custom.map((c) => (
          <Field key={c.key} label={c.label}>
            {c.type === 'select' ? (
              <Select value={String(f.custom[c.key] ?? '')} onChange={(v) => setF({ ...f, custom: { ...f.custom, [c.key]: v || null } })} placeholder="—" options={(c.options ?? []).map((o) => ({ value: o, label: o }))} />
            ) : c.type === 'yesno' ? (
              <Select value={f.custom[c.key] == null ? '' : f.custom[c.key] ? 'yes' : 'no'} onChange={(v) => setF({ ...f, custom: { ...f.custom, [c.key]: v === '' ? null : v === 'yes' } })} placeholder="—" options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} />
            ) : (
              <input className="input" type={c.type === 'number' ? 'number' : c.type === 'date' ? 'date' : 'text'} value={String(f.custom[c.key] ?? '')} onChange={(e) => setF({ ...f, custom: { ...f.custom, [c.key]: e.target.value || null } })} />
            )}
          </Field>
        ))}
        <Field label="Labels" wide>
          <div className="chips">
            {[...new Set([...labels, ...f.labels])].map((l) => (
              <button type="button" key={l} className={`chip${f.labels.includes(l) ? ' on' : ''}`} onClick={() => setF({ ...f, labels: f.labels.includes(l) ? f.labels.filter((x) => x !== l) : [...f.labels, l] })}>
                {l}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Notes" wide>
          <textarea className="input" value={f.notes} onChange={set('notes')} />
        </Field>
      </div>
    </FormModal>
  );
}
