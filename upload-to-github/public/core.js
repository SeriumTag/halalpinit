/* global supabase, turnstile */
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
  share: svg('<path d="M12 15V4M8 7.5 12 3.5l4 4M5 13v6h14v-6"/>'),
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

export function toast(msg) {
  const t = h('div', { class: 'toast' }, msg);
  $('toasts').append(t);
  setTimeout(() => t.remove(), 3600);
}
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } }
};

// ---------- database ----------
export const sb = supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
  // detectSessionInUrl: the confirm and reset links in emails come back with the session in the address.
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
/** What an email link left in the address: { kind: 'signup' | 'recovery' | 'error', message }. */
function readEmailLink() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (!p.has('access_token') && !p.has('error')) return null;
  if (p.has('error')) {
    return {
      kind: 'error',
      message: p.get('error_code') === 'otp_expired'
        ? 'That email link has expired or was already used. Log in to get a new one.'
        : 'That email link did not work. Log in to try again.'
    };
  }
  return { kind: p.get('type') === 'recovery' ? 'recovery' : 'signup' };
}

export async function startAccount() {
  const link = readEmailLink();
  sb.auth.onAuthStateChange((event) => {
    // Calling Supabase inside this callback can deadlock, so step outside it first.
    if (['SIGNED_IN', 'SIGNED_OUT', 'USER_UPDATED'].includes(event)) setTimeout(refreshAccount, 0);
    if (event === 'PASSWORD_RECOVERY') setTimeout(() => openAuth('newpass'), 0);
  });
  await refreshAccount();
  if (link) {
    // Keep the address bar tidy: the tokens have been read by now.
    history.replaceState(null, '', location.pathname + location.search);
    if (link.kind === 'error') toast(link.message);
    else if (link.kind === 'signup' && account.user) toast(`Email confirmed. Salam, ${account.profile?.name || 'friend'}!`);
    else if (link.kind === 'recovery' && account.user && !$('auth').open) openAuth('newpass');
  }
}
export async function logout() {
  await sb.auth.signOut();
  await refreshAccount();
}

/** Runs `then` if signed in. Otherwise opens the log-in sheet and runs it after. */
export function needLogin(then) {
  if (account.user && account.profile) then();
  else openAuth('login', { done: then });
}

