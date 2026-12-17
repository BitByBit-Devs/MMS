/**
 * Sign-in for church staff.
 *  - Passwords hashed with scrypt; usernames can't be discovered by timing or messages.
 *  - Sessions: a random token in an HttpOnly, Secure, SameSite cookie; only its hash is stored.
 *  - Optional two-step sign-in (authenticator app codes, plus one-time recovery codes).
 *  - Too many wrong passwords lock the account (and slow the IP) for 15 minutes.
 */
import QRCode from 'qrcode';
import { z } from 'zod';
import { ALL_PERMISSIONS } from '../shared/model.js';
import { audit } from './audit.js';
import type { Db } from './db.js';
import { fail, parseCookies, route, type Ctx, type SessionUser } from './http.js';
import {
  decrypt, dummyHash, encrypt, hashPassword, hasSecret, newTotpSecret, otpauthUrl, passwordProblem, randomToken,
  recoveryCodes, sha256, verifyPassword, verifyTotp,
} from './security.js';

export const COOKIE = '__Host-mms_session';
const COOKIE_DEV = 'mms_session';
const SESSION_DAYS = 14;
const ABSOLUTE_DAYS = 60;
const LOCK_MINUTES = 15;
const MAX_USER_FAILS = 8;
const MAX_IP_FAILS = 30;

const secure = () => process.env.NODE_ENV === 'production' || process.env.VERCEL === '1';
const cookieName = () => (secure() ? COOKIE : COOKIE_DEV);

function setCookie(ctx: Ctx, token: string, days: number) {
  const parts = [`${cookieName()}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${Math.round(days * 86400)}`];
  if (secure()) parts.push('Secure');
  ctx.out.append('set-cookie', parts.join('; '));
}
function clearCookie(ctx: Ctx) {
  ctx.out.append('set-cookie', `${cookieName()}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure() ? '; Secure' : ''}`);
}

async function newSession(ctx: Ctx, userId: string, mfaPending: boolean) {
  const token = randomToken();
  await ctx.q.query(
    `INSERT INTO sessions (token_hash, user_id, mfa_pending, expires_at, ip, user_agent) VALUES ($1, $2, $3, now() + ($4 || ' days')::interval, $5, $6)`,
    [sha256(token), userId, mfaPending, String(mfaPending ? 0.01 : SESSION_DAYS), ctx.ip, ctx.ua.slice(0, 300)],
  );
  setCookie(ctx, token, mfaPending ? 0.01 : SESSION_DAYS);
}

/** Loads the signed-in user from the session cookie (or nothing). */
export async function loadSession(ctx: Ctx, allowMfaPending = false): Promise<SessionUser | null> {
  const token = parseCookies(ctx.req)[cookieName()];
  if (!token || token.length > 100) return null;
  const hash = sha256(token);
  const rows = await ctx.q.query<{
    user_id: string; mfa_pending: boolean; last_seen_at: Date; created_at: Date; username: string; display_name: string;
    person_id: string | null; must_change_password: boolean; totp_enabled: boolean;
  }>(
    `SELECT s.user_id, s.mfa_pending, s.last_seen_at, s.created_at, u.username, u.display_name, u.person_id, u.must_change_password, u.totp_enabled
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active`,
    [hash],
  );
  const s = rows[0];
  if (!s) return null;
  if (s.mfa_pending && !allowMfaPending) return null;
  if (Date.now() - new Date(s.created_at).getTime() > ABSOLUTE_DAYS * 864e5) return null;
  // sliding expiry, written at most once an hour
  if (Date.now() - new Date(s.last_seen_at).getTime() > 3600e3)
    await ctx.q.query(`UPDATE sessions SET last_seen_at = now(), expires_at = now() + ($2 || ' days')::interval WHERE token_hash = $1`, [hash, String(SESSION_DAYS)]);
  const roles = await ctx.q.query<{ permissions: string[]; scope: string }>(
    `SELECT r.permissions, r.scope FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1`,
    [s.user_id],
  );
  const perms = new Set<string>();
  let peopleAll = false, peopleAny = false;
  for (const r of roles) {
    for (const p of r.permissions) if ((ALL_PERMISSIONS as string[]).includes(p)) perms.add(p);
    if (r.permissions.includes('people.view')) {
      peopleAny = true;
      if (r.scope === 'all') peopleAll = true;
    }
  }
  return {
    id: s.user_id,
    username: s.username,
    display_name: s.display_name,
    person_id: s.person_id,
    perms,
    groupScoped: peopleAny && !peopleAll,
    must_change_password: s.must_change_password,
    totp_enabled: s.totp_enabled,
    sessionHash: hash,
  };
}

