import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** In development, serve /api/* from the same code Vercel runs in production. */
function devApi(): Plugin {
  type Loader = () => Promise<{ handle: (r: Request) => Promise<Response> }>;
  const handler = (load: Loader) => async (req: import('http').IncomingMessage, res: import('http').ServerResponse, next: () => void) => {
    if (!req.url?.startsWith('/api/')) return next();
    try {
      const { handle } = await load();
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      headers.set('x-forwarded-for', req.socket.remoteAddress ?? '127.0.0.1');
      const request = new Request(`http://${req.headers.host ?? 'localhost'}${req.url}`, {
        method: req.method,
        headers,
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
      });
      const response = await handle(request);
      res.statusCode = response.status;
      response.headers.forEach((v, k) => {
        if (k === 'set-cookie') return;
        res.setHeader(k, v);
      });
      const cookies = response.headers.getSetCookie();
      if (cookies.length) res.setHeader('set-cookie', cookies);
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (e) {
      console.error(e);
      res.statusCode = 500;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ error: 'Server error' }));
    }
  };
  return {
    name: 'mms-dev-api',
    configureServer(server) {
      server.middlewares.use(handler(() => server.ssrLoadModule('/server/app.ts') as never));
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler(async () => (await import('tsx/esm/api')).tsImport('./server/app.ts', import.meta.url) as never));
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  // Server-side settings from .env (database, AI keys) for the local dev server
  for (const [k, v] of Object.entries(env)) if (!k.startsWith('VITE_') && v && !(k in process.env)) process.env[k] = v;
  return {
    plugins: [react(), devApi()],
    server: { host: true },
    build: { chunkSizeWarningLimit: 1500 },
    // demo mode runs Postgres in the browser (PGlite); it ships its own WebAssembly files
    optimizeDeps: { exclude: ['@electric-sql/pglite'] },
  };
});
