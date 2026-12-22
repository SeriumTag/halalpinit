// Local preview with no accounts needed: http://localhost:3100
// Uses the local Supabase stand-in (made-up demo data, reset on every start). Email codes print here.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, dirname, extname, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { createLocalSupabase } from './local-supabase.mjs';
import { copyVendor, writeConfig, writeRobots, writeLlms } from './build.mjs';

const PORT = Number(process.env.PORT) || 3100;
const ORIGIN = `http://localhost:${PORT}`;
const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain'
};
const CSP = [
  "default-src 'self'", "script-src 'self' https://challenges.cloudflare.com", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://tiles.openfreemap.org https://tile.openstreetmap.org",
  "connect-src 'self' https://tiles.openfreemap.org https://photon.komoot.io https://nominatim.openstreetmap.org https://raw.githubusercontent.com",
  "worker-src 'self' blob:", "frame-src https://challenges.cloudflare.com", "object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'"
].join('; ');

process.env.SUPABASE_URL = ORIGIN;
process.env.SUPABASE_ANON_KEY = 'local-anon-key';
copyVendor();
writeConfig({ ...process.env, MAP_LAT: '1.3008', MAP_LNG: '103.8555', MAP_ZOOM: '16', TURNSTILE_SITE_KEY: '', LOCAL_TEST_LOGIN: '1' });
writeRobots(ORIGIN);
writeLlms(ORIGIN);
const { default: pages } = await import('../netlify/functions/pages.mjs');
const { default: sitemap } = await import('../netlify/functions/sitemap.mjs');
const { default: indexnow } = await import('../netlify/functions/indexnow.mjs');
const { default: postImage } = await import('../netlify/functions/post-image.mjs');

const local = await createLocalSupabase({ seed: true });
const adminPassword = process.env.DEV_ADMIN_PASSWORD || randomBytes(6).toString('hex');
const adminId = await local.createUser('admin@example.test', adminPassword, 'Local Admin');
await local.db.query("update profiles set role = 'admin' where id = $1", [adminId]);

const readBody = (req) => new Promise((resolve) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString() || '{}')); } catch { resolve({}); } });
});
const json = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(body === null ? '' : JSON.stringify(body));
};

createServer(async (req, res) => {
  const url = new URL(req.url, ORIGIN);
  const path = url.pathname;
  res.setHeader('Content-Security-Policy', CSP);
  try {
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    const rpcMatch = path.match(/^\/rest\/v1\/rpc\/([a-z0-9_]+)$/);
    if (rpcMatch) {
      const r = await local.rpc(rpcMatch[1], await readBody(req), local.uidFrom(req.headers.authorization));
      return r.error ? json(res, r.status || 400, r.error) : json(res, 200, r.data);
    }
    if (path === '/local/test-login' && req.method === 'POST') {
      const b = await readBody(req);
      return json(res, 200, await local.testLogin(b.email, b.name));
    }
    if (path.startsWith('/auth/v1/')) {
      const r = await local.auth(req.method, path.slice(9), url.searchParams, req.method === 'GET' ? {} : await readBody(req), req.headers);
      if (r.status === 204) { res.writeHead(204); return res.end(); }
      return json(res, r.status, r.body);
    }
    if (path.startsWith('/img/post/') || path.startsWith('/img/photo/') || path.startsWith('/img/logo/')) {
      const out = await postImage(new Request(url));
      res.writeHead(out.status, Object.fromEntries(out.headers));
      return res.end(Buffer.from(await out.arrayBuffer()));
    }
    if (/^\/(food|blog|b|halal)\/[^/]+$/.test(path) || ['/halal', '/sitemap.xml', '/api/indexnow'].includes(path)) {
      const fn = path === '/sitemap.xml' ? sitemap : path === '/api/indexnow' ? indexnow : pages;
      const out = await fn(req.method === 'POST' ? new Request(url, { method: 'POST', body: JSON.stringify(await readBody(req)) }) : new Request(url));
      res.writeHead(out.status, Object.fromEntries(out.headers));
      return res.end(await out.text());
    }
    let p;
    try { p = decodeURIComponent(path); } catch { p = '/'; }
    const file = normalize(join(PUBLIC, p === '/' ? 'index.html' : p === '/admin' ? 'admin.html' : p === '/privacy' ? 'privacy.html' : p === '/delete-account' ? 'delete-account.html' : p));
    if (!file.startsWith(PUBLIC + sep) || p.includes('\0')) { res.writeHead(404); return res.end('Not found'); }
    const body = await readFile(file).catch(() => null);
    if (!body) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch (e) {
    console.error(e);
    json(res, 500, { message: 'Local server error' });
  }
}).listen(PORT, () => {
  console.log(`HalalPinIt (local, demo data) at ${ORIGIN}`);
  console.log('No Google here: use "Test sign-in" in the app. Sign in as admin@example.test to open /admin.');
});