export function need(ctx: Ctx, ...perms: string[]) {
  if (!ctx.user) fail(401, 'Please sign in.');
  for (const p of perms) if (!ctx.user!.perms.has(p)) fail(403, 'You don’t have permission to do that.');
}
export const can = (ctx: Ctx, p: string) => !!ctx.user?.perms.has(p);

async function tooManyFails(q: Db, username: string, ip: string) {
  const [r] = await q.query<{ ip_fails: string; user_fails: string }>(
    `SELECT
       (SELECT count(*) FROM login_attempts WHERE ip = $2 AND NOT success AND at > now() - interval '${LOCK_MINUTES} minutes') AS ip_fails,
       (SELECT count(*) FROM login_attempts WHERE lower(username) = lower($1) AND NOT success AND at > now() - interval '${LOCK_MINUTES} minutes') AS user_fails`,
    [username, ip],
  );
  return Number(r.ip_fails) >= MAX_IP_FAILS || Number(r.user_fails) >= MAX_USER_FAILS;
}

async function userCount(q: Db) {
  return Number((await q.query<{ n: string }>(`SELECT count(*) AS n FROM users`))[0].n);
}

// ------------------------------------------------------------------ routes
const Login = z.object({ username: z.string().trim().min(1).max(80), password: z.string().min(1).max(200) });

route('GET', '/api/auth/status', async (ctx) => {
  const user = await loadSession(ctx, true);
  const pending = user && !(await loadSession(ctx));
  return { needsSetup: (await userCount(ctx.q)) === 0, signedIn: !!user && !pending, mfaPending: !!pending, setupCodeRequired: !!process.env.MMS_SETUP_CODE };
}, { auth: 'public' });

