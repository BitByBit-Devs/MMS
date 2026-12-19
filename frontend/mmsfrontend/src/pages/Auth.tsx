import { Loader2 } from 'lucide-react';
import { InstallButton } from '../pwa';
import { type FormEvent, type ReactNode, useState } from 'react';
import { post } from '../lib/api';
import { isDemo } from '../demo';
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from '../demo/accounts';
import { Field, Notice } from '../ui';

function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="auth">
      <div className="auth-art">
        <div>
          <div className="mark">
            <img src="/logo.png" alt="" />
            <span className="word">FFIM</span>
          </div>
          <h1>Every member known and cared for.</h1>
          <p>Members, ministries, services and the church’s money, kept in one place for the people who look after them.</p>
        </div>
        <div>
          <p className="small">Flourishing Field International Ministries</p>
          <InstallButton />
        </div>
        <div className="ring" />
      </div>
      <div className="auth-form">{children}</div>
    </div>
  );
}

function useSubmit(fn: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, submit };
}

export function Login({ onDone }: { onDone: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, submit } = useSubmit(async () => {
    await post('/api/auth/login', { username, password });
    onDone();
  });
  return (
    <Frame>
      <form onSubmit={submit}>
        <h2>Sign in</h2>
        {error && <Notice kind="error">{error}</Notice>}
        <Field label="Username">
          <input className="input" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus />
        </Field>
        <Field label="Password">
          <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <button className="btn primary" disabled={busy}>
          {busy && <Loader2 className="spin" />} Sign in
        </button>
        <p className="small muted">Forgot your password? Ask an administrator to reset it.</p>
        {isDemo() && (
          <div className="stack" style={{ marginTop: 8 }}>
            <h3>Try it as</h3>
            <p className="small muted">Each account sees only what its role allows. The password for all of them is {DEMO_PASSWORD}.</p>
            <div className="demo-accounts">
              {DEMO_ACCOUNTS.map((a) => (
                <button
                  type="button"
                  key={a.username}
                  onClick={() => {
                    setUsername(a.username);
                    setPassword(DEMO_PASSWORD);
                  }}
                >
                  <span>
                    <b>{a.name}</b>
                    <br />
                    <small>
                      {a.role}: {a.what}
                    </small>
                  </span>
                  <small>{a.username}</small>
                </button>
              ))}
            </div>
          </div>
        )}
      </form>
    </Frame>
  );
}

export function Mfa({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState('');
  const { busy, error, submit } = useSubmit(async () => {
    await post('/api/auth/mfa', { code: code.replace(/\s/g, '') });
    onDone();
  });
  return (
    <Frame>
      <form onSubmit={submit}>
        <h2>Two-step sign-in</h2>
        <p className="muted">Enter the 6-digit code from your authenticator app. Lost your phone? Use one of your recovery codes.</p>
        {error && <Notice kind="error">{error}</Notice>}
        <Field label="Code">
          <input className="input" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required autoFocus />
        </Field>
        <button className="btn primary" disabled={busy}>
          {busy && <Loader2 className="spin" />} Continue
        </button>
        <button type="button" className="linkish" onClick={() => post('/api/auth/logout').finally(onDone)}>
          Use a different account
        </button>
      </form>
    </Frame>
  );
}

export const PASSWORD_HINT = 'At least 10 characters. A short sentence you can remember works well.';

export function Setup({ codeRequired, onDone }: { codeRequired: boolean; onDone: () => void }) {
  const [f, setF] = useState({ display_name: '', username: '', password: '', confirm: '', code: '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const { busy, error, submit } = useSubmit(async () => {
    if (f.password !== f.confirm) throw new Error('The two passwords don’t match.');
    await post('/api/auth/setup', { display_name: f.display_name, username: f.username, password: f.password, code: f.code || undefined });
    onDone();
  });
  return (
    <Frame>
      <form onSubmit={submit}>
        <h2>Set up the system</h2>
        <p className="muted">Create the first administrator. You can add everyone else after signing in.</p>
        {error && <Notice kind="error">{error}</Notice>}
        {codeRequired && (
          <Field label="Setup code" hint="From the MMS_SETUP_CODE setting on the server.">
            <input className="input" value={f.code} onChange={set('code')} required />
          </Field>
        )}
        <Field label="Your name">
          <input className="input" value={f.display_name} onChange={set('display_name')} required autoFocus />
        </Field>
        <Field label="Username" hint="Used to sign in. Letters, numbers, dots.">
          <input className="input" autoComplete="username" value={f.username} onChange={set('username')} required />
        </Field>
        <Field label="Password" hint={PASSWORD_HINT}>
          <input className="input" type="password" autoComplete="new-password" value={f.password} onChange={set('password')} required />
        </Field>
        <Field label="Password again">
          <input className="input" type="password" autoComplete="new-password" value={f.confirm} onChange={set('confirm')} required />
        </Field>
        <button className="btn primary" disabled={busy}>
          {busy && <Loader2 className="spin" />} Create administrator
        </button>
      </form>
    </Frame>
  );
}

export function ChangePassword({ forced, onDone }: { forced?: boolean; onDone: () => void }) {
  const [f, setF] = useState({ current: '', next: '', confirm: '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const { busy, error, submit } = useSubmit(async () => {
    if (f.next !== f.confirm) throw new Error('The two new passwords don’t match.');
    await post('/api/auth/password', { current: f.current, next: f.next });
    onDone();
  });
  const form = (
    <form onSubmit={submit}>
      <h2>Choose your own password</h2>
      {forced && <p className="muted">You signed in with a temporary password. Choose one only you know before continuing.</p>}
      {error && <Notice kind="error">{error}</Notice>}
      <Field label={forced ? 'Temporary password' : 'Current password'}>
        <input className="input" type="password" autoComplete="current-password" value={f.current} onChange={set('current')} required autoFocus />
      </Field>
      <Field label="New password" hint={PASSWORD_HINT}>
        <input className="input" type="password" autoComplete="new-password" value={f.next} onChange={set('next')} required />
      </Field>
      <Field label="New password again">
        <input className="input" type="password" autoComplete="new-password" value={f.confirm} onChange={set('confirm')} required />
      </Field>
      <button className="btn primary" disabled={busy}>
        {busy && <Loader2 className="spin" />} Save password
      </button>
      {forced && (
        <button type="button" className="linkish" onClick={() => post('/api/auth/logout').finally(onDone)}>
          Sign out
        </button>
      )}
    </form>
  );
  return forced ? <Frame>{form}</Frame> : form;
}
