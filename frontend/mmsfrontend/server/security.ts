/**
 * Cryptography helpers: password hashing (scrypt), random tokens, hashing, encryption of
 * two-step secrets (AES-256-GCM), and TOTP codes (the 6-digit codes from an authenticator app).
 */
import * as nodeCrypto from 'node:crypto';

// In demo mode (the whole app running inside the browser) a small stand-in replaces Node's crypto.
type CryptoLike = typeof nodeCrypto;
const C = (): CryptoLike => (globalThis as { __MMS_CRYPTO__?: CryptoLike }).__MMS_CRYPTO__ ?? nodeCrypto;
const createHash: CryptoLike['createHash'] = (...a) => C().createHash(...a);
const createHmac: CryptoLike['createHmac'] = (...a) => C().createHmac(...a);
const createCipheriv = ((...a: Parameters<CryptoLike['createCipheriv']>) => C().createCipheriv(...a)) as CryptoLike['createCipheriv'];
const createDecipheriv = ((...a: Parameters<CryptoLike['createDecipheriv']>) => C().createDecipheriv(...a)) as CryptoLike['createDecipheriv'];
const randomBytes = (n: number): Buffer => C().randomBytes(n);
const timingSafeEqual = (a: Buffer, b: Buffer) => C().timingSafeEqual(a, b);
const scrypt = (pw: string, salt: Buffer, len: number, opts: object) =>
  new Promise<Buffer>((resolve, reject) => C().scrypt(pw, salt, len, opts, (err, key) => (err ? reject(err) : resolve(key))));

const N = Number(process.env.MMS_SCRYPT_N) || 32768, R = 8, P = 1, LEN = 64;

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(pw, salt, LEN, { N, r: R, p: P, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`;
}

/** A hash to compare against when the username doesn't exist, so timing doesn't reveal valid usernames. */
let dummy: Promise<string> | null = null;
export function dummyHash() {
  dummy ??= hashPassword(randomBytes(12).toString('hex'));
  return dummy;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, salt, hash] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const want = Buffer.from(hash, 'base64');
  const got = await scrypt(pw, Buffer.from(salt, 'base64'), want.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024 });
  return got.length === want.length && timingSafeEqual(got, want);
}

const COMMON = new Set(['password', 'password1', '12345678', '123456789', '1234567890', 'qwertyuiop', 'iloveyou', 'jesuslovesme', 'church123', 'ffim1234', 'welcome123', 'admin1234', 'letmein123', 'passw0rd']);

/** Returns why a password isn't good enough, or null if it's fine. */
export function passwordProblem(pw: string, username?: string): string | null {
  if (pw.length < 10) return 'Use at least 10 characters.';
  if (pw.length > 200) return 'That password is too long.';
  if (COMMON.has(pw.toLowerCase())) return 'That password is too common.';
  if (username && pw.toLowerCase().includes(username.toLowerCase())) return 'Don’t put your username in your password.';
  if (/^(.)\1+$/.test(pw)) return 'That password is too easy to guess.';
  return null;
}

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

// ------------------------------------------------------------------ encryption of stored secrets
function key(): Buffer {
  const secret = process.env.MMS_SECRET;
  if (!secret || secret.length < 16) throw new Error('MMS_SECRET must be set (at least 16 characters) to use two-step sign-in.');
  return createHash('sha256').update('mms-totp:' + secret).digest();
}
export const hasSecret = () => !!process.env.MMS_SECRET && process.env.MMS_SECRET.length >= 16;

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join('.');
}
export function decrypt(blob: string): string {
  const [v, iv, tag, data] = blob.split('.');
  if (v !== 'v1') throw new Error('Unknown secret format');
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}

// ------------------------------------------------------------------ TOTP (RFC 6238)
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(buf: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function unbase32(s: string): Buffer {
  const clean = s.replace(/=+$/, '').toUpperCase().replace(/\s/g, '');
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) continue;
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const newTotpSecret = () => base32(randomBytes(20));

export function totpAt(secret: string, step: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', unbase32(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, '0');
}

/** Accepts the code for now, 30 seconds ago or 30 seconds ahead (phone clocks drift). */
export function verifyTotp(secret: string, code: string, now = Date.now()): boolean {
  const c = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return false;
  const step = Math.floor(now / 30000);
  for (const d of [-1, 0, 1]) {
    const want = Buffer.from(totpAt(secret, step + d));
    if (timingSafeEqual(want, Buffer.from(c))) return true;
  }
  return false;
}

export const otpauthUrl = (secret: string, account: string, issuer: string) =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;

export function recoveryCodes(n = 8): string[] {
  return Array.from({ length: n }, () => {
    const s = randomBytes(6).toString('hex').toUpperCase();
    return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
  });
}
