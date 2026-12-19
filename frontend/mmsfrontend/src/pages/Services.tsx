import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { EVENT_KINDS } from '../../shared/model';
import { patch, post, qs } from '../lib/api';
import { count, dateLong, dayMonth, time } from '../lib/format';
import { useAction, useGet } from '../lib/hooks';
import { useSession } from '../lib/session';
import { ATTENDANCE_SERIES, BarChart } from '../ui/charts';
import { Badge, Empty, ErrorNote, Field, FormModal, Loading, PageHead, PersonPicker, type PersonLite, Select } from '../ui';

export const kindLabel = (k: string) => EVENT_KINDS.find((x) => x.value === k)?.label ?? k;

export default function Services() {
  const { can } = useSession();
  const [sp, setSp] = useSearchParams();
  const year = sp.get('year') ?? String(new Date().getFullYear());
  const kind = sp.get('kind') ?? '';
  const { data, error, loading, reload } = useGet<any>(`/api/events${qs({ from: `${year}-01-01`, to: `${year}-12-31`, kind })}`);
  const [form, setForm] = useState(false);
  const nav = useNavigate();
  const years = Array.from({ length: new Date().getFullYear() - 2019 + 1 }, (_, i) => String(new Date().getFullYear() + 1 - i));
  const events = (data?.events ?? []) as any[];
  const sundays = events.filter((e) => e.kind === 'sunday_service' && e.total != null).reverse();
  const avg = sundays.length ? Math.round(sundays.reduce((s, e) => s + e.total, 0) / sundays.length) : null;
  return (
    <>
      <PageHead
        title="Services and events"
        sub="Every service with who led what, the message, and the headcount. Events can take sign-ups online."
        actions={
          can('services.edit') && (
            <button className="btn primary" onClick={() => setForm(true)}>
              <Plus /> New service or event
            </button>
          )
        }
      />
      <div className="toolbar">
        <Select aria-label="Year" value={year} onChange={(v) => setSp({ year: v, kind })} options={years.map((y) => ({ value: y, label: y }))} />
        <Select aria-label="Kind" value={kind} onChange={(v) => setSp({ year, kind: v })} placeholder="All kinds" options={EVENT_KINDS.map((k) => ({ value: k.value, label: k.label }))} />
      </div>
      {error && <ErrorNote error={error} retry={reload} />}
      {loading && !data ? (
        <Loading />
      ) : events.length === 0 ? (
        <div className="panel">
          <Empty title={`Nothing recorded for ${year}`} />
        </div>
      ) : (
        <>
          {sundays.length > 2 && (
            <div className="panel panel-pad" style={{ marginBottom: 18 }}>
              <div className="section-head">
                <h2>Sunday attendance in {year}</h2>
                {avg != null && <span className="muted">{count(avg)} on average</span>}
              </div>
              <BarChart series={ATTENDANCE_SERIES} data={sundays.map((e) => ({ label: dayMonth(e.starts_at), title: dateLong(e.starts_at), values: { men: e.men, women: e.women, children: e.children } }))} />
            </div>
          )}
          <div className="table-wrap">
            <table className="t stack">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Service</th>
                  <th>Message</th>
                  <th className="r">Men</th>
                  <th className="r">Women</th>
                  <th className="r">Children</th>
                  <th className="r">Total</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id} className="click" onClick={() => nav(`/services/${e.id}`)}>
                    <td className="nowrap">
                      {dateLong(e.starts_at)}
                      <span className="sub">{time(e.starts_at)}</span>
                    </td>
                    <td className="m-lead">
                      <Link to={`/services/${e.id}`} onClick={(ev) => ev.stopPropagation()}>
                        {e.title}
                      </Link>
                      <span className="sub">
                        {kindLabel(e.kind) !== e.title ? kindLabel(e.kind) : ''}
                        {e.registered > 0 && ` ${e.registered} signed up`}
                        {e.roles === 0 && e.kind.endsWith('service') && ' No rota yet'}
                      </span>
                    </td>
                    <td>
                      {e.message_title}
                      {e.preacher && <span className="sub">{e.preacher}</span>}
                    </td>
                    <td className="r m-hide">{e.men ?? ''}</td>
                    <td className="r m-hide">{e.women ?? ''}</td>
                    <td className="r m-hide">{e.children ?? ''}</td>
                    <td className="r" data-m={e.total != null ? 'here' : undefined}>{e.total != null ? <b>{e.total}</b> : new Date(e.starts_at) < new Date() && e.kind.endsWith('service') ? <Badge tone="gold">Not counted</Badge> : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {form && <EventForm onClose={() => setForm(false)} onSaved={(id) => nav(`/services/${id}`)} />}
    </>
  );
}

const TITLE: Record<string, string> = { sunday_service: 'Sunday service', midweek_service: 'Midweek service', special_service: 'Special service', event: '', outreach: 'Outreach', meeting: 'Meeting' };

export function EventForm({ event, onClose, onSaved }: { event?: any; onClose: () => void; onSaved: (id: string) => void }) {
  const start = event ? new Date(event.starts_at) : null;
  const [f, setF] = useState({
    kind: event?.kind ?? 'sunday_service', title: event?.title ?? 'Sunday service', date: start ? start.toISOString().slice(0, 10) : '', time: start ? start.toISOString().slice(11, 16) : '07:30',
    end: event?.ends_at ? new Date(event.ends_at).toISOString().slice(11, 16) : '', location: event?.location ?? '', description: event?.description ?? '', message_title: event?.message_title ?? '',
    preacher: event?.preacher_id ? ({ id: event.preacher_id, first_name: event.preacher_label ?? 'Selected', last_name: '' } as PersonLite) : null, preacher_name: event?.preacher_name ?? '',
    special_activities: event?.special_activities ?? '', special_visitor: event?.special_visitor ?? '', notes: event?.notes ?? '', public: event?.public ?? false, registration_open: event?.registration_open ?? false,
    capacity: event?.capacity ? String(event.capacity) : '', fields: (event?.registration_fields ?? []) as { key: string; label: string; type: string; required?: boolean; options?: string[] }[],
  });
  const { busy, run } = useAction();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const service = f.kind.endsWith('service');
  return (
    <FormModal
      title={event ? 'Edit details' : 'New service or event'}
      wide
      onClose={onClose}
      busy={busy}
      onSubmit={() =>
        run(async () => {
          const body = {
            kind: f.kind, title: f.title, starts_at: `${f.date}T${f.time || '00:00'}:00Z`, ends_at: f.end ? `${f.date}T${f.end}:00Z` : null, location: f.location || null, description: f.description || null,
            message_title: f.message_title || null, preacher_id: f.preacher?.id ?? null, preacher_name: f.preacher ? null : f.preacher_name || null, special_activities: f.special_activities || null,
            special_visitor: f.special_visitor || null, notes: f.notes || null, public: f.public, registration_open: f.registration_open, capacity: f.capacity ? Number(f.capacity) : null,
            registration_fields: f.fields.filter((x) => x.label).map((x, i) => ({ ...x, key: x.key || `q${i + 1}` })),
          };
          if (event) {
            await patch(`/api/events/${event.id}`, body);
            onSaved(event.id);
          } else onSaved((await post<{ id: string }>('/api/events', body)).id);
          onClose();
        }, { ok: 'Saved' })
      }
    >
      <div className="form-grid">
        <Field label="Kind">
          <Select value={f.kind} onChange={(v) => setF({ ...f, kind: v, title: Object.values(TITLE).includes(f.title) || !f.title ? TITLE[v] : f.title })} options={EVENT_KINDS.map((k) => ({ value: k.value, label: k.label }))} />
        </Field>
        <Field label="Name">
          <input className="input" value={f.title} onChange={set('title')} required />
        </Field>
        <Field label="Date">
          <input className="input" type="date" value={f.date} onChange={set('date')} required />
        </Field>
        <Field label="Starts">
          <input className="input" type="time" value={f.time} onChange={set('time')} />
        </Field>
        <Field label="Ends">
          <input className="input" type="time" value={f.end} onChange={set('end')} />
        </Field>
        <Field label="Place">
          <input className="input" value={f.location} onChange={set('location')} placeholder="Church auditorium" />
        </Field>
        <Field label="Message title">
          <input className="input" value={f.message_title} onChange={set('message_title')} />
        </Field>
        <Field label="Preacher" hint="Pick a member, or type a guest's name">
          <PersonPicker value={f.preacher} allowText onChange={(p, t) => setF({ ...f, preacher: p, preacher_name: t ?? (p ? '' : f.preacher_name) })} />
        </Field>
        {service && (
          <>
            <Field label="Special activities">
              <input className="input" value={f.special_activities} onChange={set('special_activities')} placeholder="Communion, tithe…" />
            </Field>
            <Field label="Special visitor">
              <input className="input" value={f.special_visitor} onChange={set('special_visitor')} />
            </Field>
          </>
        )}
        <Field label="Description" wide>
          <textarea className="input" value={f.description} onChange={set('description')} />
        </Field>
        <div className="wide stack">
          <label className="check">
            <input type="checkbox" checked={f.public} onChange={(e) => setF({ ...f, public: e.target.checked })} />
            <span>
              Show on the church’s public page
              <span className="small muted" style={{ display: 'block' }}>
                Anyone with the link can see the name, date, place and description.
              </span>
            </span>
          </label>
          <label className="check">
            <input type="checkbox" checked={f.registration_open} onChange={(e) => setF({ ...f, registration_open: e.target.checked })} />
            <span>
              People can sign up online
              <span className="small muted" style={{ display: 'block' }}>
                They give a name and phone number, plus any questions you add.
              </span>
            </span>
          </label>
        </div>
        {f.registration_open && (
          <>
            <Field label="Places available" hint="Leave empty for no limit">
              <input className="input" type="number" min={1} value={f.capacity} onChange={set('capacity')} />
            </Field>
            <div className="wide stack" style={{ gap: 8 }}>
              <b className="small">Extra questions on the sign-up form</b>
              {f.fields.map((q, i) => (
                <div className="row" key={i}>
                  <input className="input" style={{ flex: 2 }} value={q.label} placeholder="Question" onChange={(e) => setF({ ...f, fields: f.fields.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
                  <Select aria-label="Answer type" value={q.type} onChange={(v) => setF({ ...f, fields: f.fields.map((x, j) => (j === i ? { ...x, type: v } : x)) })} options={[{ value: 'text', label: 'Text' }, { value: 'number', label: 'Number' }, { value: 'yesno', label: 'Yes or no' }, { value: 'select', label: 'Choice' }]} />
                  {q.type === 'select' && <input className="input" style={{ flex: 2 }} placeholder="Choices, separated by commas" value={(q.options ?? []).join(', ')} onChange={(e) => setF({ ...f, fields: f.fields.map((x, j) => (j === i ? { ...x, options: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) } : x)) })} />}
                  <label className="check small">
                    <input type="checkbox" checked={!!q.required} onChange={(e) => setF({ ...f, fields: f.fields.map((x, j) => (j === i ? { ...x, required: e.target.checked } : x)) })} /> Required
                  </label>
                  <button type="button" className="btn ghost small" onClick={() => setF({ ...f, fields: f.fields.filter((_, j) => j !== i) })}>
                    Remove
                  </button>
                </div>
              ))}
              <button type="button" className="btn small" style={{ justifySelf: 'start' }} onClick={() => setF({ ...f, fields: [...f.fields, { key: '', label: '', type: 'text' }] })}>
                <Plus /> Add a question
              </button>
            </div>
          </>
        )}
      </div>
    </FormModal>
  );
}
