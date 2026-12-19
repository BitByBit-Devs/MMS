/** The church's public page and event sign-up. No sign-in. */
import { CalendarDays, Loader2, MapPin, Phone } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link, useParams } from 'react-router';
import { DAYS } from '../../shared/model';
import { post } from '../lib/api';
import { dateLong, time } from '../lib/format';
import { useGet } from '../lib/hooks';
import { Field, Loading, Notice } from '../ui';

const to12 = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`;
};

export default function Public() {
  const { data, error, loading } = useGet<any>('/api/public');
  if (loading) return <Loading />;
  if (error || !data) return <div className="public"><Notice kind="error">This page isn’t available right now.</Notice></div>;
  if (!data.enabled)
    return (
      <div className="public">
        <div className="public-head">
          <img src="/logo.png" alt="" />
          <h1>{data.church.name}</h1>
        </div>
        <p className="muted">This page isn’t open yet.</p>
      </div>
    );
  const c = data.church;
  document.title = c.name;
  return (
    <div className="public">
      <div className="public-head">
        <img src="/logo.png" alt="" />
        <div>
          <h1>{c.name}</h1>
          {c.service_times?.length > 0 && <p className="muted">{c.service_times.map((s: any) => `${s.label}: ${DAYS[s.day]}s at ${to12(s.time)}`).join('. ')}</p>}
        </div>
      </div>
      {data.welcome && <p style={{ fontSize: 17, marginBottom: 24, whiteSpace: 'pre-wrap', maxWidth: '65ch' }}>{data.welcome}</p>}
      <div className="grid two">
        <div className="stack">
          {data.announcements.length > 0 && (
            <section className="panel panel-pad stack">
              <h2>Announcements</h2>
              {data.announcements.map((a: any) => (
                <div key={a.id}>
                  <h3>{a.title}</h3>
                  {a.body && <p style={{ whiteSpace: 'pre-wrap' }}>{a.body}</p>}
                </div>
              ))}
            </section>
          )}
          {data.events.length > 0 && (
            <section className="panel panel-pad stack">
              <h2>Coming up</h2>
              {data.events.map((e: any) => (
                <div key={e.slug ?? e.title + e.starts_at}>
                  <h3>{e.title}</h3>
                  <p className="small muted">
                    <CalendarDays size={14} style={{ verticalAlign: -2 }} /> {dateLong(e.starts_at)}, {time(e.starts_at)}
                    {e.location && `, ${e.location}`}
                  </p>
                  {e.description && <p>{e.description}</p>}
                  {e.registration_open && e.slug && !e.full && (
                    <Link className="btn small primary" style={{ marginTop: 6 }} to={`/e/${e.slug}`}>
                      Sign up
                    </Link>
                  )}
                  {e.full && <p className="small muted">Fully booked.</p>}
                </div>
              ))}
            </section>
          )}
          {data.giving.length > 0 && (
            <section className="panel panel-pad stack">
              <h2>Giving</h2>
              {data.giving.map((g: any, i: number) => (
                <div key={i}>
                  <b>{g.label}</b>
                  <p>
                    {[g.name, g.number].filter(Boolean).join(', ')}
                    {g.details && <span className="muted"> ({g.details})</span>}
                  </p>
                </div>
              ))}
            </section>
          )}
          <section className="panel panel-pad stack">
            <h2>Find us</h2>
            {c.address && (
              <p>
                <MapPin size={15} style={{ verticalAlign: -2 }} /> {c.address}
                {c.digital_address && ` (${c.digital_address})`}
              </p>
            )}
            {c.phone && (
              <p>
                <Phone size={15} style={{ verticalAlign: -2 }} /> <a href={`tel:${c.phone}`}>{c.phone}</a>
              </p>
            )}
            {c.map_url && /^https:\/\//.test(c.map_url) && (
              <a className="btn small" href={c.map_url} target="_blank" rel="noreferrer" style={{ justifySelf: 'start' }}>
                Open in Maps
              </a>
            )}
          </section>
        </div>
        {data.visitor_form && <VisitorCard />}
      </div>
    </div>
  );
}

function VisitorCard() {
  const [f, setF] = useState({ first_name: '', last_name: '', phone: '', email: '', area: '', how_heard: '', prayer: '', wants_visit: false, website: '' });
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setState('busy');
    setError(null);
    try {
      await post('/api/public/visitor', f);
      setState('done');
    } catch (err) {
      setError((err as Error).message);
      setState('idle');
    }
  };
  if (state === 'done')
    return (
      <section className="panel panel-pad">
        <h2>Thank you</h2>
        <p style={{ marginTop: 8 }}>We’re glad you came. Someone from the church will call you this week.</p>
      </section>
    );
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <form className="panel panel-pad stack" onSubmit={submit} style={{ alignSelf: 'start' }}>
      <h2>New here?</h2>
      <p className="muted">Leave your details and we’ll get in touch. We don’t share them with anyone.</p>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="form-grid">
        <Field label="First name">
          <input className="input" value={f.first_name} onChange={set('first_name')} required />
        </Field>
        <Field label="Surname">
          <input className="input" value={f.last_name} onChange={set('last_name')} />
        </Field>
        <Field label="Phone">
          <input className="input" type="tel" value={f.phone} onChange={set('phone')} required />
        </Field>
        <Field label="Where you live">
          <input className="input" value={f.area} onChange={set('area')} />
        </Field>
        <Field label="How you heard about us" wide>
          <input className="input" value={f.how_heard} onChange={set('how_heard')} />
        </Field>
        <Field label="Anything we can pray about?" wide>
          <textarea className="input" value={f.prayer} onChange={set('prayer')} />
        </Field>
      </div>
      <label className="check">
        <input type="checkbox" checked={f.wants_visit} onChange={(e) => setF({ ...f, wants_visit: e.target.checked })} /> I’d like someone to visit me
      </label>
      <input type="text" name="website" value={f.website} onChange={set('website')} tabIndex={-1} autoComplete="off" style={{ position: 'absolute', left: -9999 }} aria-hidden="true" />
      <button className="btn primary" disabled={state === 'busy'} style={{ justifySelf: 'start' }}>
        {state === 'busy' && <Loader2 className="spin" />} Send
      </button>
    </form>
  );
}

export function PublicEvent() {
  const { slug } = useParams();
  const { data, error, loading } = useGet<any>(`/api/public/events/${slug}`);
  const [f, setF] = useState({ name: '', phone: '', email: '', website: '' });
  const [answers, setAnswers] = useState<Record<string, string | number | boolean>>({});
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'already'>('idle');
  const [err, setErr] = useState<string | null>(null);
  if (loading) return <Loading />;
  if (error || !data) return <div className="public"><Notice kind="error">This event couldn’t be found.</Notice></div>;
  const e = data.event;
  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    setState('busy');
    setErr(null);
    try {
      const r = await post<{ already?: boolean }>(`/api/public/events/${slug}/register`, { ...f, answers });
      setState(r.already ? 'already' : 'done');
    } catch (x) {
      setErr((x as Error).message);
      setState('idle');
    }
  };
  return (
    <div className="public" style={{ maxWidth: 620 }}>
      <div className="public-head">
        <img src="/logo.png" alt="" />
        <div>
          <p className="muted">{data.church}</p>
          <h1>{e.title}</h1>
        </div>
      </div>
      <p>
        <CalendarDays size={15} style={{ verticalAlign: -2 }} /> {dateLong(e.starts_at)}, {time(e.starts_at)}
        {e.location && (
          <>
            {' '}
            <br />
            <MapPin size={15} style={{ verticalAlign: -2 }} /> {e.location}
          </>
        )}
      </p>
      {e.description && <p style={{ marginTop: 12, whiteSpace: 'pre-wrap' }}>{e.description}</p>}
      <div className="panel panel-pad" style={{ marginTop: 20 }}>
        {state === 'done' || state === 'already' ? (
          <>
            <h2>{state === 'done' ? 'You’re signed up' : 'You were already signed up'}</h2>
            <p style={{ marginTop: 8 }}>See you there.</p>
          </>
        ) : !e.registration_open ? (
          <p>Sign-up for this event is closed.</p>
        ) : e.full ? (
          <p>Sorry, this event is fully booked.</p>
        ) : (
          <form className="stack" onSubmit={submit}>
            <h2>Sign up</h2>
            {err && <Notice kind="error">{err}</Notice>}
            <Field label="Full name">
              <input className="input" value={f.name} onChange={(x) => setF({ ...f, name: x.target.value })} required />
            </Field>
            <Field label="Phone">
              <input className="input" type="tel" value={f.phone} onChange={(x) => setF({ ...f, phone: x.target.value })} required />
            </Field>
            <Field label="Email (optional)">
              <input className="input" type="email" value={f.email} onChange={(x) => setF({ ...f, email: x.target.value })} />
            </Field>
            {(e.registration_fields ?? []).map((q: any) => (
              <Field key={q.key} label={`${q.label}${q.required ? '' : ' (optional)'}`}>
                {q.type === 'select' ? (
                  <select className="input" required={q.required} value={String(answers[q.key] ?? '')} onChange={(x) => setAnswers({ ...answers, [q.key]: x.target.value })}>
                    <option value="">Choose…</option>
                    {(q.options ?? []).map((o: string) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                ) : q.type === 'yesno' ? (
                  <select className="input" required={q.required} value={answers[q.key] == null ? '' : answers[q.key] ? 'yes' : 'no'} onChange={(x) => setAnswers({ ...answers, [q.key]: x.target.value === 'yes' })}>
                    <option value="">Choose…</option>
                    <option value="yes">Yes</option>
                    <option value="no">No</option>
                  </select>
                ) : (
                  <input className="input" type={q.type === 'number' ? 'number' : 'text'} required={q.required} value={String(answers[q.key] ?? '')} onChange={(x) => setAnswers({ ...answers, [q.key]: q.type === 'number' ? Number(x.target.value) : x.target.value })} />
                )}
              </Field>
            ))}
            <input type="text" value={f.website} onChange={(x) => setF({ ...f, website: x.target.value })} tabIndex={-1} autoComplete="off" style={{ position: 'absolute', left: -9999 }} aria-hidden="true" />
            <button className="btn primary" disabled={state === 'busy'} style={{ justifySelf: 'start' }}>
              {state === 'busy' && <Loader2 className="spin" />} Sign up
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
