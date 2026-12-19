import { Copy, KeyRound, Plus, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { API_SCOPES, DAYS, PERMISSIONS } from '../../shared/model';
import { del, patch, post, put } from '../lib/api';
import { ago, dateShort, dateTime } from '../lib/format';
import { toast, useAction, useDebounced, useGet } from '../lib/hooks';
import { useSession } from '../lib/session';
import { Badge, Empty, ErrorNote, Field, FormModal, Loading, Modal, Notice, PageHead, PersonPicker, type PersonLite, SearchBox, Select, Tabs, useConfirm } from '../ui';
import { ChangePassword } from './Auth';
import { Changes } from './Person';

export default function Settings() {
  const { can } = useSession();
  const { tab = 'account' } = useParams();
  const nav = useNavigate();
  return (
    <>
      <PageHead title="Settings" />
      <Tabs
        value={tab}
        onChange={(v) => nav(`/settings/${v}`)}
        tabs={[
          { value: 'account', label: 'My account' },
          { value: 'church', label: 'Church', hidden: !can('settings.manage') },
          { value: 'members', label: 'Member fields', hidden: !can('settings.manage') },
          { value: 'public', label: 'Public page', hidden: !can('settings.manage') },
          { value: 'users', label: 'Staff accounts', hidden: !can('users.manage') },
          { value: 'roles', label: 'Roles', hidden: !can('users.manage') },
          { value: 'api', label: 'API keys', hidden: !can('api.manage') },
          { value: 'activity', label: 'Activity log', hidden: !can('audit.view') },
        ]}
      />
      {tab === 'account' && <Account />}
      {tab === 'church' && <Church />}
      {tab === 'members' && <MemberFields />}
      {tab === 'public' && <PublicPage />}
      {tab === 'users' && <Users />}
      {tab === 'roles' && <Roles />}
      {tab === 'api' && <ApiKeys />}
      {tab === 'activity' && <Activity />}
    </>
  );
}

function useSetting<T>(key: string) {
  const { data, reload } = useGet<any>('/api/settings');
  const { busy, run } = useAction();
  const value = data?.settings?.[key] as T | undefined;
  const save = (v: T) => run(() => put(`/api/settings/${key}`, v), { ok: 'Saved' }).then(reload);
  return { value, save, busy, loaded: !!data };
}

// ------------------------------------------------------------------ my account
function Account() {
  const { me, reload } = useSession();
  const sessions = useGet<any>('/api/auth/sessions');
  const [pw, setPw] = useState(false);
  const [twoStep, setTwoStep] = useState(false);
  const [off, setOff] = useState(false);
  const [password, setPassword] = useState('');
  const { busy, run } = useAction();
  return (
    <div className="grid two">
      <div className="panel panel-pad stack">
        <h2>{me!.user.display_name}</h2>
        <p className="muted">
          Signed in as <b>{me!.user.username}</b>. Roles: {me!.user.roles.join(', ') || 'none'}.
          {me!.groupScoped && ' You see only the people in the departments and cells you lead.'}
        </p>
        <div className="row">
          <button className="btn" onClick={() => setPw(true)}>
            <KeyRound /> Change password
          </button>
        </div>
        <h3 style={{ marginTop: 10 }}>Two-step sign-in</h3>
        {me!.user.totp_enabled ? (
          <>
            <Notice kind="ok">On. You need a code from your phone to sign in.</Notice>
            {!off ? (
              <button className="btn small" style={{ justifySelf: 'start' }} onClick={() => setOff(true)}>
                Turn off
              </button>
            ) : (
              <form className="row" onSubmit={(e) => (e.preventDefault(), run(() => post('/api/auth/2fa/disable', { password }), { ok: 'Two-step sign-in turned off' }).then(reload))}>
                <input className="input" type="password" style={{ maxWidth: 220 }} placeholder="Your password" value={password} onChange={(e) => setPassword(e.target.value)} required />
                <button className="btn danger" disabled={busy}>
                  Turn off
                </button>
              </form>
            )}
          </>
        ) : (
          <>
            <p className="muted small">Strongly recommended for anyone who handles money or personal details. You’ll need an authenticator app such as Google Authenticator or Microsoft Authenticator.</p>
            <button className="btn primary" style={{ justifySelf: 'start' }} onClick={() => setTwoStep(true)}>
              <ShieldCheck /> Turn on
            </button>
          </>
        )}
      </div>
      <div className="panel">
        <div className="panel-title">
          <h2>Where you’re signed in</h2>
          <button className="btn small" style={{ marginRight: 20 }} onClick={() => run(() => post('/api/auth/sessions/sign-out-others'), { ok: 'Signed out other devices' }).then(sessions.reload)}>
            Sign out others
          </button>
        </div>
        <div className="list" style={{ marginTop: 8 }}>
          {(sessions.data?.sessions ?? []).map((s: any) => (
            <div className="li" key={s.id}>
              <div>
                <b>{device(s.device)}</b> {s.current && <Badge tone="green">This device</Badge>}
                <div className="small muted">
                  Last used {ago(s.last_seen_at)} from {s.ip}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
      {pw && (
        <Modal title="Change password" onClose={() => setPw(false)}>
          <ChangePassword onDone={() => (toast('Password changed'), setPw(false))} />
        </Modal>
      )}
      {twoStep && <TwoStep onClose={() => setTwoStep(false)} onDone={reload} />}
    </div>
  );
}

const device = (ua: string) => {
  const os = /android/i.test(ua) ? 'Android' : /iphone|ipad/i.test(ua) ? 'iPhone' : /windows/i.test(ua) ? 'Windows' : /mac os/i.test(ua) ? 'Mac' : /linux/i.test(ua) ? 'Linux' : 'Unknown device';
  const br = /edg\//i.test(ua) ? 'Edge' : /chrome/i.test(ua) ? 'Chrome' : /firefox/i.test(ua) ? 'Firefox' : /safari/i.test(ua) ? 'Safari' : '';
  return `${br ? br + ' on ' : ''}${os}`;
};

function TwoStep({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [setup, setSetup] = useState<any>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const { busy, run } = useAction();
  useEffect(() => {
    run(() => post('/api/auth/2fa/setup')).then((r) => (r ? setSetup(r) : onClose()));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (codes)
    return (
      <Modal title="Save your recovery codes" onClose={() => (onDone(), onClose())} foot={<button className="btn primary" onClick={() => (onDone(), onClose())}>I’ve saved them</button>}>
        <div className="stack">
          <p>If you lose your phone, each of these codes lets you sign in once. Write them down or print them and keep them somewhere safe. They won’t be shown again.</p>
          <pre>{codes.join('\n')}</pre>
          <button className="btn small" style={{ justifySelf: 'start' }} onClick={() => navigator.clipboard.writeText(codes.join('\n')).then(() => toast('Copied'))}>
            <Copy /> Copy
          </button>
        </div>
      </Modal>
    );
  return (
    <FormModal title="Turn on two-step sign-in" submit="Turn on" onClose={onClose} busy={busy} onSubmit={() => run(() => post<any>('/api/auth/2fa/enable', { code })).then((r) => r && setCodes(r.recoveryCodes))}>
      {!setup ? (
        <Loading />
      ) : (
        <div className="stack">
          <p>1. Open your authenticator app and scan this code.</p>
          <img src={setup.qr} alt="QR code for your authenticator app" style={{ width: 200, height: 200 }} />
          <p className="small muted">
            Can’t scan? Enter this key: <code>{setup.secret}</code>
          </p>
          <Field label="2. Type the 6-digit code it shows">
            <input className="input" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required style={{ maxWidth: 180 }} />
          </Field>
        </div>
      )}
    </FormModal>
  );
}

// ------------------------------------------------------------------ church
function Church() {
  const church = useSetting<any>('church');
  const finance = useSetting<any>('finance');
  const ai = useSetting<any>('ai');
  const aiStatus = useGet<any>('/api/ai/status');
  const [f, setF] = useState<any>(null);
  useEffect(() => {
    if (church.value && !f) setF({ ...church.value, service_times: church.value.service_times ?? [] });
  }, [church.value]); // eslint-disable-line react-hooks/exhaustive-deps
  const [limit, setLimit] = useState('');
  useEffect(() => {
    if (finance.value) setLimit(String(finance.value.approval_limit));
  }, [finance.value]);
  if (!f) return <Loading />;
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="grid two">
      <form className="panel panel-pad stack" onSubmit={(e) => (e.preventDefault(), church.save({ ...f, email: f.email || null }))}>
        <h2>The church</h2>
        <div className="form-grid">
          <Field label="Name" wide>
            <input className="input" value={f.name} onChange={set('name')} required />
          </Field>
          <Field label="Short name" hint="Used in member numbers, e.g. FFIM-0042">
            <input className="input" value={f.short_name} onChange={set('short_name')} required maxLength={12} />
          </Field>
          <Field label="Phone">
            <input className="input" value={f.phone ?? ''} onChange={set('phone')} />
          </Field>
          <Field label="Email">
            <input className="input" type="email" value={f.email ?? ''} onChange={set('email')} />
          </Field>
          <Field label="Website">
            <input className="input" value={f.website ?? ''} onChange={set('website')} />
          </Field>
          <Field label="Address" wide>
            <input className="input" value={f.address ?? ''} onChange={set('address')} />
          </Field>
          <Field label="Digital address">
            <input className="input" value={f.digital_address ?? ''} onChange={set('digital_address')} />
          </Field>
          <Field label="Map link" hint="Paste from Google Maps → Share">
            <input className="input" value={f.map_url ?? ''} onChange={set('map_url')} />
          </Field>
        </div>
        <h3>Service times</h3>
        {f.service_times.map((s: any, i: number) => (
          <div className="row" key={i}>
            <input className="input" style={{ flex: 2 }} value={s.label} onChange={(e) => setF({ ...f, service_times: f.service_times.map((x: any, j: number) => (j === i ? { ...x, label: e.target.value } : x)) })} aria-label="Name" />
            <Select aria-label="Day" value={String(s.day)} onChange={(v) => setF({ ...f, service_times: f.service_times.map((x: any, j: number) => (j === i ? { ...x, day: Number(v) } : x)) })} options={DAYS.map((d, k) => ({ value: String(k), label: d }))} />
            <input className="input" type="time" style={{ width: 120 }} value={s.time} onChange={(e) => setF({ ...f, service_times: f.service_times.map((x: any, j: number) => (j === i ? { ...x, time: e.target.value } : x)) })} aria-label="Time" />
            <button type="button" className="btn ghost small" onClick={() => setF({ ...f, service_times: f.service_times.filter((_: any, j: number) => j !== i) })}>
              Remove
            </button>
          </div>
        ))}
        <button type="button" className="btn small" style={{ justifySelf: 'start' }} onClick={() => setF({ ...f, service_times: [...f.service_times, { label: '', day: 0, time: '07:30' }] })}>
          <Plus /> Add a service time
        </button>
        <div>
          <button className="btn primary" disabled={church.busy}>
            Save
          </button>
        </div>
      </form>
      <div className="stack">
        {finance.value && (
          <form className="panel panel-pad stack" onSubmit={(e) => (e.preventDefault(), finance.save({ ...finance.value, approval_limit: Number(limit) || 0 }))}>
            <h2>Money rules</h2>
            <Field label="Expenses that need a second person to approve (GH₵ and above)" hint="Finance approvers’ own entries are saved straight away.">
              <input className="input" type="number" min={0} value={limit} onChange={(e) => setLimit(e.target.value)} style={{ maxWidth: 180 }} />
            </Field>
            <label className="check">
              <input type="checkbox" checked={!!finance.value.allow_self_approval} onChange={(e) => finance.save({ ...finance.value, allow_self_approval: e.target.checked })} />
              Let people approve entries they recorded themselves (not recommended)
            </label>
            <div>
              <button className="btn primary" disabled={finance.busy}>
                Save
              </button>
            </div>
          </form>
        )}
        {ai.value && (
          <div className="panel panel-pad stack">
            <h2>AI helper</h2>
            {aiStatus.data?.providers?.length ? <Notice kind="ok">Connected: {aiStatus.data.providers.join(', ')}{aiStatus.data.voice ? ', with voice' : ''}.</Notice> : <Notice kind="warn">No AI key on the server yet. Add a free GROQ_API_KEY (or GEMINI_API_KEY / OPENROUTER_API_KEY) in the hosting settings, as the setup guide explains.</Notice>}
            <label className="check">
              <input type="checkbox" checked={ai.value.enabled} onChange={(e) => ai.save({ ...ai.value, enabled: e.target.checked })} /> Use the AI helper
            </label>
            <label className="check">
              <input type="checkbox" checked={ai.value.share_names} onChange={(e) => ai.save({ ...ai.value, share_names: e.target.checked })} />
              <span>
                Let it look up people by name
                <span className="small muted" style={{ display: 'block' }}>
                  Names and groups go to the AI provider to answer questions. Phone numbers are only shared with people allowed to see them. Turn off to keep questions to numbers and money.
                </span>
              </span>
            </label>
          </div>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ member fields
function MemberFields() {
  const labels = useSetting<string[]>('member_labels');
  const custom = useSetting<any[]>('custom_fields');
  const [label, setLabel] = useState('');
  const [field, setField] = useState({ label: '', type: 'text', options: '' });
  if (!labels.loaded) return <Loading />;
  return (
    <div className="grid two">
      <div className="panel panel-pad stack">
        <h2>Labels</h2>
        <p className="muted small">Tags you can put on anyone: choir, youth, needs a visit… Filter the people list by them.</p>
        <div className="chips">
          {(labels.value ?? []).map((l) => (
            <button key={l} className="chip" title="Remove" onClick={() => labels.save((labels.value ?? []).filter((x) => x !== l))}>
              {l} ×
            </button>
          ))}
        </div>
        <form className="row" onSubmit={(e) => (e.preventDefault(), labels.save([...(labels.value ?? []), label.trim()]).then(() => setLabel('')))}>
          <input className="input" style={{ maxWidth: 240 }} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="New label" required />
          <button className="btn">Add</button>
        </form>
      </div>
      <div className="panel panel-pad stack">
        <h2>Extra fields</h2>
        <p className="muted small">Anything else you want to record for each person, like “Hometown” or “Born again?”.</p>
        {(custom.value ?? []).length === 0 && <p className="faint">None yet.</p>}
        {(custom.value ?? []).map((c) => (
          <div className="row" key={c.key}>
            <b style={{ flex: 1 }}>{c.label}</b>
            <span className="muted small">{{ text: 'Text', number: 'Number', date: 'Date', select: `Choice: ${(c.options ?? []).join(', ')}`, yesno: 'Yes or no' }[c.type as string]}</span>
            <button className="btn ghost small" onClick={() => custom.save((custom.value ?? []).filter((x) => x.key !== c.key))}>
              Remove
            </button>
          </div>
        ))}
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            const key = field.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').replace(/^(\d)/, 'f_$1').slice(0, 30) || 'field';
            custom.save([...(custom.value ?? []), { key, label: field.label, type: field.type, ...(field.type === 'select' ? { options: field.options.split(',').map((s) => s.trim()).filter(Boolean) } : {}) }]).then(() => setField({ label: '', type: 'text', options: '' }));
          }}
        >
          <input className="input" style={{ flex: 2 }} value={field.label} onChange={(e) => setField({ ...field, label: e.target.value })} placeholder="Field name" required />
          <Select aria-label="Type" value={field.type} onChange={(v) => setField({ ...field, type: v })} options={[{ value: 'text', label: 'Text' }, { value: 'number', label: 'Number' }, { value: 'date', label: 'Date' }, { value: 'yesno', label: 'Yes or no' }, { value: 'select', label: 'Choice' }]} />
          {field.type === 'select' && <input className="input" style={{ flex: 2 }} value={field.options} onChange={(e) => setField({ ...field, options: e.target.value })} placeholder="Choices, separated by commas" />}
          <button className="btn">Add</button>
        </form>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ public page
function PublicPage() {
  const s = useSetting<any>('public_page');
  const [f, setF] = useState<any>(null);
  useEffect(() => {
    if (s.value && !f) setF({ ...s.value, giving: s.value.giving ?? [] });
  }, [s.value]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!f) return <Loading />;
  const url = `${location.origin}/welcome`;
  return (
    <form className="panel panel-pad stack" style={{ maxWidth: 820 }} onSubmit={(e) => (e.preventDefault(), s.save(f))}>
      <label className="check">
        <input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} />
        <span>
          Turn on the public page at{' '}
          <a href={url} target="_blank" rel="noreferrer">
            {url}
          </a>
          <span className="small muted" style={{ display: 'block' }}>
            Shows service times, current announcements, public events, how to give, and a card for visitors. Nothing about members is shown.
          </span>
        </span>
      </label>
      <Field label="Welcome message">
        <textarea className="input" value={f.welcome} onChange={(e) => setF({ ...f, welcome: e.target.value })} />
      </Field>
      <div className="checks">
        <label className="check">
          <input type="checkbox" checked={f.show_announcements} onChange={(e) => setF({ ...f, show_announcements: e.target.checked })} /> Announcements
        </label>
        <label className="check">
          <input type="checkbox" checked={f.show_events} onChange={(e) => setF({ ...f, show_events: e.target.checked })} /> Events
        </label>
        <label className="check">
          <input type="checkbox" checked={f.visitor_form} onChange={(e) => setF({ ...f, visitor_form: e.target.checked })} /> “I’m new here” card
        </label>
      </div>
      <h3>Ways to give</h3>
      {f.giving.map((g: any, i: number) => (
        <div className="form-grid" key={i} style={{ gridTemplateColumns: '1fr 1fr 1fr 1fr auto' }}>
          {(['label', 'name', 'number', 'details'] as const).map((k) => (
            <input key={k} className="input" placeholder={{ label: 'e.g. MTN Mobile Money', name: 'Account name', number: 'Number', details: 'Note' }[k]} value={g[k] ?? ''} onChange={(e) => setF({ ...f, giving: f.giving.map((x: any, j: number) => (j === i ? { ...x, [k]: e.target.value } : x)) })} />
          ))}
          <button type="button" className="btn ghost small" onClick={() => setF({ ...f, giving: f.giving.filter((_: any, j: number) => j !== i) })}>
            Remove
          </button>
        </div>
      ))}
      <button type="button" className="btn small" style={{ justifySelf: 'start' }} onClick={() => setF({ ...f, giving: [...f.giving, { label: '', name: '', number: '', details: '' }] })}>
        <Plus /> Add a way to give
      </button>
      <div>
        <button className="btn primary" disabled={s.busy}>
          Save
        </button>
      </div>
    </form>
  );
}

// ------------------------------------------------------------------ users
function Users() {
  const { data, error, loading, reload } = useGet<any>('/api/admin/users');
  const roles = useGet<any>('/api/admin/roles');
  const [form, setForm] = useState<any>(null);
  const [password, setPassword] = useState<{ user: string; password: string } | null>(null);
  const { run } = useAction();
  const confirm = useConfirm();
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  const reset = async (u: any) => {
    if (!(await confirm.ask(`Reset ${u.display_name}’s password?`, 'They get a temporary password and must choose a new one when they sign in. They are signed out everywhere.', 'Reset'))) return;
    const r = await run(() => post<{ password: string }>(`/api/admin/users/${u.id}/reset-password`));
    if (r) setPassword({ user: u.display_name, password: r.password });
  };
  return (
    <>
      <div className="toolbar">
        <p className="muted" style={{ flex: 1 }}>
          Everyone who signs in. What they can see and do comes from their roles. Link an account to the person’s record so leaders see their own groups.
        </p>
        <button className="btn primary" onClick={() => setForm({})}>
          <Plus /> Add staff account
        </button>
      </div>
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th>Name</th>
              <th>Roles</th>
              <th>Last sign-in</th>
              <th>Security</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {data.users.map((u: any) => (
              <tr key={u.id} style={{ opacity: u.active ? 1 : 0.55 }}>
                <td>
                  <b>{u.display_name}</b>
                  <span className="sub">
                    {u.username}
                    {u.person_name && `, ${u.person_name}`}
                  </span>
                </td>
                <td>{u.roles.map((r: any) => r.name).join(', ') || <span className="faint">No role</span>}</td>
                <td className="nowrap">{u.last_login_at ? ago(u.last_login_at) : 'Never'}</td>
                <td>
                  {!u.active && <Badge>Turned off</Badge>} {u.locked && <Badge tone="red">Locked</Badge>} {u.totp_enabled && <Badge tone="green">Two-step</Badge>} {u.must_change_password && <Badge tone="gold">Temporary password</Badge>}
                </td>
                <td className="r nowrap">
                  <button className="btn small" onClick={() => setForm(u)}>
                    Edit
                  </button>{' '}
                  <button className="btn small" onClick={() => reset(u)}>
                    Reset password
                  </button>{' '}
                  {u.locked && (
                    <button className="btn small" onClick={() => run(() => post(`/api/admin/users/${u.id}/unlock`), { ok: 'Unlocked' }).then(reload)}>
                      Unlock
                    </button>
                  )}
                  {u.totp_enabled && (
                    <button className="btn small" onClick={() => run(() => post(`/api/admin/users/${u.id}/reset-2fa`), { ok: 'Two-step sign-in removed' }).then(reload)} title="If they lost their phone and recovery codes">
                      Remove two-step
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {form && <UserForm user={form.id ? form : null} roles={roles.data?.roles ?? []} onClose={() => setForm(null)} onSaved={(pw, name) => (reload(), pw && setPassword({ user: name, password: pw }))} />}
      {password && (
        <Modal title="Temporary password" onClose={() => setPassword(null)} foot={<button className="btn primary" onClick={() => setPassword(null)}>Done</button>}>
          <div className="stack">
            <p>Give this to {password.user} in person or by phone. They’ll choose their own password when they sign in. It won’t be shown again.</p>
            <pre style={{ fontSize: 22, textAlign: 'center' }}>{password.password}</pre>
            <button className="btn small" style={{ justifySelf: 'start' }} onClick={() => navigator.clipboard.writeText(password.password).then(() => toast('Copied'))}>
              <Copy /> Copy
            </button>
          </div>
        </Modal>
      )}
      {confirm.node}
    </>
  );
}

function UserForm({ user, roles, onClose, onSaved }: { user: any; roles: any[]; onClose: () => void; onSaved: (password: string | null, name: string) => void }) {
  const [f, setF] = useState({
    display_name: user?.display_name ?? '', username: user?.username ?? '', email: user?.email ?? '', person: user?.person_id ? ({ id: user.person_id, first_name: user.person_name, last_name: '' } as PersonLite) : null,
    role_ids: (user?.roles ?? []).map((r: any) => r.id) as string[], active: user?.active ?? true,
  });
  const { busy, run } = useAction();
  return (
    <FormModal
      title={user ? `Edit ${user.display_name}` : 'Add staff account'}
      onClose={onClose}
      busy={busy}
      onSubmit={() =>
        run(async () => {
          const body = { display_name: f.display_name, username: f.username, email: f.email || null, person_id: f.person?.id ?? null, role_ids: f.role_ids, active: f.active };
          if (user) {
            await patch(`/api/admin/users/${user.id}`, body);
            onSaved(null, f.display_name);
          } else {
            const r = await post<{ password: string }>('/api/admin/users', body);
            onSaved(r.password, f.display_name);
          }
          onClose();
        }, { ok: 'Saved' })
      }
    >
      <div className="form-grid">
        <Field label="Name">
          <input className="input" value={f.display_name} onChange={(e) => setF({ ...f, display_name: e.target.value })} required />
        </Field>
        <Field label="Username" hint="What they type to sign in">
          <input className="input" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value.toLowerCase() })} required pattern="[a-z0-9._\-]{3,40}" />
        </Field>
        <Field label="Email">
          <input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </Field>
        <Field label="Their record in People" hint="Needed for leaders who see only their groups">
          <PersonPicker value={f.person} onChange={(p) => setF({ ...f, person: p })} />
        </Field>
        <Field label="Roles" wide>
          <div className="stack" style={{ gap: 6 }}>
            {roles.map((r) => (
              <label className="check" key={r.id}>
                <input type="checkbox" checked={f.role_ids.includes(r.id)} onChange={(e) => setF({ ...f, role_ids: e.target.checked ? [...f.role_ids, r.id] : f.role_ids.filter((x) => x !== r.id) })} />
                <span>
                  <b>{r.name}</b>
                  <span className="small muted" style={{ display: 'block' }}>
                    {r.description}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </Field>
        {user && (
          <label className="check wide">
            <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Can sign in (untick to turn the account off; it’s signed out at once)
          </label>
        )}
        {!user && <p className="wide small muted">A temporary password is made for them; you’ll see it once after saving.</p>}
      </div>
    </FormModal>
  );
}

// ------------------------------------------------------------------ roles
function Roles() {
  const { data, error, loading, reload } = useGet<any>('/api/admin/roles');
  const [form, setForm] = useState<any>(null);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  return (
    <>
      <div className="toolbar">
        <p className="muted" style={{ flex: 1 }}>
          A role is a set of permissions. Someone with several roles gets everything those roles allow.
        </p>
        <button className="btn primary" onClick={() => setForm({ permissions: [], scope: 'all' })}>
          <Plus /> New role
        </button>
      </div>
      <div className="stack">
        {data.roles.map((r: any) => (
          <div className="panel panel-pad" key={r.id}>
            <div className="row">
              <div style={{ flex: 1 }}>
                <h3>
                  {r.name} {r.scope === 'own_groups' && <Badge tone="blue">Own groups only</Badge>}
                </h3>
                <p className="small muted">
                  {r.description} {r.users} {r.users === 1 ? 'person' : 'people'}.
                </p>
              </div>
              <button className="btn small" onClick={() => setForm(r)}>
                Edit
              </button>
            </div>
            <p className="small" style={{ marginTop: 6 }}>
              {PERMISSIONS.filter((p) => r.permissions.includes(p.key))
                .map((p) => p.label)
                .join(', ')}
            </p>
          </div>
        ))}
      </div>
      {form && <RoleForm role={form} onClose={() => setForm(null)} onSaved={reload} />}
    </>
  );
}

function RoleForm({ role, onClose, onSaved }: { role: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: role.name ?? '', description: role.description ?? '', permissions: role.permissions as string[], scope: role.scope });
  const { busy, run } = useAction();
  const groups = [...new Set(PERMISSIONS.map((p) => p.group))];
  return (
    <FormModal
      title={role.id ? `Edit ${role.name}` : 'New role'}
      wide
      onClose={onClose}
      busy={busy}
      danger={
        role.id &&
        !role.builtin && (
          <button type="button" className="btn danger" onClick={() => run(() => del(`/api/admin/roles/${role.id}`), { ok: 'Role deleted' }).then((r) => r && (onSaved(), onClose()))}>
            Delete
          </button>
        )
      }
      onSubmit={() => run(() => (role.id ? patch(`/api/admin/roles/${role.id}`, f) : post('/api/admin/roles', f)), { ok: 'Saved' }).then((r) => r && (onSaved(), onClose()))}
    >
      <div className="form-grid">
        <Field label="Name">
          <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
        </Field>
        <Field label="Who it’s for">
          <input className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </Field>
        <Field label="Which people they see" wide>
          <Select value={f.scope} onChange={(v) => setF({ ...f, scope: v })} options={[{ value: 'all', label: 'Everyone' }, { value: 'own_groups', label: 'Only people in the departments and cells they lead' }]} />
        </Field>
        {groups.map((g) => (
          <div key={g} className="wide">
            <b className="small">{g}</b>
            <div className="stack" style={{ gap: 4, marginTop: 4 }}>
              {PERMISSIONS.filter((p) => p.group === g).map((p) => (
                <label className="check" key={p.key}>
                  <input type="checkbox" checked={f.permissions.includes(p.key)} onChange={(e) => setF({ ...f, permissions: e.target.checked ? [...f.permissions, p.key] : f.permissions.filter((x) => x !== p.key) })} />
                  {p.label}
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>
    </FormModal>
  );
}

// ------------------------------------------------------------------ API keys
function ApiKeys() {
  const { data, error, loading, reload } = useGet<any>('/api/admin/api-keys');
  const [form, setForm] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const { run } = useAction();
  const confirm = useConfirm();
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  const base = `${location.origin}/api/v1`;
  return (
    <div className="stack">
      <div className="toolbar">
        <p className="muted" style={{ flex: 1 }}>
          Keys let other church apps, like Gather, read and add people. Each key can only do what’s ticked, and everything it changes is in the activity log under its name.
        </p>
        <button className="btn primary" onClick={() => setForm(true)}>
          <Plus /> New key
        </button>
      </div>
      {data.keys.length === 0 ? (
        <div className="panel">
          <Empty title="No keys yet" />
        </div>
      ) : (
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th>Name</th>
                <th>Can</th>
                <th>Used</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {data.keys.map((k: any) => (
                <tr key={k.id} style={{ opacity: k.revoked_at ? 0.5 : 1 }}>
                  <td>
                    <b>{k.name}</b>
                    <span className="sub">
                      <code>{k.prefix}…</code> made {dateShort(k.created_at)} by {k.created_by}
                    </span>
                  </td>
                  <td className="small">{k.scopes.join(', ')}</td>
                  <td className="small nowrap">
                    {k.last_used_at ? ago(k.last_used_at) : 'Never'}
                    <span className="sub">{k.calls_24h} calls today</span>
                  </td>
                  <td className="r">
                    {k.revoked_at ? (
                      <Badge>Revoked</Badge>
                    ) : (
                      <button
                        className="btn small danger"
                        onClick={async () => {
                          if (await confirm.ask(`Revoke “${k.name}”?`, 'Apps using it stop working at once. This can’t be undone; make a new key instead.', 'Revoke', true)) run(() => post(`/api/admin/api-keys/${k.id}/revoke`), { ok: 'Revoked' }).then(reload);
                        }}
                      >
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="panel panel-pad stack">
        <h2>How to connect an app</h2>
        <p>
          Send the key in the <code>Authorization</code> header. The full reference is at{' '}
          <a href="/api/v1/openapi.json" target="_blank" rel="noreferrer">
            /api/v1/openapi.json
          </a>{' '}
          (OpenAPI 3; open it in any API tool such as Postman or Swagger Editor).
        </p>
        <pre>
          <code>{`# Check the key
curl ${base}/me -H "Authorization: Bearer mms_live_…"

# Members who changed since the last sync (page with next_cursor)
curl "${base}/people?status=member,new&updated_since=2026-12-01T00:00:00Z" \\
  -H "Authorization: Bearer mms_live_…"

# Add someone met during evangelism (returns the existing record if the phone is known)
curl -X POST ${base}/people -H "Authorization: Bearer mms_live_…" \\
  -H "content-type: application/json" \\
  -d '{"first_name":"Kofi","last_name":"Mensah","phone":"0244123456",
       "status":"contact","external_source":"gather","external_id":"house-12/family-3"}'

# Record a visit (send external_id so a retry doesn't duplicate it)
curl -X POST ${base}/people/PERSON_ID/interactions -H "Authorization: Bearer mms_live_…" \\
  -H "content-type: application/json" \\
  -d '{"kind":"visit","summary":"Visited, family of 4, open to come","external_id":"visit-981"}'`}</code>
        </pre>
        <h3>Endpoints</h3>
        <table className="t">
          <tbody>
            {[
              ['GET /me', 'Any key', 'The key’s name and permissions'],
              ['GET /people', 'people:read', 'List people. Filters: status, q, department, label, updated_since, external_source + external_id. Paged with cursor.'],
              ['GET /people/{id}', 'people:read', 'One person with departments and cell'],
              ['POST /people', 'people:write', 'Add a contact or visitor; matches existing people by phone or external id'],
              ['PATCH /people/{id}', 'people:write', 'Update contact details, move status forward, add labels. Members: only empty fields are filled.'],
              ['POST /people/{id}/interactions', 'interactions:write', 'Add a note, visit or follow-up'],
              ['GET /departments', 'groups:read', 'Departments with members and roles'],
              ['GET /cells', 'groups:read', 'Cells with members'],
              ['GET /events', 'events:read', 'Services and events with headcounts (from, to)'],
            ].map(([a, b, c]) => (
              <tr key={a}>
                <td className="nowrap">
                  <code>{a}</code>
                </td>
                <td className="nowrap small">{b}</td>
                <td className="small">{c}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="small muted">
          Phone numbers, emails, addresses and birthdays are only returned to keys with <code>people:contact</code>. Each key is limited to its set number of calls a minute (HTTP 429 with Retry-After when exceeded). Errors come back as <code>{'{ "error": "…" }'}</code>.
        </p>
      </div>
      {form && <KeyForm onClose={() => setForm(false)} onMade={(k) => (setShown(k), reload())} />}
      {shown && (
        <Modal title="Your new key" onClose={() => setShown(null)} foot={<button className="btn primary" onClick={() => setShown(null)}>I’ve stored it</button>}>
          <div className="stack">
            <Notice kind="warn">Copy it now and put it in the other app’s settings. It won’t be shown again. Treat it like a password.</Notice>
            <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{shown}</pre>
            <button className="btn small" style={{ justifySelf: 'start' }} onClick={() => navigator.clipboard.writeText(shown).then(() => toast('Copied'))}>
              <Copy /> Copy
            </button>
          </div>
        </Modal>
      )}
      {confirm.node}
    </div>
  );
}

function KeyForm({ onClose, onMade }: { onClose: () => void; onMade: (key: string) => void }) {
  const [f, setF] = useState({ name: '', scopes: ['people:read'] as string[], rate_per_minute: '120' });
  const { busy, run } = useAction();
  return (
    <FormModal title="New API key" submit="Make key" onClose={onClose} busy={busy} onSubmit={() => run(() => post<{ key: string }>('/api/admin/api-keys', { ...f, rate_per_minute: Number(f.rate_per_minute) })).then((r) => r && (onMade(r.key), onClose()))}>
      <div className="form-grid">
        <Field label="Which app" hint="e.g. Gather">
          <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
        </Field>
        <Field label="Calls per minute">
          <input className="input" type="number" min={10} max={2000} value={f.rate_per_minute} onChange={(e) => setF({ ...f, rate_per_minute: e.target.value })} />
        </Field>
        <Field label="It may" wide>
          <div className="stack" style={{ gap: 6 }}>
            {API_SCOPES.map((s) => (
              <label className="check" key={s.key}>
                <input type="checkbox" checked={f.scopes.includes(s.key)} onChange={(e) => setF({ ...f, scopes: e.target.checked ? [...f.scopes, s.key] : f.scopes.filter((x) => x !== s.key) })} />
                <span>
                  {s.label} <code className="small">{s.key}</code>
                </span>
              </label>
            ))}
          </div>
        </Field>
      </div>
    </FormModal>
  );
}

// ------------------------------------------------------------------ activity
function Activity() {
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [entity, setEntity] = useState('');
  const [via, setVia] = useState('');
  const [before, setBefore] = useState<number | null>(null);
  const [rows, setRows] = useState<any[]>([]);
  const { data, loading } = useGet<any>(`/api/audit?q=${encodeURIComponent(dq)}&entity=${entity}&via=${via}${before ? `&before=${before}` : ''}`);
  useEffect(() => {
    setRows([]);
  }, [dq, entity, via]);
  useEffect(() => {
    if (data) setRows((r) => (before ? [...r, ...data.entries] : data.entries));
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const signins = useGet<any>('/api/admin/sign-ins');
  return (
    <div className="stack">
      <p className="muted">Every change, who made it and when. Nothing here can be edited or deleted, not even by administrators.</p>
      <div className="toolbar">
        <SearchBox value={q} onChange={(v) => (setBefore(null), setQ(v))} placeholder="Search what happened or who" />
        <Select aria-label="Area" value={entity} onChange={(v) => (setBefore(null), setEntity(v))} placeholder="Everything" options={['people', 'transactions', 'events', 'users', 'roles', 'settings', 'departments', 'cells', 'accounts', 'api_keys', 'records'].map((x) => ({ value: x, label: x.replace('_', ' ') }))} />
        <Select aria-label="Through" value={via} onChange={(v) => (setBefore(null), setVia(v))} placeholder="App and API" options={[{ value: 'app', label: 'In the app' }, { value: 'api', label: 'Through the API' }, { value: 'system', label: 'System' }]} />
      </div>
      <div className="panel panel-pad">
        <div className="timeline">
          {rows.map((h) => (
            <div className="ev" key={h.id}>
              <span className="when">{dateTime(h.at)}</span>
              <div>
                {h.summary} <span className="muted small">by {h.user_name}</span>
                {h.entity === 'people' && h.entity_id && (
                  <>
                    {' '}
                    <Link className="small" to={`/people/${h.entity_id}`}>
                      open
                    </Link>
                  </>
                )}
                <Changes changes={h.changes} />
              </div>
            </div>
          ))}
        </div>
        {loading && <Loading />}
        {data?.entries?.length === 100 && (
          <button className="btn small" style={{ marginTop: 10 }} onClick={() => setBefore(Number(rows.at(-1).id))}>
            Show older
          </button>
        )}
      </div>
      <div className="panel">
        <div className="panel-title">
          <h2>Recent sign-in attempts</h2>
        </div>
        <div className="table-wrap" style={{ marginTop: 8, maxHeight: 360, overflowY: 'auto' }}>
          <table className="t">
            <tbody>
              {(signins.data?.attempts ?? []).slice(0, 60).map((a: any, i: number) => (
                <tr key={i}>
                  <td className="nowrap small">{dateTime(a.at)}</td>
                  <td>{a.username}</td>
                  <td className="small muted">{a.ip}</td>
                  <td>{a.success ? <Badge tone="green">Signed in</Badge> : <Badge tone="red">Failed</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