// ---------- the log-in / sign-up / code sheet ----------
let captchaReady;
function captcha(box) {
  if (!cfg.turnstileSiteKey) return { token: () => undefined, reset() {} };
  captchaReady ||= new Promise((resolve, reject) => {
    const s = h('script', { src: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', async: true });
    s.onload = resolve; s.onerror = reject;
    document.head.append(s);
  });
  let token = '';
  let id;
  captchaReady.then(() => { id = turnstile.render(box, { sitekey: cfg.turnstileSiteKey, callback: (t) => { token = t; }, 'expired-callback': () => { token = ''; } }); })
    .catch(() => box.replaceChildren('Could not load the robot check. Refresh and try again.'));
  return { token: () => token || undefined, reset() { token = ''; if (id !== undefined) turnstile.reset(id); } };
}

const AUTH_ERRORS = {
  invalid_credentials: 'Email or password is not right.',
  otp_expired: 'That code is wrong or has expired. Check the newest email, or send a new code.',
  weak_password: 'Use a password with at least 8 characters.',
  user_already_exists: 'That email already has an account. Log in instead.',
  over_email_send_rate_limit: 'Too many emails just now. Wait a minute, then try again.',
  over_request_rate_limit: 'Too many tries. Wait a minute, then try again.',
  captcha_failed: 'The robot check failed. Try again.',
  validation_failed: 'Enter a valid email.'
};
const authMessage = (e) => AUTH_ERRORS[e?.code] || (/fetch|network/i.test(e?.message) ? 'No connection. Check your internet.' : e?.message || 'Something went wrong.');

/**
 * mode: login | signup | forgot | code | newpass.
 * opts: { done, email, purpose: 'signup' | 'recovery' }
 */
export function openAuth(mode, opts = {}) {
  const dlg = $('auth');
  const go = (m, o = {}) => openAuth(m, { ...opts, ...o });
  const fields = {};
  const field = (id, label, props) => (fields[id] = h('div', { class: 'field' },
    h('label', { for: `a-${id}` }, label), h('input', { class: 'in', id: `a-${id}`, name: id, ...props })));
  const errorAt = (id, msg) => (fields[id] || fields.last).append(h('p', { class: 'err', role: 'alert' }, msg));
  const box = h('div', { class: 'captcha' });
  const robot = ['login', 'signup', 'forgot', 'code'].includes(mode) ? captcha(box) : null;
  const submit = h('button', { class: 'btn primary wide', type: 'submit' });
  const form = h('form', { class: 'form', novalidate: true });
  let title; let sub; let foot = null;

  if (mode === 'signup') {
    title = 'Join Food Paradise'; sub = 'We will email you a 6-digit code to check it is really you.';
    form.append(field('name', 'Your name', { type: 'text', autocomplete: 'nickname', maxlength: 30 }),
      field('email', 'Email', { type: 'email', autocomplete: 'email', inputmode: 'email', value: opts.email }),
      field('password', 'Password (8 characters or more)', { type: 'password', autocomplete: 'new-password' }));
    submit.textContent = 'Sign up';
    foot = h('p', { class: 'swap' }, 'Have an account? ', h('button', { class: 'link', type: 'button', onclick: () => go('login') }, 'Log in'));
  } else if (mode === 'login') {
    title = 'Welcome back'; sub = 'Log in to pin spots, vote and write.';
    form.append(field('email', 'Email', { type: 'email', autocomplete: 'email', inputmode: 'email', value: opts.email }),
      field('password', 'Password', { type: 'password', autocomplete: 'current-password' }));
    submit.textContent = 'Log in';
    foot = h('p', { class: 'swap' }, h('button', { class: 'link', type: 'button', onclick: () => go('forgot') }, 'Forgot password?'),
      h('br'), 'New here? ', h('button', { class: 'link', type: 'button', onclick: () => go('signup') }, 'Sign up'));
  } else if (mode === 'forgot') {
    title = 'Reset your password'; sub = 'We will email you a 6-digit code.';
    form.append(field('email', 'Email', { type: 'email', autocomplete: 'email', inputmode: 'email', value: opts.email }));
    submit.textContent = 'Send code';
    foot = h('p', { class: 'swap' }, h('button', { class: 'link', type: 'button', onclick: () => go('login') }, 'Back to log in'));
  } else if (mode === 'code') {
    title = 'Check your email';
    sub = opts.purpose === 'recovery'
      ? `We sent an email to ${opts.email}. Tap the link in it to choose a new password. If it shows a 6-digit code instead, enter it here.`
      : `We sent an email to ${opts.email}. Tap the confirm link in it and you are in. If it shows a 6-digit code instead, enter it here.`;
    form.append(field('token', 'Code (only if your email has one)', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 10, pattern: '[0-9]*', class: 'in code' }));
    submit.textContent = 'Confirm';
    const resend = h('button', { class: 'link', type: 'button' }, 'Send the email again');
    let wait = 0;
    const tick = () => { resend.disabled = wait > 0; resend.textContent = wait > 0 ? `Send the email again (${wait}s)` : 'Send the email again'; if (wait-- > 0) setTimeout(tick, 1000); };
    resend.onclick = async () => {
      const r = opts.purpose === 'recovery'
        ? await sb.auth.resetPasswordForEmail(opts.email, { captchaToken: robot.token(), redirectTo: location.origin })
        : await sb.auth.resend({ type: 'signup', email: opts.email, options: { captchaToken: robot.token(), emailRedirectTo: location.origin } });
      robot.reset();
      if (r.error) toast(authMessage(r.error));
      else { toast('Email sent again.'); wait = 60; tick(); }
    };
    wait = opts.justSent ? 60 : 0; tick();
    foot = h('p', { class: 'swap' }, 'Not there? Check spam. ', resend, h('br'),
      h('button', { class: 'link', type: 'button', onclick: () => go(opts.purpose === 'recovery' ? 'forgot' : 'signup') }, 'Use a different email'));
  } else {
    title = 'Choose a new password'; sub = 'You are in. Pick a password you will remember.';
    form.append(field('password', 'New password (8 characters or more)', { type: 'password', autocomplete: 'new-password' }));
    submit.textContent = 'Save password';
  }
  fields.last = form.lastElementChild;
  if (robot) form.append(box);
  form.append(submit);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    form.querySelectorAll('.err').forEach((x) => x.remove());
    const v = Object.fromEntries(new FormData(form));
    const email = (v.email || opts.email || '').trim().toLowerCase();
    if (v.email !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return errorAt('email', 'Enter a valid email.');
    if (v.password !== undefined && (mode === 'signup' || mode === 'newpass') && v.password.length < 8) return errorAt('password', AUTH_ERRORS.weak_password);
    if (mode === 'signup' && (v.name || '').trim().length < 2) return errorAt('name', 'Tell us what to call you.');
    if (mode === 'code' && !/^\d{6,10}$/.test((v.token || '').trim())) return errorAt('token', 'Enter the code from the email.');
    submit.disabled = true;
    const captchaToken = robot?.token();
    let r;
    if (mode === 'signup') r = await sb.auth.signUp({ email, password: v.password, options: { data: { name: v.name.trim() }, captchaToken, emailRedirectTo: location.origin } });
    else if (mode === 'login') r = await sb.auth.signInWithPassword({ email, password: v.password, options: { captchaToken } });
    else if (mode === 'forgot') r = await sb.auth.resetPasswordForEmail(email, { captchaToken, redirectTo: location.origin });
    else if (mode === 'code') r = await sb.auth.verifyOtp({ email, token: v.token.trim(), type: opts.purpose === 'recovery' ? 'recovery' : 'email' });
    else r = await sb.auth.updateUser({ password: v.password });
    submit.disabled = false;
    robot?.reset();

    if (r.error) {
      if (mode === 'login' && r.error.code === 'email_not_confirmed') {
        // Registered but never confirmed: send a fresh code and ask for it.
        const again = await sb.auth.resend({ type: 'signup', email, options: { captchaToken: robot?.token(), emailRedirectTo: location.origin } });
        return go('code', { email, purpose: 'signup', justSent: !again.error });
      }
      return errorAt(mode === 'code' ? 'token' : mode === 'signup' && r.error.code === 'user_already_exists' ? 'email' : 'last', authMessage(r.error));
    }
    if (mode === 'signup') return go('code', { email, purpose: 'signup', justSent: true });
    if (mode === 'forgot') return go('code', { email, purpose: 'recovery', justSent: true });
    if (mode === 'code' && opts.purpose === 'recovery') return go('newpass');
    await refreshAccount();
    dlg.close();
    toast(mode === 'newpass' ? 'Password saved.' : `Salam, ${account.profile?.name || 'friend'}!`);
    opts.done?.();
  });

  dlg.replaceChildren(
    h('button', { class: 'icon-btn x', type: 'button', 'aria-label': 'Close', icon: I.x, onclick: () => dlg.close() }),
    h('div', { class: 'brand' }, h('img', { src: '/icon.svg', width: 56, height: 56, alt: '' }), h('h2', { id: 'auth-title' }, title), h('p', null, sub)),
    form, foot);
  if (!dlg.open) dlg.showModal();
  form.querySelector('input')?.focus();
}
