/**
 * A tiny router on top of the standard Request/Response, with the protections every request gets:
 * size limits, JSON parsing, CSRF checks for signed-in browsers, and no caching of private data.
 */
import { ZodError, type ZodType } from 'zod';
import type { Db } from './db.js';

export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}
export const fail = (status: number, message: string, details?: unknown): never => {
  throw new HttpError(status, message, details);
};

export interface SessionUser {
  id: string;
  username: string;
  display_name: string;
  person_id: string | null;
  perms: Set<string>;
  /** true when every role that lets them see people is limited to their own groups */
  groupScoped: boolean;
  must_change_password: boolean;
  totp_enabled: boolean;
  sessionHash: string;
}

export interface ApiKeyCtx {
  id: string;
  name: string;
  scopes: Set<string>;
}

export interface Ctx {
  req: Request;
  url: URL;
  method: string;
  ip: string;
  ua: string;
  params: Record<string, string>;
  user?: SessionUser;
  apiKey?: ApiKeyCtx;
  /** headers to add to the response (cookies) */
  out: Headers;
  body<T>(schema: ZodType<T>): Promise<T>;
  query: URLSearchParams;
  q: Db;
}

type Handler = (ctx: Ctx) => Promise<unknown> | unknown;
interface Route {
  method: string;
  parts: string[];
  handler: Handler;
  /** 'public': no sign-in; 'user': a signed-in staff member (default); 'key': an API key */
  auth: 'public' | 'user' | 'key' | 'mfa';
  maxBody: number;
}

const routes: Route[] = [];

export function route(method: string, path: string, handler: Handler, opts: { auth?: Route['auth']; maxBody?: number } = {}) {
  routes.push({ method, parts: path.split('/').filter(Boolean), handler, auth: opts.auth ?? 'user', maxBody: opts.maxBody ?? 1_000_000 });
}

export function match(method: string, path: string) {
  const parts = path.split('/').filter(Boolean);
  let methodMismatch = false;
  for (const r of routes) {
    if (r.parts.length !== parts.length) continue;
    const params: Record<string, string> = {};
    let ok = true;
    for (let i = 0; i < parts.length; i++) {
      if (r.parts[i].startsWith(':')) params[r.parts[i].slice(1)] = decodeURIComponent(parts[i]);
      else if (r.parts[i] !== parts[i]) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    if (r.method !== method) {
      methodMismatch = true;
      continue;
    }
    return { route: r, params };
  }
  return methodMismatch ? 'method' : null;
}

export function json(status: number, body: unknown, headers?: Headers): Response {
  const h = new Headers(headers);
  h.set('content-type', 'application/json; charset=utf-8');
  h.set('cache-control', 'no-store');
  h.set('x-content-type-options', 'nosniff');
  return new Response(JSON.stringify(body), { status, headers: h });
}

export function parseCookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function clientIp(req: Request): string {
  return (req.headers.get('x-forwarded-for')?.split(',')[0] ?? req.headers.get('x-real-ip') ?? 'local').trim().slice(0, 64);
}

/** Reads and validates the JSON body. */
export async function readBody<T>(req: Request, schema: ZodType<T>, max: number): Promise<T> {
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > max) fail(413, 'That is too much data for one request.');
  const text = await req.text();
  if (text.length > max) fail(413, 'That is too much data for one request.');
  let data: unknown = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      fail(400, 'The request was not valid JSON.');
    }
  }
  const r = schema.safeParse(data);
  if (!r.success) throw r.error;
  return r.data;
}

export function errorResponse(e: unknown): Response {
  if (e instanceof HttpError) return json(e.status, { error: e.message, details: e.details });
  if (e instanceof ZodError) {
    const issues = e.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
    const first = issues[0];
    return json(400, { error: first ? `${first.field ? first.field + ': ' : ''}${first.message}` : 'Invalid input', issues });
  }
  const msg = (e as Error)?.message ?? String(e);
  // Unique constraint violations from Postgres → a friendly 409
  if ((e as { code?: string })?.code === '23505') return json(409, { error: 'That already exists.' });
  if ((e as { code?: string })?.code === '23503') return json(409, { error: 'That is still in use by other records.' });
  console.error('[mms] error:', e);
  return json(500, { error: process.env.NODE_ENV === 'development' || process.env.MMS_DEBUG === '1' ? msg : 'Something went wrong on the server. Try again, and tell the administrator if it keeps happening.' });
}

export { routes };
