// Admin page: owner claims, blogger applications and posts. The database checks the admin role on every call.
import { $, h, toast, rpc, account, onAccount, startAccount, openAuth, logout } from './core.js';

let tab = 'claims';
const when = (d) => new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

async function render() {
  const root = $('admin');
  if (!account.user) {
    root.replaceChildren(h('div', { class: 'box' }, h('h3', null, 'Admins only'), h('p', null, 'Sign in with the Google account that was made admin.'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => openAuth() }, 'Sign in with Google')));
    return;
  }
  if (account.profile?.role !== 'admin') {
    root.replaceChildren(h('div', { class: 'box' }, h('h3', null, 'Admins only'), h('p', null, 'This account is not an admin.'), h('a', { href: '/' }, 'Back to the map')));
    return;
  }
  let q, fl, out;
  try { [q, fl, out] = await Promise.all([rpc('admin_queue'), rpc('admin_flags'), rpc('admin_flagged_out')]); } catch (e) { root.replaceChildren(h('p', null, e.message)); return; }
  const pendingBloggers = q.bloggers.filter((b) => b.status === 'pending');
  const tabBtn = (id, label) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(tab === id), onclick: () => { tab = id; render(); } }, label);
  const decide = (fn, args, msg) => async () => {
    try { await rpc(fn, args); toast(msg); render(); } catch (e) { toast(e.message); }
  };

  let list;
  if (tab === 'claims') {
    list = q.claims.length ? q.claims.map((c) => h('div', { class: 'box' },
      h('h3', null, c.placeName), h('p', { class: 'muted' }, c.address),
      h('p', null, h('b', null, `${c.user} `), `(${c.email}) · ${c.phone}`),
      h('p', null, c.note),
      c.proof
        ? h('button', { class: 'proof-btn', type: 'button', 'aria-label': 'Open the photo full size', onclick: () => openProof(c.proof) }, h('img', { src: c.proof, alt: `Photo sent by ${c.user}` }))
        : h('p', { class: 'muted small' }, 'No photo attached'),
      h('p', { class: 'muted small' }, `Sent ${when(c.createdAt)}`),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', type: 'button', onclick: decide('admin_decide_claim', { claim_id: c.id, approve: true }, 'Owner approved.') }, 'Approve'),
        h('button', { class: 'btn soft', type: 'button', onclick: decide('admin_decide_claim', { claim_id: c.id, approve: false }, 'Claim rejected.') }, 'Reject'),
        h('a', { class: 'btn soft', href: `/food/${encodeURIComponent(c.placeSlug)}`, target: '_blank', rel: 'noopener' }, 'View place'))))
      : [h('p', { class: 'muted' }, 'No owner claims waiting. Before approving one, call the shop to check.')];
  } else if (tab === 'bloggers') {
    list = q.bloggers.length ? q.bloggers.map((b) => h('div', { class: 'box' },
      h('h3', null, b.penName, ' ', h('span', { class: `pill ${b.status}` }, b.status)),
      h('p', null, `${b.user} (${b.email})`),
      b.bio && h('p', null, b.bio),
      b.site && h('p', null, h('a', { href: b.site, target: '_blank', rel: 'noopener nofollow' }, b.site)),
      h('div', { class: 'row' },
        b.status !== 'approved' && h('button', { class: 'btn primary', type: 'button', onclick: decide('admin_decide_blogger', { user_id: b.userId, approve: true }, 'Blogger approved.') }, 'Approve'),
        b.status !== 'rejected' && h('button', { class: 'btn soft', type: 'button', onclick: decide('admin_decide_blogger', { user_id: b.userId, approve: false }, b.status === 'approved' ? 'Blogger revoked. Their posts are hidden.' : 'Application rejected.') },
          b.status === 'approved' ? 'Revoke' : 'Reject'))))
      : [h('p', { class: 'muted' }, 'No blogger applications yet.')];
  } else if (tab === 'muis') {
    list = [muisBox()];
  } else if (tab === 'flags') {
    list = flagsList(fl, out, decide);
  } else {
    list = q.posts.length ? q.posts.map((p) => h('div', { class: 'box' },
      h('h3', null, p.title, ' ', p.hidden && h('span', { class: 'pill hidden' }, 'hidden')),
      h('p', { class: 'muted' }, `${p.placeName} · by ${p.penName} · ${when(p.createdAt)}`),
      h('p', null, p.excerpt),
      h('div', { class: 'row' },
        h('a', { class: 'btn soft', href: `/blog/${encodeURIComponent(p.slug)}`, target: '_blank', rel: 'noopener' }, 'Read'),
        h('button', { class: 'btn soft', type: 'button', onclick: decide('admin_set_post_hidden', { post_id: p.id, hidden: !p.hidden }, p.hidden ? 'Post shown.' : 'Post hidden.') }, p.hidden ? 'Show' : 'Hide'))))
      : [h('p', { class: 'muted' }, 'No posts yet.')];
  }
  root.replaceChildren(
    h('div', { class: 'top' }, h('img', { src: '/icon.svg', width: 36, height: 36, alt: '' }), h('h1', null, 'Admin'),
      h('a', { class: 'mini', href: '/', style: { 'text-decoration': 'none', display: 'inline-grid', 'place-items': 'center' } }, 'Map'),
      h('button', { class: 'mini', type: 'button', onclick: logout }, 'Log out')),
    h('div', { class: 'tabs' }, tabBtn('claims', `Owner claims (${q.claims.length})`), tabBtn('bloggers', `Bloggers (${pendingBloggers.length} new)`), tabBtn('flags', `Flags (${fl.waiting.length} new)`), tabBtn('posts', 'Posts'), tabBtn('muis', 'MUIS list')),
    ...list);
}