route('POST', '/api/auth/setup', async (ctx) => {
  const b = await ctx.body(z.object({ code: z.string().optional(), username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/, 'Letters, numbers, dots and dashes only'), display_name: z.string().trim().min(2).max(80), password: z.string() }));
  if ((await userCount(ctx.q)) > 0) fail(409, 'This system is already set up. Sign in instead.');
  if (process.env.MMS_SETUP_CODE && b.code !== process.env.MMS_SETUP_CODE) fail(403, 'Wrong setup code.');
  const problem = passwordProblem(b.password, b.username);
  if (problem) fail(400, problem);
  const [u] = await ctx.q.query<{ id: string }>(
    `INSERT INTO users (username, display_name, password_hash) VALUES ($1, $2, $3) RETURNING id`,
    [b.username, b.display_name, await hashPassword(b.password)],
  );
  await ctx.q.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE name = 'Administrator'`, [u.id]);
  await newSession(ctx, u.id, false);
  await audit(ctx.q, { user: { id: u.id, display_name: b.display_name } as SessionUser, ip: ctx.ip }, 'setup', 'users', u.id, `${b.display_name} set up the system`);
  return { ok: true };
}, { auth: 'public' });

route('POST', '/api/auth/login', async (ctx) => {
  const b = await ctx.body(Login);
  const generic = 'Wrong username or password.';
  if (await tooManyFails(ctx.q, b.username, ctx.ip)) fail(429, `Too many wrong attempts. Try again in ${LOCK_MINUTES} minutes.`);
  const [u] = await ctx.q.query<{ id: string; password_hash: string; active: boolean; totp_enabled: boolean; display_name: string; locked_until: Date | null }>(
    `SELECT id, password_hash, active, totp_enabled, display_name, locked_until FROM users WHERE lower(username) = lower($1)`,
    [b.username],
  );
  const ok = await verifyPassword(b.password, u?.password_hash ?? (await dummyHash()));
  await ctx.q.query(`INSERT INTO login_attempts (username, ip, success) VALUES ($1, $2, $3)`, [b.username.slice(0, 80), ctx.ip, ok && !!u?.active]);
  if (!u || !ok || !u.active) fail(401, generic);
  if (u.locked_until && new Date(u.locked_until) > new Date()) fail(429, 'This account is locked for a few minutes after too many attempts.');
  await ctx.q.query(`UPDATE users SET last_login_at = now(), failed_logins = 0 WHERE id = $1`, [u.id]);
  await newSession(ctx, u.id, u.totp_enabled);
  if (!u.totp_enabled) await audit(ctx.q, { user: { id: u.id, display_name: u.display_name } as SessionUser, ip: ctx.ip }, 'login', 'users', u.id, `${u.display_name} signed in`);
  return { ok: true, mfa: u.totp_enabled };
}, { auth: 'public' });

route('POST', '/api/auth/mfa', async (ctx) => {
  const b = await ctx.body(z.object({ code: z.string().trim().min(6).max(20) }));
  const u = ctx.user!;
  if (await tooManyFails(ctx.q, u.username, ctx.ip)) fail(429, `Too many wrong codes. Try again in ${LOCK_MINUTES} minutes.`);
  const [row] = await ctx.q.query<{ totp_secret: string | null; recovery_codes: string[] }>(`SELECT totp_secret, recovery_codes FROM users WHERE id = $1`, [u.id]);
  let ok = false;
  if (row?.totp_secret) ok = verifyTotp(decrypt(row.totp_secret), b.code);
  if (!ok && /-/.test(b.code)) {
    const h = sha256(b.code.toUpperCase());
    if (row.recovery_codes.includes(h)) {
      ok = true;
      await ctx.q.query(`UPDATE users SET recovery_codes = array_remove(recovery_codes, $2) WHERE id = $1`, [u.id, h]);
    }
  }
  await ctx.q.query(`INSERT INTO login_attempts (username, ip, success) VALUES ($1, $2, $3)`, [u.username, ctx.ip, ok]);
  if (!ok) fail(401, 'That code didn’t work. Check your authenticator app and try again.');
  // Replace the half-signed-in session with a full one (new token)
  await ctx.q.query(`DELETE FROM sessions WHERE token_hash = $1`, [u.sessionHash]);
  await newSession(ctx, u.id, false);
  await audit(ctx.q, ctx, 'login', 'users', u.id, `${u.display_name} signed in with a two-step code`);
  return { ok: true };
}, { auth: 'mfa' });

route('POST', '/api/auth/logout', async (ctx) => {
  const u = await loadSession(ctx, true);
  if (u) await ctx.q.query(`DELETE FROM sessions WHERE token_hash = $1`, [u.sessionHash]);
  clearCookie(ctx);
  return { ok: true };
}, { auth: 'public' });

route('GET', '/api/auth/me', async (ctx) => {
  const u = ctx.user!;
  const [church] = await ctx.q.query<{ value: unknown }>(`SELECT value FROM settings WHERE key = 'church'`);
  const roles = await ctx.q.query<{ name: string }>(`SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1 ORDER BY r.name`, [u.id]);
  return {
    user: { id: u.id, username: u.username, display_name: u.display_name, person_id: u.person_id, must_change_password: u.must_change_password, totp_enabled: u.totp_enabled, roles: roles.map((r) => r.name) },
    permissions: [...u.perms],
    groupScoped: u.groupScoped,
    church: church?.value ?? {},
    twoStepAvailable: hasSecret(),
  };
});

route('POST', '/api/auth/password', async (ctx) => {
  const b = await ctx.body(z.object({ current: z.string().max(200), next: z.string().max(200) }));
  const u = ctx.user!;
  const [row] = await ctx.q.query<{ password_hash: string }>(`SELECT password_hash FROM users WHERE id = $1`, [u.id]);
  if (!(await verifyPassword(b.current, row.password_hash))) fail(400, 'Your current password is wrong.');
  const problem = passwordProblem(b.next, u.username);
  if (problem) fail(400, problem);
  await ctx.q.query(`UPDATE users SET password_hash = $2, must_change_password = false, password_changed_at = now(), updated_at = now() WHERE id = $1`, [u.id, await hashPassword(b.next)]);
  // sign out every other device
  await ctx.q.query(`DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2`, [u.id, u.sessionHash]);
  await audit(ctx.q, ctx, 'password', 'users', u.id, `${u.display_name} changed their password`);
  return { ok: true };
});

route('POST', '/api/auth/2fa/setup', async (ctx) => {
  if (!hasSecret()) fail(400, 'Two-step sign-in needs MMS_SECRET to be set on the server first.');
  const u = ctx.user!;
  const secret = newTotpSecret();
  await ctx.q.query(`UPDATE users SET totp_secret = $2, totp_enabled = false WHERE id = $1`, [u.id, encrypt(secret)]);
  const [church] = await ctx.q.query<{ value: { short_name?: string } }>(`SELECT value FROM settings WHERE key = 'church'`);
  const url = otpauthUrl(secret, u.username, `${church?.value?.short_name ?? 'Church'} MMS`);
  return { secret, url, qr: await QRCode.toDataURL(url, { margin: 1, width: 220 }) };
});

route('POST', '/api/auth/2fa/enable', async (ctx) => {
  const b = await ctx.body(z.object({ code: z.string().trim() }));
  const u = ctx.user!;
  const [row] = await ctx.q.query<{ totp_secret: string | null }>(`SELECT totp_secret FROM users WHERE id = $1`, [u.id]);
  if (!row?.totp_secret || !verifyTotp(decrypt(row.totp_secret), b.code)) fail(400, 'That code didn’t work. Make sure your phone’s time is correct.');
  const codes = recoveryCodes();
  await ctx.q.query(`UPDATE users SET totp_enabled = true, recovery_codes = $2 WHERE id = $1`, [u.id, codes.map((c) => sha256(c))]);
  await audit(ctx.q, ctx, 'security', 'users', u.id, `${u.display_name} turned on two-step sign-in`);
  return { ok: true, recoveryCodes: codes };
});

route('POST', '/api/auth/2fa/disable', async (ctx) => {
  const b = await ctx.body(z.object({ password: z.string().max(200) }));
  const u = ctx.user!;
  const [row] = await ctx.q.query<{ password_hash: string }>(`SELECT password_hash FROM users WHERE id = $1`, [u.id]);
  if (!(await verifyPassword(b.password, row.password_hash))) fail(400, 'Wrong password.');
  await ctx.q.query(`UPDATE users SET totp_enabled = false, totp_secret = NULL, recovery_codes = '{}' WHERE id = $1`, [u.id]);
  await audit(ctx.q, ctx, 'security', 'users', u.id, `${u.display_name} turned off two-step sign-in`);
  return { ok: true };
});

route('GET', '/api/auth/sessions', async (ctx) => {
  const rows = await ctx.q.query<{ token_hash: string; created_at: Date; last_seen_at: Date; ip: string; user_agent: string }>(
    `SELECT token_hash, created_at, last_seen_at, ip, user_agent FROM sessions WHERE user_id = $1 AND expires_at > now() AND NOT mfa_pending ORDER BY last_seen_at DESC`,
    [ctx.user!.id],
  );
  return { sessions: rows.map((r) => ({ id: r.token_hash.slice(0, 16), current: r.token_hash === ctx.user!.sessionHash, created_at: r.created_at, last_seen_at: r.last_seen_at, ip: r.ip, device: r.user_agent })) };
});

route('POST', '/api/auth/sessions/sign-out-others', async (ctx) => {
  await ctx.q.query(`DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2`, [ctx.user!.id, ctx.user!.sessionHash]);
  await audit(ctx.q, ctx, 'security', 'users', ctx.user!.id, `${ctx.user!.display_name} signed out all other devices`);
  return { ok: true };
});
