/* global supabase */
// Shared by the map app and the admin page: the database connection, accounts and small UI helpers.

export const cfg = window.HPI_CONFIG || {};
export const $ = (id) => document.getElementById(id);

const svg = (d) => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const I = {
  x: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  minus: svg('<path d="M5 12h14"/>'),
  back: svg('<path d="M15 5l-7 7 7 7"/>'),
  pin: svg('<path d="M12 21c-5-5.5-7-8-7-11.5a7 7 0 0 1 14 0C19 13 17 15.5 12 21Z"/><circle cx="12" cy="9.5" r="2"/>'),
  near: svg('<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>'),
  list: svg('<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1" fill="currentColor"/><circle cx="4.5" cy="12" r="1" fill="currentColor"/><circle cx="4.5" cy="18" r="1" fill="currentColor"/>'),
  pen: svg('<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z"/><path d="M13.5 6.5l4 4"/>'),
  user: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'),
  go: svg('<path d="M4 11.5 20 4l-7.5 16-2-6.5-6.5-2Z"/>'),
  share: svg('<path d="M14 4l7 7-7 7"/><path d="M21 11h-8a9 9 0 0 0-9 9"/>'), // curved forward arrow
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  shop: svg('<path d="M4 10v10h16V10M3 10l2-6h14l2 6M9 20v-6h6v6"/>')
};

/** Element builder. Text always goes in as text, so user content can never become markup. */
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'icon') el.insertAdjacentHTML('beforeend', v); // only ever one of the constants in I
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'style') for (const [n, x] of Object.entries(v)) el.style.setProperty(n, x);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

/** A short message at the top. action: { label, run } adds a button to it, such as Undo. */
export function toast(msg, ms = 3600, action = null) {
  const t = h('div', { class: 'toast' }, msg, action && h('button', { type: 'button', onclick: () => { t.remove(); action.run(); } }, action.label));
  const box = $('toasts');
  box.append(t);
  // Over an open pop-up too: shown again each time, so it is always on top.
  if (box.showPopover && document.querySelector('dialog[open]')) {
    box.popover = 'manual';
    if (box.matches(':popover-open')) box.hidePopover();
    box.showPopover();
  }
  setTimeout(() => t.remove(), ms);
}
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } }
};

// ---------- database ----------
export const sb = supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
  // detectSessionInUrl: Google sends people back with the session in the address.
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' }
});

/** Calls a database function. Throws an Error with .hint (login, confirm, gone, dup or a field name). */
export async function rpc(fn, args = {}) {
  let res;
  try { res = await sb.rpc(fn, args); } catch { throw new Error('No connection. Check your internet.'); }
  const { data, error } = res;
  if (!error) return data;
  if (/fetch|network/i.test(error.message || '')) throw new Error('No connection. Check your internet.');
  const needsLogin = error.hint === 'login' || error.code === '42501' || error.code === 'PGRST301';
  if (needsLogin && account.user) await refreshAccount();
  throw Object.assign(new Error(needsLogin ? 'Log in first.' : error.message || 'Something went wrong.'),
    { hint: needsLogin ? 'login' : error.hint, details: error.details });
}

// ---------- accounts ----------
/** user: the Supabase user (signed in and email confirmed). profile: name, role, blogger, claims, posts. */
export const account = { user: null, profile: null };
const listeners = new Set();
export const onAccount = (fn) => listeners.add(fn);
const emit = () => listeners.forEach((fn) => fn(account));

export async function refreshAccount() {
  const { data } = await sb.auth.getSession();
  const user = data.session?.user;
  account.user = user?.email_confirmed_at ? user : null;
  account.profile = null;
  if (account.user) {
    try { account.profile = await rpc('my_profile'); } catch { account.user = null; }
  }
  emit();
  return account;
}

/** What a Google sign-in left in the address when it came back: { ok } or { error }. */
function readSignInReturn() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (p.has('access_token')) return { ok: true };
  if (p.has('error')) return { error: p.get('error') === 'access_denied' ? 'Sign-in was cancelled.' : 'Google sign-in did not work. Try again.' };
  return null;
}