// ---------- flags ----------
const KIND = { location: 'Address or location', name: 'Name', other: 'Something else' };
const where = (x) => [x.address, x.level < 0 ? `Basement ${-x.level}` : x.level === 0 ? 'Ground floor' : `Level ${x.level}`, x.unit && `Unit ${x.unit}`].filter(Boolean).join(' · ');
function flagBody(f) {
  if (f.kind === 'location') {
    const map = `https://www.openstreetmap.org/?mlat=${f.after.lat}&mlon=${f.after.lng}#map=19/${f.after.lat}/${f.after.lng}`;
    return [h('p', null, h('b', null, 'Now: '), where(f.before)), h('p', null, h('b', null, 'Suggested: '), where(f.after), ' ',
      h('a', { href: map, target: '_blank', rel: 'noopener' }, 'see spot'))];
  }
  if (f.kind === 'name') return [h('p', null, h('b', null, 'Now: '), f.before.name), h('p', null, h('b', null, 'Suggested: '), f.after.name)];
  return [h('p', { style: { 'white-space': 'pre-line' } }, f.after.note)];
}
function flagsList(fl, out, decide) {
  const card = (f, waiting) => h('div', { class: 'box' },
    h('h3', null, f.placeName, ' ', h('span', { class: 'pill' }, KIND[f.kind])),
    ...flagBody(f),
    h('p', { class: 'muted small' }, `By ${f.by || 'someone'} · ${when(f.createdAt)}${waiting ? '' : ` · ${f.yes} yes, ${f.no} no`}`),
    h('div', { class: 'row' },
      waiting
        ? h('button', { class: 'btn primary', type: 'button', onclick: decide('admin_decide_flag', { flag_id: f.id, approve: true }, 'Marked as done.') }, 'Done, I fixed it')
        : h('button', { class: 'btn primary', type: 'button', onclick: decide('admin_decide_flag', { flag_id: f.id, approve: true }, f.kind === 'other' ? 'Marked as done.' : 'Change applied.') },
          f.kind === 'other' ? 'Done, I fixed it' : 'Apply now'),
      h('button', { class: 'btn soft', type: 'button', onclick: decide('admin_decide_flag', { flag_id: f.id, approve: false }, 'Flag dropped.') }, 'Drop'),
      f.kind === 'other' && f.placeStatus !== 'removed' && h('button', { class: 'btn soft', type: 'button', onclick: () => {
        if (confirm(`Take ${f.placeName} off the map?`)) decide('admin_remove_place', { place_id: f.placeId }, 'Taken off the map.')();
      } }, 'Take place off the map'),
      h('a', { class: 'btn soft', href: `/food/${encodeURIComponent(f.placeSlug)}`, target: '_blank', rel: 'noopener' }, 'View place')));
  const gone = (x) => h('div', { class: 'box' },
    h('h3', null, x.name),
    h('p', null, h('b', null, 'Flagged out due to: '), x.why),
    h('p', { class: 'muted' }, [x.address, x.unit && `Unit ${x.unit}`].filter(Boolean).join(' · ')),
    h('p', { class: 'muted small' }, `Taken off ${when(x.removedAt)}`),
    h('div', { class: 'row' },
      x.canRestore && h('button', { class: 'btn soft', type: 'button', onclick: () => {
        if (confirm(`Put ${x.name} back on the map? Its old halal badges come back and the votes that took it off are cleared.`)) {
          decide('admin_restore_place', { place_id: x.id }, 'Back on the map.')();
        }
      } }, 'Put back on the map'),
      h('a', { class: 'btn soft', href: `/food/${encodeURIComponent(x.slug)}`, target: '_blank', rel: 'noopener' }, 'View place')));
  return [
    h('h3', null, 'Sent to you ("Something else")'),
    h('p', { class: 'muted' }, 'Problems people described in their own words. Check it (for example by calling the shop). Then take the place off the map, or mark it done once it is sorted, or drop it.'),
    ...(fl.waiting.length ? fl.waiting.map((f) => card(f, true)) : [h('p', { class: 'muted' }, 'Nothing waiting.')]),
    h('h3', null, 'Flagged out (taken off the map)'),
    h('p', { class: 'muted' }, 'Places the community took off (5 people said it closed, lost its certificate, is no longer Muslim-owned, or is not halal any more), and MUIS certificates that ran out. If one was a mistake, put it back.'),
    ...(out.length ? out.map(gone) : [h('p', { class: 'muted' }, 'None yet.')]),
    h('h3', null, 'Still being checked by the community'),
    h('p', { class: 'muted' }, 'Wrong address or name. 5 yes votes change it by themselves; you can apply or drop any of them straight away.'),
    ...(fl.open.length ? fl.open.map((f) => card(f, false)) : [h('p', { class: 'muted' }, 'No open flags.')])
  ];
}

