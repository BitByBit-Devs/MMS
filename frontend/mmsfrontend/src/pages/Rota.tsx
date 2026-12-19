import { Settings2, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { EVENT_KINDS } from '../../shared/model';
import { post, put, qs } from '../lib/api';
import { dayMonth, today } from '../lib/format';
import { useAction, useGet } from '../lib/hooks';
import { useSession } from '../lib/session';
import { Empty, ErrorNote, Field, FormModal, Loading, Notice, PageHead, PersonPicker, type PersonLite, Select } from '../ui';

const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);

export default function Rota() {
  const { can } = useSession();
  const [from, setFrom] = useState(today());
  const to = addDays(from, 55);
  const { data, error, loading, reload } = useGet<any>(`/api/rota${qs({ from, to })}`);
  const [gen, setGen] = useState(false);
  const [duties, setDuties] = useState(false);
  const [cell, setCell] = useState<{ event: any; duty: any } | null>(null);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  const get = (eventId: string, dutyId: string) => data.assignments.find((a: any) => a.event_id === eventId && a.duty_role_id === dutyId);
  const groups: { name: string; duties: any[] }[] = [];
  for (const d of data.duties) {
    const g = groups.find((x) => x.name === (d.group_name ?? ''));
    if (g) g.duties.push(d);
    else groups.push({ name: d.group_name ?? '', duties: [d] });
  }
  return (
    <>
      <PageHead
        title="Rota"
        sub="Who serves at each service for the next eight weeks. Fill it automatically from the service teams, then adjust by hand."
        actions={
          can('services.edit') && (
            <>
              <button className="btn" onClick={() => setDuties(true)}>
                <Settings2 /> Duties
              </button>
              <button className="btn primary" onClick={() => setGen(true)}>
                <Sparkles /> Fill the rota
              </button>
            </>
          )
        }
      />
      <div className="toolbar">
        <button className="btn small" onClick={() => setFrom(addDays(from, -28))}>
          Earlier
        </button>
        <input className="input" type="date" style={{ width: 170 }} value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} aria-label="From" />
        <button className="btn small" onClick={() => setFrom(addDays(from, 28))}>
          Later
        </button>
      </div>
      {data.services.length === 0 ? (
        <div className="panel">
          <Empty title="No services in these weeks" action={can('services.edit') ? <button className="btn primary" onClick={() => setGen(true)}>Fill the rota</button> : undefined}>
            Filling the rota also creates the Sunday services.
          </Empty>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="t rota">
            <thead>
              <tr>
                <th>Duty</th>
                {data.services.map((s: any) => (
                  <th key={s.id}>
                    <Link to={`/services/${s.id}`}>{dayMonth(s.starts_at)}</Link>
                    <span className="sub">{s.kind === 'sunday_service' ? 'Sunday' : s.title}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {groups.map((g) =>
                g.duties.map((d, i) => (
                  <tr key={d.id}>
                    <td className="nowrap">
                      {i === 0 && g.name && <b style={{ display: 'block' }}>{g.name}</b>}
                      <span className={i === 0 && g.name ? 'muted' : 'muted'}>{d.name}</span>
                    </td>
                    {data.services.map((s: any) => {
                      const a = get(s.id, d.id);
                      return (
                        <td key={s.id}>
                          {can('services.edit') ? (
                            <button className="linkish" style={{ textDecoration: 'none', color: a ? 'var(--ink)' : 'var(--faint)', fontWeight: a ? 600 : 400 }} onClick={() => setCell({ event: s, duty: d })}>
                              {a?.name ?? 'Choose'}
                            </button>
                          ) : (
                            a?.name ?? ''
                          )}
                        </td>
                      );
                    })}
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </div>
      )}
      {gen && <Generate from={from} onClose={() => setGen(false)} onDone={reload} />}
      {duties && <DutiesForm onClose={() => setDuties(false)} onSaved={reload} />}
      {cell && (
        <AssignForm
          event={cell.event}
          duty={cell.duty}
          current={data.assignments.filter((a: any) => a.event_id === cell.event.id)}
          onClose={() => setCell(null)}
          onSaved={reload}
        />
      )}
    </>
  );
}

function AssignForm({ event, duty, current, onClose, onSaved }: { event: any; duty: any; current: any[]; onClose: () => void; onSaved: () => void }) {
  const mine = current.find((a) => a.duty_role_id === duty.id);
  const [p, setP] = useState<PersonLite | null>(mine?.person_id ? { id: mine.person_id, first_name: mine.name, last_name: '' } : null);
  const [text, setText] = useState(mine && !mine.person_id ? mine.name : '');
  const { busy, run } = useAction();
  const team = useGet<any>(duty.department_id ? `/api/departments/${duty.department_id}` : null);
  const save = (person: PersonLite | null, name: string) =>
    run(() =>
      put(`/api/rota/${event.id}`, {
        assignments: [
          ...current.filter((a) => a.duty_role_id !== duty.id).map((a) => ({ duty_role_id: a.duty_role_id, person_id: a.person_id, name: a.person_id ? null : a.name })),
          ...(person || name ? [{ duty_role_id: duty.id, person_id: person?.id ?? null, name: person ? null : name }] : []),
        ],
      }),
    ).then((r) => r && (onSaved(), onClose()));
  return (
    <FormModal title={`${duty.group_name ? duty.group_name + ' – ' : ''}${duty.name}, ${dayMonth(event.starts_at)}`} onClose={onClose} busy={busy} onSubmit={() => save(p, text)}>
      <div className="stack">
        {team.data?.members?.length > 0 && (
          <div className="chips">
            {team.data.members.map((m: any) => (
              <button type="button" key={m.id} className={`chip${p?.id === m.id ? ' on' : ''}`} onClick={() => save({ id: m.id, first_name: m.first_name, last_name: m.last_name }, '')}>
                {m.first_name} {m.last_name}
              </button>
            ))}
          </div>
        )}
        <Field label="Or anyone else">
          <PersonPicker value={p} allowText onChange={(x, t) => (setP(x), setText(t ?? ''))} />
        </Field>
        {mine && (
          <button type="button" className="btn small" style={{ justifySelf: 'start' }} onClick={() => save(null, '')}>
            Leave empty
          </button>
        )}
      </div>
    </FormModal>
  );
}

function Generate({ from, onClose, onDone }: { from: string; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ from, to: addDays(from, 27), kind: 'sunday_service', time: '07:30', overwrite: false });
  const [result, setResult] = useState<any>(null);
  const { busy, run } = useAction();
  return (
    <FormModal
      title="Fill the rota"
      submit={result ? 'Done' : 'Fill'}
      onClose={onClose}
      busy={busy}
      onSubmit={() =>
        result
          ? onClose()
          : run(() => post('/api/rota/generate', f)).then((r) => {
              if (r) {
                setResult(r);
                onDone();
              }
            })
      }
    >
      {result ? (
        <div className="stack">
          <Notice kind="ok">
            Filled {result.filled} duties across {result.services} services.
          </Notice>
          {result.emptyTeams.length > 0 && <Notice kind="warn">No one is in the team for: {result.emptyTeams.join(', ')}. Add people to those teams in Departments.</Notice>}
        </div>
      ) : (
        <div className="form-grid">
          <Field label="From">
            <input className="input" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
          </Field>
          <Field label="To">
            <input className="input" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
          </Field>
          <Field label="Services">
            <Select value={f.kind} onChange={(v) => setF({ ...f, kind: v, time: v === 'midweek_service' ? '18:30' : '07:30' })} options={EVENT_KINDS.filter((k) => ['sunday_service', 'midweek_service'].includes(k.value)).map((k) => ({ value: k.value, label: k.label }))} />
          </Field>
          <Field label="Starting time" hint="For services that don’t exist yet">
            <input className="input" type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} />
          </Field>
          <label className="check wide">
            <input type="checkbox" checked={f.overwrite} onChange={(e) => setF({ ...f, overwrite: e.target.checked })} /> Replace duties already chosen
          </label>
          <p className="wide small muted">
            Each duty goes to someone in its team, fairly: whoever did it least recently. A musician keeps the same instrument for the whole service, and no one gets two different jobs on one day if it can be avoided.
          </p>
        </div>
      )}
    </FormModal>
  );
}

function DutiesForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { data } = useGet<any>('/api/duty-roles');
  const depts = useGet<any>('/api/departments');
  const [rows, setRows] = useState<any[] | null>(null);
  const list = rows ?? data?.duties ?? null;
  const { busy, run } = useAction();
  const upd = (i: number, p: any) => setRows(list!.map((r: any, j: number) => (j === i ? { ...r, ...p } : r)));
  return (
    <FormModal
      title="Rota duties"
      wide
      onClose={onClose}
      busy={busy}
      onSubmit={() =>
        run(() => put('/api/duty-roles', { duties: list!.map((d: any) => ({ id: d.id, name: d.name, group_name: d.group_name || null, department_id: d.department_id || null, service_kinds: d.service_kinds?.length ? d.service_kinds : ['sunday_service'], active: d.active })) }), { ok: 'Saved' }).then(
          (r) => r && (onSaved(), onClose()),
        )
      }
    >
      {!list ? (
        <Loading />
      ) : (
        <div className="stack">
          <p className="small muted">Each duty is filled from the team you choose. Untick a duty to stop using it.</p>
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th>Group</th>
                  <th>Duty</th>
                  <th>Filled from</th>
                  <th>Sundays</th>
                  <th>Midweek</th>
                  <th>In use</th>
                </tr>
              </thead>
              <tbody>
                {list.map((d: any, i: number) => (
                  <tr key={d.id ?? i}>
                    <td>
                      <input className="input" value={d.group_name ?? ''} onChange={(e) => upd(i, { group_name: e.target.value })} aria-label="Group" />
                    </td>
                    <td>
                      <input className="input" value={d.name} onChange={(e) => upd(i, { name: e.target.value })} aria-label="Duty" required />
                    </td>
                    <td>
                      <Select aria-label="Team" value={d.department_id ?? ''} onChange={(v) => upd(i, { department_id: v })} placeholder="No team" options={(depts.data?.departments ?? []).map((x: any) => ({ value: x.id, label: x.name }))} />
                    </td>
                    {['sunday_service', 'midweek_service'].map((k) => (
                      <td key={k}>
                        <input type="checkbox" checked={(d.service_kinds ?? []).includes(k)} onChange={(e) => upd(i, { service_kinds: e.target.checked ? [...(d.service_kinds ?? []), k] : (d.service_kinds ?? []).filter((x: string) => x !== k) })} />
                      </td>
                    ))}
                    <td>
                      <input type="checkbox" checked={d.active} onChange={(e) => upd(i, { active: e.target.checked })} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" className="btn small" style={{ justifySelf: 'start' }} onClick={() => setRows([...list, { name: '', group_name: '', department_id: '', service_kinds: ['sunday_service'], active: true }])}>
            Add a duty
          </button>
        </div>
      )}
    </FormModal>
  );
}