export async function startAccount() {
  const back = readSignInReturn();
  sb.auth.onAuthStateChange((event) => {
    // Calling Supabase inside this callback can deadlock, so step outside it first.
    if (['SIGNED_IN', 'SIGNED_OUT', 'USER_UPDATED'].includes(event)) setTimeout(refreshAccount, 0);
  });
  await refreshAccount();
  if (back) {
    // The tokens have been read by now. Put the person back where they started (a page such as /admin,
    // and an open place). Supabase may send everyone to the home page, so the page is restored here.
    let saved = { path: location.pathname, hash: '' };
    try {
      saved = { ...saved, ...JSON.parse(sessionStorage.getItem('returnTo') || '{}') };
      sessionStorage.removeItem('returnTo');
    } catch { /* private mode or old value */ }
    const hash = typeof saved.hash === 'string' && saved.hash.startsWith('#/') ? saved.hash : '';
    const path = typeof saved.path === 'string' && /^\/[a-z0-9/_-]*$/i.test(saved.path) ? saved.path : location.pathname;
    if (path !== location.pathname) { location.replace(path + hash); return; }
    history.replaceState(null, '', location.pathname + location.search + hash);
    if (hash) dispatchEvent(new HashChangeEvent('hashchange'));
    if (back.error) toast(back.error);
    else if (account.user) toast(`Salam, ${account.profile?.name || 'friend'}!`);
  }
}
export async function logout() {
  await sb.auth.signOut();
  await refreshAccount();
}

/** Runs `then` if signed in. Otherwise opens the sign-in sheet; after Google brings them back, they are on the same page. */
export function needLogin(then) {
  if (account.user && account.profile) then();
  else openAuth({ done: then });
}

const GOOGLE_LOGO = '<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.1 5.3-4.6 7l7.1 5.5c4.2-3.9 7.2-9.6 7.2-17z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.6 10.7l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.1-5.5c-2.2 1.5-5.1 2.4-8.8 2.4-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.6 42.6 14.6 48 24 48z"/></svg>';

/** The sign-in sheet: Google only. On the local preview (no Google there) it also offers a test account. */
export function openAuth(opts = {}) {
  const dlg = $('auth');
  const google = h('button', { class: 'btn google wide', type: 'button', icon: GOOGLE_LOGO }, 'Continue with Google');
  google.onclick = async () => {
    google.disabled = true;
    try {
      sessionStorage.setItem('returnTo', JSON.stringify({ path: location.pathname, hash: location.hash.startsWith('#/') ? location.hash : '' }));
    } catch { /* private mode */ }
    const { error } = await sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account' } }
    });
    if (error) { google.disabled = false; toast(/fetch|network/i.test(error.message) ? 'No connection. Check your internet.' : 'Google sign-in is not available right now.'); }
  };

  let local = null;
  if (cfg.localTestLogin) {
    // Only the local preview sets this: it has no Google, so this signs in as a made-up test person.
    const email = h('input', { class: 'in', type: 'email', value: 'tester@example.test', 'aria-label': 'Test email' });
    const name = h('input', { class: 'in', type: 'text', value: 'Tester', 'aria-label': 'Test name' });
    local = h('form', { class: 'form local' },
      h('p', { class: 'muted small' }, 'Local preview only: sign in as a test person.'), name, email,
      h('button', { class: 'btn soft wide', type: 'submit' }, 'Test sign-in'));
    local.addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = await fetch('/local/test-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.value, name: name.value }) }).then((x) => x.json());
      if (r.error) return toast(r.error);
      const s = await sb.auth.setSession({ access_token: r.access_token, refresh_token: r.refresh_token });
      if (s.error) return toast(s.error.message);
      await refreshAccount();
      dlg.close();
      toast(`Salam, ${account.profile?.name || 'friend'}!`);
      opts.done?.();
    });
  }

  dlg.replaceChildren(
    h('button', { class: 'icon-btn x', type: 'button', 'aria-label': 'Close', icon: I.x, onclick: () => dlg.close() }),
    h('div', { class: 'brand' }, h('img', { src: '/icon.svg', width: 56, height: 56, alt: '' }),
      h('h2', { id: 'auth-title' }, 'Join HalalPinIt'),
      h('p', null, 'Sign in to pin spots, vote and write. Browsing is open to everyone.')),
    google,
    h('p', { class: 'fine' }, 'We use your Google name and email only. Your name shows on things you pin and vote on; your email stays private. ',
      h('a', { href: '/privacy', target: '_blank', rel: 'noopener' }, 'Privacy')),
    // replaceChildren would print a missing piece as the word "null", so leave it out instead.
    ...(local ? [local] : []));
  if (!dlg.open) dlg.showModal();
  google.focus();
}
