/**
 * The few pieces of Node's crypto the server uses, rebuilt on audited pure-JS libraries
 * so the whole app can run inside the browser in demo mode.
 */
import { gcm } from '@noble/ciphers/aes.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha1 } from '@noble/hashes/legacy.js';
import { scryptAsync } from '@noble/hashes/scrypt.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { Buffer } from 'buffer';

// The browser Buffer package doesn't know base64url; the server uses it for tokens
{
  const proto = Buffer.prototype as unknown as { toString: (enc?: string, ...r: unknown[]) => string };
  const toStr = proto.toString;
  proto.toString = function (this: Buffer, enc?: string, ...r: unknown[]) {
    if (enc === 'base64url') return toStr.call(this, 'base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return toStr.call(this, enc, ...r);
  };
  const B = Buffer as unknown as { from: (v: unknown, enc?: unknown, ...r: unknown[]) => Buffer };
  const from = B.from;
  B.from = function (v: unknown, enc?: unknown, ...r: unknown[]) {
    if (enc === 'base64url' && typeof v === 'string') return from.call(Buffer, v.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    return from.call(Buffer, v, enc, ...r);
  };
}

type Data = string | Uint8Array;
const bytes = (d: Data, enc?: string) => (typeof d === 'string' ? Buffer.from(d, (enc as BufferEncoding) ?? 'utf8') : Buffer.from(d));
const out = (b: Uint8Array, enc?: string) => (enc ? Buffer.from(b).toString(enc as BufferEncoding) : Buffer.from(b));
const HASHES = { sha256, sha1 } as const;

function hasher(alg: string, key?: Uint8Array) {
  const h = HASHES[alg as keyof typeof HASHES];
  if (!h) throw new Error(`Unsupported hash ${alg}`);
  const parts: Uint8Array[] = [];
  const api = {
    update(d: Data, enc?: string) {
      parts.push(bytes(d, enc));
      return api;
    },
    digest(enc?: string) {
      const all = Buffer.concat(parts);
      return out(key ? hmac(h, key, all) : h(all), enc);
    },
  };
  return api;
}

function cipher(decrypt: boolean, key: Uint8Array, iv: Uint8Array) {
  const parts: Uint8Array[] = [];
  let tag: Uint8Array | null = null;
  return {
    update(d: Data, enc?: string) {
      parts.push(bytes(d, enc));
      return Buffer.alloc(0);
    },
    final() {
      const all = Buffer.concat(parts);
      if (decrypt) return Buffer.from(gcm(key, iv).decrypt(Buffer.concat([all, tag!])));
      const sealed = gcm(key, iv).encrypt(all);
      tag = sealed.slice(sealed.length - 16);
      return Buffer.from(sealed.slice(0, sealed.length - 16));
    },
    getAuthTag: () => Buffer.from(tag!),
    setAuthTag(t: Uint8Array) {
      tag = t;
    },
  };
}

export const cryptoShim = {
  createHash: (alg: string) => hasher(alg),
  createHmac: (alg: string, key: Data) => hasher(alg, bytes(key)),
  randomBytes: (n: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(n))),
  timingSafeEqual: (a: Uint8Array, b: Uint8Array) => {
    if (a.length !== b.length) throw new RangeError('Input buffers must have the same length');
    let d = 0;
    for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
    return d === 0;
  },
  scrypt: (pw: Data, salt: Uint8Array, len: number, o: { N: number; r: number; p: number }, cb: (e: Error | null, k?: Buffer) => void) => {
    scryptAsync(bytes(pw), salt, { N: o.N, r: o.r, p: o.p, dkLen: len }).then(
      (k) => cb(null, Buffer.from(k)),
      (e) => cb(e),
    );
  },
  createCipheriv: (_alg: string, key: Uint8Array, iv: Uint8Array) => cipher(false, key, iv),
  createDecipheriv: (_alg: string, key: Uint8Array, iv: Uint8Array) => cipher(true, key, iv),
};
