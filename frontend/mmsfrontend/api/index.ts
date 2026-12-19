// The app's only Vercel function. Every /api/* address is sent here (see vercel.json).
// All the logic is in /server/app.ts.
import { handle } from '../server/app.js';

export const GET = (request: Request) => handle(request);
export const POST = (request: Request) => handle(request);
export const PATCH = (request: Request) => handle(request);
export const PUT = (request: Request) => handle(request);
export const DELETE = (request: Request) => handle(request);
export const OPTIONS = (request: Request) => handle(request);