// ---------- MUIS list ----------
// The browser downloads the list, tidies it (muis.js) and sends it in batches; the database decides what changes.
let syncing = false;
const muisLog = h('div', { class: 'muis-log', 'aria-live': 'polite' });
const say = (text) => { muisLog.append(h('p', null, text)); };

function muisBox() {
  const run = h('button', { class: 'btn primary', type: 'button', disabled: syncing || undefined, onclick: () => syncMuis(run) }, syncing ? 'Syncing…' : 'Sync with MUIS');
  return h('div', { class: 'box' },
    h('h3', null, 'MUIS halal list'),
    h('p', null, 'Adds every MUIS-certified place you can eat at (restaurants, hawker stalls, cafés, bakeries, kiosks) as "Halal certified · MUIS". ',
      'Places whose certificate is no longer on the list lose the badge, and leave the map if they have no other badge. ',
      'Places the community took off stay off.'),
    h('p', { class: 'muted small' }, 'List from ', h('a', { href: 'https://github.com/msocietyhq/muis-datasets-unofficial', target: '_blank', rel: 'noopener' }, 'msocietyhq/muis-datasets-unofficial'),
      ' (weekly, with map locations) and ', h('a', { href: 'https://github.com/zootato/singapore-halal-establishments', target: '_blank', rel: 'noopener' }, 'zootato/singapore-halal-establishments'),
      ' (daily), both copied from halal.muis.gov.sg. Each certificate is added once. Sync now and then; a sync takes a few minutes. Keep this page open while it runs.'),
    h('div', { class: 'row' }, run),
    muisLog);
}

