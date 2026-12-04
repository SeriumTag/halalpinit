// LOCAL ONLY: a small stand-in for Supabase so the app and tests run without an account.
// It runs the real migrations in PGlite (Postgres in Node), answers the same /rest/v1/rpc and
// /auth/v1 calls the browser makes, and prints email codes to the console instead of sending them.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const sql = (p) => readFileSync(join(ROOT, p), 'utf8');
// Marks the stand-in's unsigned tokens. Valid base64url, because the Supabase library checks the format.
const LOCAL_SIG = Buffer.from('local-only').toString('base64url');

export async function createLocalSupabase({ seed = false, log = console.log } = {}) {
  const db = new PGlite();
  await db.exec(sql('supabase/dev/auth_stub.sql'));
  for (const f of readdirSync(join(ROOT, 'supabase/migrations')).sort()) await db.exec(sql(`supabase/migrations/${f}`));

  const procs = new Map();
  async function proc(fn) {
    if (!procs.has(fn)) {
      const { rows } = await db.query(`select p.proargnames as names, array(select format_type(t, null) from unnest(p.proargtypes) t) as types
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1`, [fn]);
      procs.set(fn, rows[0] || null);
    }
    return procs.get(fn);
  }

  /** Like supabase.rpc(): returns { data } or { error: { message, code, hint, details } }. uid null = guest. */
  async function rpc(fn, args = {}, uid = null) {
    const info = /^[a-z][a-z0-9_]*$/.test(fn) ? await proc(fn) : null;
    if (!info) return { error: { message: `Could not find the function public.${fn}`, code: 'PGRST202' }, status: 404 };
    const parts = [];
    const values = [];
    for (const [n, v] of Object.entries(args || {})) {
      const i = (info.names || []).indexOf(n);
      if (i < 0) return { error: { message: `Unknown argument ${n}`, code: 'PGRST202' }, status: 404 };
      values.push(v === null || v === undefined ? null : typeof v === 'object' ? JSON.stringify(v) : v);
      parts.push(`"${n}" => $${values.length}::${info.types[i]}`);
    }
    try {
      const data = await db.transaction(async (tx) => {
        await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [uid || '']);
        await tx.exec(`set local role ${uid ? 'authenticated' : 'anon'}`);
        const { rows } = await tx.query(`select public."${fn}"(${parts.join(', ')}) as r`, values);
        return rows[0].r ?? null;
      });
      return { data };
    } catch (e) {
      return { error: { message: e.message, code: e.code, hint: e.hint || null, details: e.detail || null }, status: e.code === '42501' ? 401 : 400 };
    }
  }

  // ---------- accounts ----------
  const hash = (pw) => { const salt = randomBytes(16); return `${salt.toString('hex')}:${scryptSync(pw, salt, 32).toString('hex')}`; };
  const check = (pw, stored) => { const [s, k] = stored.split(':'); return timingSafeEqual(scryptSync(pw, Buffer.from(s, 'hex'), 32), Buffer.from(k, 'hex')); };
  const codes = new Map(); // email -> { code, type }
  const refresh = new Map();

  async function createUser(email, password, name, confirmed = true) {
    const { rows } = await db.query(`insert into auth.users (email, encrypted_password, email_confirmed_at, raw_user_meta_data)
      values ($1, $2, case when $3 then now() end, $4) returning id`, [email.toLowerCase(), hash(password), confirmed, JSON.stringify({ name })]);
    return rows[0].id;
  }
  const userBy = async (col, v) => (await db.query(`select * from auth.users where ${col === 'id' ? 'id' : 'email'} = $1`, [v])).rows[0];
  const userJson = (u) => ({
    id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email,
    email_confirmed_at: u.email_confirmed_at, confirmed_at: u.email_confirmed_at,
    user_metadata: u.raw_user_meta_data, app_metadata: { provider: 'email' }, created_at: u.created_at, updated_at: u.created_at
  });
  function session(u) {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const access = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: u.id, email: u.email, role: 'authenticated', aud: 'authenticated', exp })}.${LOCAL_SIG}`;
    const rt = randomBytes(24).toString('hex');
    refresh.set(rt, u.id);
    return { access_token: access, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: rt, user: userJson(u) };
  }
  /** Reads the user id from a local token. These tokens are unsigned: fine on your own machine, never online. */
  function uidFrom(authHeader) {
    const t = (authHeader || '').replace(/^Bearer /i, '').split('.');
    if (t.length !== 3 || t[2] !== LOCAL_SIG) return null;
    try {
      const p = JSON.parse(Buffer.from(t[1], 'base64url').toString());
      return p.exp > Date.now() / 1000 ? p.sub : null;
    } catch { return null; }
  }
  function sendCode(email, type) {
    const code = String(randomInt(0, 1e6)).padStart(6, '0');
    codes.set(email, { code, type });
    log(`[local email] ${type} code for ${email}: ${code}`);
    return code;
  }
  const fail = (status, errorCode, msg) => ({ status, body: { code: status, error_code: errorCode, msg } });

  /** Handles one /auth/v1 request the way Supabase Auth would. */
  async function auth(method, path, query, body, headers) {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (method === 'POST' && path === 'signup') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(400, 'validation_failed', 'Unable to validate email address: invalid format');
      if (typeof body.password !== 'string' || body.password.length < 8) return fail(422, 'weak_password', 'Password should be at least 8 characters.');
      const existing = await userBy('email', email);
      if (existing?.email_confirmed_at) return fail(422, 'user_already_exists', 'User already registered');
      if (!existing) await createUser(email, body.password, body.data?.name || '', false);
      sendCode(email, 'signup');
      return { status: 200, body: userJson(await userBy('email', email)) };
    }
    if (method === 'POST' && (path === 'resend' || path === 'recover')) {
      if (await userBy('email', email)) sendCode(email, path === 'recover' ? 'recovery' : 'signup');
      return { status: 200, body: {} };
    }
    if (method === 'POST' && path === 'verify') {
      const c = codes.get(email);
      const wanted = body.type === 'recovery' ? 'recovery' : 'signup';
      if (!c || c.type !== wanted || c.code !== String(body.token)) return fail(403, 'otp_expired', 'Token has expired or is invalid');
      codes.delete(email);
      await db.query('update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()) where email = $1', [email]);
      return { status: 200, body: session(await userBy('email', email)) };
    }
    if (method === 'POST' && path === 'token') {
      if (query.get('grant_type') === 'refresh_token') {
        const id = refresh.get(body.refresh_token);
        if (!id) return fail(400, 'refresh_token_not_found', 'Invalid Refresh Token');
        refresh.delete(body.refresh_token);
        return { status: 200, body: session(await userBy('id', id)) };
      }
      const u = await userBy('email', email);
      if (!u || typeof body.password !== 'string' || !check(body.password, u.encrypted_password)) {
        return fail(400, 'invalid_credentials', 'Invalid login credentials');
      }
      if (!u.email_confirmed_at) return fail(400, 'email_not_confirmed', 'Email not confirmed');
      return { status: 200, body: session(u) };
    }
    const uid = uidFrom(headers.authorization);
    if (path === 'user' && method === 'GET') {
      return uid ? { status: 200, body: userJson(await userBy('id', uid)) } : fail(401, 'no_authorization', 'Invalid token');
    }
    if (path === 'user' && method === 'PUT') {
      if (!uid) return fail(401, 'no_authorization', 'Invalid token');
      if (typeof body.password === 'string') {
        if (body.password.length < 8) return fail(422, 'weak_password', 'Password should be at least 8 characters.');
        await db.query('update auth.users set encrypted_password = $1 where id = $2', [hash(body.password), uid]);
      }
      return { status: 200, body: userJson(await userBy('id', uid)) };
    }
    if (path === 'logout') return { status: 204, body: null };
    return fail(404, 'not_found', 'Not found');
  }

  /** Stands in for Google on the local preview: signs in (creating if needed) a confirmed test person. */
  async function testLogin(email, name) {
    const e = String(email || '').trim().toLowerCase();
    if (!e.includes('@') || e.includes(' ') || e.length > 200) return { error: 'Enter a valid email.' };
    if (!(await userBy('email', e))) await createUser(e, randomBytes(16).toString('hex'), String(name || '').slice(0, 30) || 'Tester');
    return session(await userBy('email', e));
  }

  const api = { db, rpc, auth, uidFrom, createUser, sendCode, codes, testLogin };
  if (seed) await seedDemo(api);
  return api;
}

/** Made-up places, people and posts around Bugis, so there is something to look at locally. */
async function seedDemo({ db, createUser, rpc }) {
  const pw = randomBytes(12).toString('hex'); // nobody logs in as these
  const people = [];
  for (let i = 1; i <= 8; i++) people.push(await createUser(`demo${i}@example.invalid`, pw, `Demo ${i}`));
  const at = (lat, lng) => ({ lat, lng });
  const mall = { address: 'Sample Mall, 1 Sample Road', ...at(1.3000, 103.8550) };
  const pin = async (by, o) => (await rpc('create_place', { place: { dineIn: true, confident: true, unit: '', note: '', ...o } }, by)).data;
  const yes = async (p, claim, n) => { for (let i = 1; i <= n; i++) await rpc('cast_vote', { place_id: p.id, claim }, people[i]); };
  const worth = async (p, ones, twos) => {
    for (let i = 0; i < ones; i++) await rpc('set_worth', { place_id: p.id, level: 1 }, people[i]);
    for (let i = ones; i < ones + twos; i++) await rpc('set_worth', { place_id: p.id, level: 2 }, people[i]);
  };
  const a = await pin(people[0], { name: 'Demo Nasi Padang', type: 'restaurant', ...mall, level: 2, unit: '#02-14', certified: true, certBody: 'MUIS', muslimOwned: true, note: 'Get there before noon for the beef rendang.' });
  await yes(a, 'certified', 5); await yes(a, 'muslim_owned', 3); await worth(a, 2, 5);
  const b = await pin(people[1], { name: 'Demo Noodle House', type: 'stall', ...mall, level: -1, unit: '#B1-08', certified: true, certBody: 'MUIS' });
  await yes(b, 'certified', 3); await worth(b, 3, 0);
  const c = await pin(people[2], { name: 'Demo Scoops', type: 'dessert', ...mall, level: 4, unit: '#04-22', muslimOwned: true });
  await worth(c, 1, 1);
  const d = await pin(people[3], { name: 'Demo Kopi Corner', type: 'cafe', address: '12 Example Street', ...at(1.3022, 103.8592), level: 1, muslimOwned: true });
  await yes(d, 'muslim_owned', 6); await worth(d, 4, 2);
  const e = await pin(people[4], { name: 'Demo Satay Club', type: 'grill', address: '88 Example Avenue', ...at(1.2985, 103.8600), level: 1, muslimOwned: true });
  await yes(e, 'muslim_owned', 5); await rpc('cast_vote', { place_id: e.id, claim: 'lost_muslim_owned' }, people[6]);
  await pin(people[5], { name: 'Demo Burger Yard', type: 'fastfood', address: '5 Placeholder Lane', ...at(1.3048, 103.8533), level: 1, unit: '#01-03', certified: true, certBody: 'JAKIM' });
  await pin(people[6], { name: 'Demo Prawn Shack', type: 'seafood', address: '20 Placeholder Quay', ...at(1.2968, 103.8520), level: 1, certified: true, certBody: 'Other', muslimOwned: true });
  // A far-away one, to show the 2 km edge.
  await pin(people[7], { name: 'Demo Far Bakery', type: 'bakery', address: '31 Example Hill', ...at(1.3200, 103.8550), level: 3, muslimOwned: true });

  // One approved blogger with two posts.
  await rpc('apply_blogger', { pen_name: 'Makan Explorer', bio: 'Eating my way through every halal hawker in town.', site_url: 'https://example.com' }, people[1]);
  await db.query("update bloggers set status = 'approved'");
  const body = (t) => `${t}\n\n` + 'The queue moves fast and the staff are friendly. Prices are fair for the portion, and seats turn over quickly even at lunch. '.repeat(4);
  await rpc('create_post', { place_id: a.id, title: 'The rendang that made me late for work', body: body('I came for one plate and stayed for two.') }, people[1]);
  await rpc('create_post', { place_id: d.id, title: 'Kopi and kaya worth the early alarm', body: body('Thick toast, proper kaya, and kopi that wakes you up.') }, people[1]);
}