/** Pins an entry with no coordinates at its postal code, which in Singapore is one building. */
async function placeByPostal(p) {
  if (!p.postal) return null;
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=sg&limit=1&postalcode=${p.postal}`, { signal: AbortSignal.timeout(8000) });
    const f = (await r.json())[0];
    const lat = Number(f?.lat), lng = Number(f?.lon);
    return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
  } catch { return null; }
}

async function syncMuis(btn) {
  if (syncing) return;
  syncing = true;
  btn.disabled = true; btn.textContent = 'Syncing…';
  muisLog.replaceChildren();
  try {
    const { MUIS_URL, MUIS_DAILY_URL, mergeLists } = await import('./muis.js');
    const begin = await rpc('admin_muis_begin');
    say(`MUIS places on the map now: ${begin.onMap}.`);
    say('Downloading both lists…');
    const get = (url) => fetch(url, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const [data, daily] = await Promise.all([get(MUIS_URL), get(MUIS_DAILY_URL)]);
    const main = data?.establishments || [];
    const extra = Array.isArray(daily) ? daily : [];
    if (main.length < 1000) throw new Error('Could not download the main MUIS list, so nothing was changed. Try again later.');
    say(`Main list: ${main.length} certificates (checked ${data.meta?.last_scraped || 'on an unknown date'}). ` +
      (extra.length ? `Daily list: ${extra.length}.` : 'The daily list could not be downloaded this time; going on without it.'));
    const places = mergeLists(main, extra);
    say(`Together, without repeats: ${places.length} places to eat.`);

    // Certificates the map already has need no location: the database only notes them as still listed.
    const known = new Set(begin.known || []);
    const missing = places.filter((p) => p.lat === null && !known.has(p.cert));
    if (missing.length) {
      const line = h('p', null, '');
      muisLog.append(line);
      let i = 0;
      for (const p of missing) {
        line.textContent = `Finding ${missing.length} places by postal code… ${++i}`;
        Object.assign(p, (await placeByPostal(p)) || {});
        await new Promise((ok) => setTimeout(ok, 1100)); // the free map service allows one lookup a second
      }
      line.textContent = `Found ${missing.filter((p) => p.lat !== null).length} of ${missing.length} by postal code.`;
    }

    const send = places.filter((p) => p.lat !== null || known.has(p.cert));
    const total = { added: 0, linked: 0, kept: 0, skipped: places.length - send.length };
    const line = h('p', null, '');
    muisLog.append(line);
    for (let i = 0; i < send.length; i += 250) {
      line.textContent = `Saving… ${Math.min(i + 250, send.length)} of ${send.length}`;
      const got = await rpc('admin_muis_import', { items: send.slice(i, i + 250) });
      for (const k of ['added', 'linked', 'kept', 'skipped']) total[k] += got[k];
    }
    line.textContent = `Saved ${send.length}.`;
    const end = await rpc('admin_muis_finish', { started: begin.started });
    say(`Done. New on the map: ${total.added}. Existing pins that got the MUIS badge: ${total.linked}. Already there: ${total.kept}. ` +
      `Certificates gone from the list: ${end.dropped}. Left out (no location, or the community took them off): ${total.skipped}.`);
    toast('MUIS sync done.');
  } catch (e) {
    say(e.message);
    toast(e.message);
  } finally {
    syncing = false;
    btn.disabled = false; btn.textContent = 'Sync with MUIS';
  }
}

onAccount(render);
startAccount();

/** Opens a claim's photo full size in a new tab. */
function openProof(dataUrl) {
  const [head, b64] = dataUrl.split(',');
  const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  const blob = new Blob([bytes], { type: head.slice(5, head.indexOf(';')) });
  window.open(URL.createObjectURL(blob), '_blank', 'noopener');
}
