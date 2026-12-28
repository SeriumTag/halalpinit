// Admin page: owner claims, writers, Food Moments, held photos (and older blog posts). The database checks the admin role on every call.
import { $, h, toast, rpc, account, onAccount, startAccount, openAuth, logout } from './core.js';
import { matchLogos, hoursLines } from './shared.js';

let tab = 'claims';
// Tell search engines about a post the moment it goes up.
const announce = (path) => fetch('/api/indexnow', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }) }).catch(() => {});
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
  let q, fl, out, ph, testers;
  try { [q, fl, out, ph, testers] = await Promise.all([rpc('admin_queue'), rpc('admin_flags'), rpc('admin_flagged_out'), rpc('admin_photos'), rpc('admin_testers').catch(() => [])]); } catch (e) { root.replaceChildren(h('p', null, e.message)); return; }
  const toCheck = q.review.length;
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
    const state = (b) => (b.status === 'rejected' ? ['rejected', 'stopped'] : b.trusted ? ['approved', 'trusted'] : ['pending', 'new writer']);
    list = [h('p', { class: 'muted' }, `Anyone signed in can share Food Moments, under their account name. A new writer's Food Moments wait in Food Moments → To check; after ${q.settings.trustAfter} approved they are trusted and go up at once.`),
      ...(q.bloggers.length ? q.bloggers.map((b) => h('div', { class: 'box' },
        h('h3', null, b.penName, ' ', h('span', { class: `pill ${state(b)[0]}` }, state(b)[1])),
        h('p', null, `${b.user} (${b.email})`),
        h('p', { class: 'muted small' }, `${b.live} up · ${b.waiting} waiting · since ${when(b.createdAt)}`),
        b.bio && h('p', null, b.bio),
        b.site && h('p', null, h('a', { href: b.site, target: '_blank', rel: 'noopener nofollow' }, b.site)),
        h('div', { class: 'row' },
          b.status !== 'rejected' && h('button', { class: 'btn soft', type: 'button', onclick: decide('admin_set_trusted', { user_id: b.userId, trusted: !b.trusted }, b.trusted ? 'No longer trusted: new posts will wait for a check.' : 'Trusted: their posts now go up at once.') },
            b.trusted ? 'Remove trust' : 'Make trusted'),
          b.status === 'rejected'
            ? h('button', { class: 'btn soft', type: 'button', onclick: decide('admin_decide_blogger', { user_id: b.userId, approve: true }, 'Writer can write again. Their posts are back.') }, 'Let them write again')
            : h('button', { class: 'btn soft', type: 'button', onclick: () => {
              if (confirm(`Stop ${b.penName} from writing? All their posts are hidden at once.`)) decide('admin_decide_blogger', { user_id: b.userId, approve: false }, 'Writer stopped. Their posts are hidden.')();
            } }, 'Stop this writer'))))
        : [h('p', { class: 'muted' }, 'No writers yet.')])];
  } else if (tab === 'muis') {
    list = [muisBox()];
  } else if (tab === 'dups') {
    list = await dupsList(decide);
  } else if (tab === 'flags') {
    list = flagsList(fl, out, decide);
  } else if (tab === 'photos') {
    list = photosList(ph, decide);
  } else if (tab === 'chains') {
    list = await chainsList();
  } else if (tab === 'testers') {
    list = testersList(testers);
  } else {
    const review = (p, approve) => async () => {
      try {
        const r = await rpc('admin_review_post', { post_id: p.id, approve });
        if (approve) announce(p.kind === 'moment' ? `/food/${encodeURIComponent(p.placeSlug)}` : `/blog/${encodeURIComponent(r.slug)}`);
        toast(approve ? 'It is up.' : p.review === 'waiting' ? 'Not approved. It stays hidden.' : 'Hidden.');
        render();
      } catch (e) { toast(e.message); }
    };
    const check = q.review.map((p) => h('div', { class: 'box' },
      h('h3', null, p.kind === 'moment' ? '🍽️ ' : '📝 ', p.title, ' ', h('span', { class: `pill ${p.review === 'waiting' ? 'pending' : 'rejected'}` }, p.review === 'waiting' ? 'new writer' : `reported ${p.reports.length}×`)),
      h('p', { class: 'muted' }, `${p.placeName} · by ${p.penName} · ${when(p.createdAt)}`),
      p.reports.length > 0 && h('p', null, h('b', null, 'Reports: '), p.reports.join(' · ')),
      p.image && postPhoto(p),
      h('details', { open: p.review === 'waiting' || p.kind === 'moment' }, h('summary', null, p.kind === 'moment' ? 'Food Moment' : 'Read the post'), h('p', { style: { 'white-space': 'pre-line' } }, p.body)),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', type: 'button', onclick: review(p, true) }, p.review === 'waiting' ? 'Approve' : 'Keep it up'),
        h('button', { class: 'btn soft', type: 'button', onclick: review(p, false) }, p.review === 'waiting' ? 'Reject' : 'Hide it'))));
    const words = h('textarea', { class: 'in', rows: 4, value: q.bannedWords, placeholder: 'One word or phrase per line' });
    const wordsBox = h('details', { class: 'box' }, h('summary', null, h('b', null, 'Banned words'), ` (${q.bannedWords ? q.bannedWords.split('\n').length : 0})`),
      h('p', { class: 'muted small' }, 'Food Moments with any of these whole words or phrases are refused. One per line.'),
      words,
      h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'button', onclick: decide('admin_set_banned_words', { get words() { return words.value; } }, 'Banned words saved.') }, 'Save')));
    const PILL = { live: null, waiting: ['pending', 'waiting'], reported: ['rejected', 'reported'], rejected: ['rejected', 'not approved'], hidden: ['hidden', 'hidden'] };
    const all = q.posts.map((p) => h('div', { class: 'box' },
      h('h3', null, p.kind === 'moment' ? '🍽️ ' : '📝 ', p.title, ' ', PILL[p.review] && h('span', { class: `pill ${PILL[p.review][0]}` }, PILL[p.review][1])),
      h('p', { class: 'muted' }, `${p.placeName} · by ${p.penName} · ${when(p.createdAt)}${p.reports ? ` · ${p.reports} report${p.reports > 1 ? 's' : ''}` : ''}`),
      h('p', null, p.body || p.excerpt),
      h('div', { class: 'row' },
        p.review === 'live' && h('a', { class: 'btn soft', href: p.kind === 'moment' ? `/food/${encodeURIComponent(p.placeSlug)}` : `/blog/${encodeURIComponent(p.slug)}`, target: '_blank', rel: 'noopener' }, 'Read'),
        ['live', 'hidden', 'rejected'].includes(p.review) && h('button', { class: 'btn soft', type: 'button', onclick: decide('admin_set_post_hidden', { post_id: p.id, hidden: p.review === 'live' }, p.review === 'live' ? 'Post hidden.' : 'Post is up.') }, p.review === 'live' ? 'Hide' : 'Put it up'))));
    list = [
      h('h2', { class: 'h2' }, `To check (${check.length})`),
      ...(check.length ? check : [h('p', { class: 'muted' }, 'Nothing to check. New writers\' Food Moments and reported ones show up here.')]),
      wordsBox,
      h('h2', { class: 'h2' }, 'All Food Moments and blog posts'),
      ...(all.length ? all : [h('p', { class: 'muted' }, 'No posts yet.')])];
  }
  root.replaceChildren(
    h('div', { class: 'top' }, h('img', { src: '/icon.svg', width: 36, height: 36, alt: '' }), h('h1', null, 'Admin'),
      h('a', { class: 'mini', href: '/', style: { 'text-decoration': 'none', display: 'inline-grid', 'place-items': 'center' } }, 'Map'),
      h('button', { class: 'mini', type: 'button', onclick: logout }, 'Log out')),
    h('div', { class: 'tabs' }, tabBtn('claims', `Owner claims (${q.claims.length})`), tabBtn('bloggers', `Writers (${q.bloggers.length})`), tabBtn('flags', `Flags (${fl.waiting.length} new)`), tabBtn('posts', toCheck ? `Food Moments (${toCheck} to check)` : 'Food Moments'), tabBtn('photos', `Photos (${ph.photos.length + ph.postImages.length + (ph.logos || []).length} to check)`), tabBtn('chains', 'Chains'), tabBtn('testers', `Android testers (${testers.length})`), tabBtn('dups', 'Duplicates'), tabBtn('muis', 'MUIS list')),
    ...list);
}

// ---------- post photos ----------
/** A post's photo for checking (it is not public until the post is approved), with its caption. */
function postPhoto(p) {
  const img = h('img', { alt: p.image.caption || 'Photo in the post', width: p.image.w, height: p.image.h, class: 'post-photo' });
  rpc('admin_post_image', { post_id: p.id }).then((src) => { if (src) img.src = src; }).catch(() => {});
  return h('figure', { class: 'post-photo-box' }, img, p.image.caption && h('figcaption', { class: 'muted small' }, p.image.caption));
}

// ---------- duplicates ----------
/** Places that look listed twice, side by side: keep one (the other leaves the map as "Listed twice"), or say they differ. */
async function dupsList(decide) {
  let pairs;
  try { pairs = await rpc('admin_duplicates'); } catch (e) { return [h('p', null, e.message)]; }
  const intro = h('p', { class: 'muted' }, 'Places that may be listed twice: the same or a very similar name close by, or the same unit and postal code. ' +
    'Keep the better one: the other leaves the map as "Listed twice", and its favourites, "worth it" votes and Food Moments move to the one you keep.');
  if (!pairs.length) return [intro, h('p', { class: 'muted' }, 'No duplicates found.')];
  const side = (x, other) => h('div', { class: 'dup-side' },
    h('h3', null, h('a', { href: `/food/${encodeURIComponent(x.slug)}`, target: '_blank', rel: 'noopener' }, x.name)),
    h('p', { class: 'muted small' }, where(x)),
    h('p', { class: 'small' }, [x.muis ? 'From the MUIS list' : x.by ? `Pinned by ${x.by}` : 'Pinned',
      x.status === 'confirmed' ? 'confirmed' : 'unconfirmed',
      x.loves && `${x.loves} worth it`, x.favourites && `${x.favourites} favourite${x.favourites > 1 ? 's' : ''}`, x.posts && `${x.posts} post${x.posts > 1 ? 's' : ''}`]
      .filter(Boolean).join(' · ')),
    h('button', { class: 'btn primary', type: 'button', onclick: () => {
      if (confirm(`Keep "${x.name}" and take "${other.name}" off the map as listed twice?`)) decide('admin_merge_place', { keep_id: x.id, drop_id: other.id }, 'Kept. The other one is off the map.')();
    } }, 'Keep this one'));
  return [intro, h('p', { class: 'muted small' }, `${pairs.length} pair${pairs.length > 1 ? 's' : ''} to check`),
    ...pairs.map((d) => h('div', { class: 'box' },
      h('p', { class: 'muted small' }, d.sameUnit ? `Same unit · ${d.metres} m apart` : `${d.metres} m apart`),
      h('div', { class: 'dup-pair' }, side(d.a, d.b), side(d.b, d.a)),
      h('div', { class: 'row' }, h('button', { class: 'btn soft', type: 'button',
        onclick: decide('admin_not_duplicate', { a: d.a.id, b: d.b.id }, 'Noted: these are two places.') }, 'Not a duplicate'))))];
}

// ---------- flags ----------
const KIND = { location: 'Address or location', name: 'Name', other: 'Something else', branch: 'Branch or chain', hours: 'Opening hours' };
const where = (x) => [x.address, x.level == null ? '' : x.level < 0 ? `Basement ${-x.level}` : x.level === 0 ? 'Ground floor' : `Level ${x.level}`, x.unit && `Unit ${x.unit}`].filter(Boolean).join(' · ');
function flagBody(f) {
  if (f.kind === 'location') {
    const map = `https://www.openstreetmap.org/?mlat=${f.after.lat}&mlon=${f.after.lng}#map=19/${f.after.lat}/${f.after.lng}`;
    return [h('p', null, h('b', null, 'Now: '), where(f.before)), h('p', null, h('b', null, 'Suggested: '), where(f.after), ' ',
      h('a', { href: map, target: '_blank', rel: 'noopener' }, 'see spot'))];
  }
  const chainWord = (x) => (x.chain ? `Branch of ${x.chainName}` : 'Not a branch');
  if (f.kind === 'branch') return [h('p', null, h('b', null, 'Now: '), chainWord(f.before)), h('p', null, h('b', null, 'Suggested: '), chainWord(f.after))];
  const hoursWord = (x) => (x.hours ? hoursLines(x.hours).map(([d, t]) => `${d}: ${t}`).join(' · ') : 'None');
  if (f.kind === 'hours') return [h('p', null, h('b', null, 'Now: '), hoursWord(f.before)), h('p', null, h('b', null, 'Suggested: '), hoursWord(f.after))];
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
    h('p', { class: 'muted' }, 'Places the community took off (5 people said it closed, lost its certificate, is no longer Muslim-owned or Muslim-friendly, or is not halal any more), and MUIS certificates that ran out. If one was a mistake, put it back.'),
    ...(out.length ? out.map(gone) : [h('p', { class: 'muted' }, 'None yet.')]),
    h('h3', null, 'Still being checked by the community'),
    h('p', { class: 'muted' }, 'Wrong address, name, chain or opening hours. 5 yes votes change it by themselves; you can apply or drop any of them straight away.'),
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

/** Photos hidden after 2 "inappropriate" flags: outside photos and Food Moment photos. Keep puts one back; Delete removes it for good. */
const REASON = { up: '👍', wrong_place: 'wrong place', not_outside: 'not the outside', unclear: 'blurry or dark', inappropriate: 'inappropriate', other: 'other', wrong_shop: 'not this shop', not_logo: 'not a logo' };
const reasonText = (r) => Object.entries(r || {}).map(([k, n]) => `${REASON[k] || k} ${n}`).join(' · ');
function photosList(ph, decide) {
  const card = (src, title, sub, reasons, keep, drop) => h('div', { class: 'box' },
    h('h3', null, title), h('p', { class: 'muted' }, sub), h('p', null, h('b', null, 'Votes: '), reasonText(reasons)),
    h('img', { src, alt: '', style: { 'max-width': '100%', 'max-height': '360px', 'border-radius': '12px', display: 'block' } }),
    h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'button', onclick: keep }, 'Keep it'),
      h('button', { class: 'btn soft', type: 'button', onclick: () => { if (confirm('Delete this photo for good?')) drop(); } }, 'Delete')));
  const items = [
    ...ph.photos.map((x) => card(x.src, `📷 ${x.placeName || (x.prayKey || '').split('|')[0]}`, `Outside photo by ${x.by || 'someone'} · ${when(x.createdAt)}`, x.reasons,
      decide('admin_photo', { photo_id: x.id, keep: true }, 'Photo kept.'), decide('admin_photo', { photo_id: x.id, keep: false }, 'Photo deleted.'))),
    ...ph.postImages.map((x) => card(x.src, `🍽️ ${x.title}`, `Food Moment photo at ${x.placeName} · by ${x.by}`, x.reasons,
      decide('admin_keep_post_image', { post_id: x.postId, keep: true }, 'Photo kept.'), decide('admin_keep_post_image', { post_id: x.postId, keep: false }, 'Photo deleted.'))),
    ...(ph.logos || []).map((x) => card(x.src, `🏷️ Logo for ${x.placeName}`, `Added by ${x.by || 'someone'} · ${when(x.createdAt)}`, x.reasons,
      decide('admin_logo', { place_id: x.placeId, keep: true }, 'Logo kept.'), decide('admin_logo', { place_id: x.placeId, keep: false }, 'Logo deleted.')))];
  return [h('p', { class: 'muted' }, 'Photos and logos hidden because 2 people said they are inappropriate (or an owner\'s logo got 3 flags). Other bad photos go by votes: 5 👎 remove a new photo, 15 a confirmed one; 3 flags remove a community logo.'),
    ...(items.length ? items : [h('p', { class: 'muted' }, 'Nothing to check.')])];
}

// ---------- chain logos ----------
/** A logo file made small enough to save: at most 600 px, on white, as JPEG (or PNG when that is smaller). */
async function logoData(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w0 = img.naturalWidth || 600, h0 = img.naturalHeight || 600;
    const k = Math.min(1, 600 / Math.max(w0, h0));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w0 * k));
    c.height = Math.max(1, Math.round(h0 * k));
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const png = c.toDataURL('image/png');
    const jpg = c.toDataURL('image/jpeg', 0.9);
    const data = png.length < jpg.length && png.length < 680000 ? png : jpg;
    return { data, width: c.width, height: c.height };
  } finally { URL.revokeObjectURL(url); }
}
/** Many logo files at once, each named after its chain. Shows every match first; nothing is saved until "Save all". */
function manyLogos(rows) {
  const out = h('div');
  const pick = async (chosen) => {
    out.replaceChildren(h('p', { class: 'muted' }, 'Reading the pictures…'));
    let files;
    try { files = await unpackLogos(chosen); } catch { return out.replaceChildren(h('p', null, 'That bundle file could not be read.')); }
    const good = [], left = [];
    for (const [i, m] of matchLogos(files.map((f) => f.name), rows).entries()) {
      if (!m.chain) { left.push(`${m.file}: no chain has this name, or it is here twice`); continue; }
      try { good.push({ ...m, image: await logoData(files[i]), on: !m.chain.logo }); } catch { left.push(`${m.file}: not a picture we can use`); }
    }
    const save = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      const todo = good.filter((g) => g.on);
      if (!todo.length) return toast('Nothing is ticked.');
      save.disabled = true;
      let done = 0;
      const failed = [];
      for (const g of todo) {
        save.textContent = `Saving ${done + failed.length + 1} of ${todo.length}…`;
        try { await rpc('admin_brand_logo', { brand_key: g.chain.key, image: g.image }); done++; } catch (e) { failed.push(`${g.chain.name}: ${e.message}`); }
      }
      if (!failed.length) { toast(`${done} logo${done === 1 ? '' : 's'} saved.`); return render(); }
      out.replaceChildren(h('p', null, `${done} saved, ${failed.length} not saved:`), ...failed.map((t) => h('p', { class: 'muted' }, t)));
    } }, 'Save all');
    out.replaceChildren(
      ...good.map((g) => h('label', { class: 'chain-row' },
        h('input', { type: 'checkbox', checked: g.on, onchange: (e) => { g.on = e.target.checked; } }),
        h('img', { src: g.image.data, alt: '', class: 'chain-logo' }),
        h('div', { class: 'chain-mid' }, h('b', null, g.chain.name), h('small', { class: 'muted' }, `${g.chain.branches} branches${g.chain.logo ? ' · already has a logo: tick to replace it' : ''}`)))),
      ...left.map((t) => h('p', { class: 'muted' }, `⚠️ ${t}`)),
      good.length ? h('div', { class: 'row' }, save, h('button', { class: 'btn soft', type: 'button', onclick: () => out.replaceChildren() }, 'Cancel')) : '');
  };
  return h('div', { class: 'box' },
    h('label', { class: 'btn soft', for: 'many-logos' },
      h('input', { type: 'file', accept: 'image/*,.json', multiple: true, id: 'many-logos', style: { display: 'none' }, onchange: (e) => { const f = [...e.target.files]; e.target.value = ''; if (f.length) pick(f); } }),
      '📷 Upload many logos'),
    h('p', { class: 'muted' }, 'Name each file after its chain, like old-chang-kee.png.'), out);
}
/** A bundle: one .json file of { "old-chang-kee.png": "data:image/png;base64,…" }, opened into its pictures. */
async function unpackLogos(files) {
  const out = [];
  for (const f of files) {
    if (!/\.json$/i.test(f.name)) { out.push(f); continue; }
    for (const [name, data] of Object.entries(JSON.parse(await f.text()))) {
      const m = /^data:(image\/(?:png|jpeg|webp));base64,([a-z0-9+/=]+)$/i.exec(data);
      out.push(new File(m ? [Uint8Array.from(atob(m[2]), (ch) => ch.charCodeAt(0))] : ['?'], name, { type: m ? m[1] : '' }));
    }
  }
  return out;
}
let chainFilter = '';
/** Chains with 2 or more branches: one logo each, shown on every branch that has no logo of its own. */
async function chainsList() {
  let rows, rules;
  try { [rows, rules] = await Promise.all([rpc('admin_brands'), rpc('admin_chain_rules')]); } catch (e) { return [h('p', null, e.message)]; }
  const box = h('div');
  const set = async (key, image) => {
    try {
      const n = await rpc('admin_brand_logo', { brand_key: key, image });
      toast(image ? `Logo saved. It shows on ${n} branch${n === 1 ? '' : 'es'}.` : 'Chain logo removed.');
      render();
    } catch (e) { toast(e.message); }
  };
  const rule = async (key, what, target) => {
    try { await rpc('admin_chain_rule', { chain: key, rule: what, target }); toast('Saved.'); render(); } catch (e) { toast(e.message); }
  };
  const draw = () => {
    const q = chainFilter.trim().toLowerCase();
    box.replaceChildren(...rows.filter((r) => !q || r.key.includes(q) || r.name.toLowerCase().includes(q)).map((r) => {
      const id = `chain-${r.key.replace(/\W+/g, '-')}`;
      const input = h('input', { type: 'file', accept: 'image/*', id, style: { display: 'none' }, onchange: async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        let image;
        try { image = await logoData(file); } catch { return toast('That file is not a picture we can use.'); }
        set(r.key, image);
      } });
      return h('div', { class: 'box chain-row', 'data-key': r.key },
        r.logo ? h('img', { src: r.logo, alt: '', class: 'chain-logo' }) : h('span', { class: 'chain-logo none' }, '—'),
        h('div', { class: 'chain-mid' }, h('b', null, r.name), h('small', { class: 'muted' }, `${r.branches} branches · ${r.country} · ${r.logo ? 'has a logo' : 'no logo yet'}`)),
        h('div', { class: 'row' },
          h('label', { class: 'btn soft', for: id }, input, r.logo ? 'Change' : '📷 Upload'),
          r.logo && h('button', { class: 'btn soft', type: 'button', onclick: () => { if (confirm(`Remove the ${r.name} logo from all its branches?`)) set(r.key, null); } }, 'Remove logo'),
          h('button', { class: 'btn soft', type: 'button', onclick: () => { const t = prompt(`"${r.name}" is the same chain as… (type the other chain's name)`); if (t?.trim()) rule(r.key, 'same', t.trim()); } }, 'Same as…'),
          h('button', { class: 'btn soft', type: 'button', onclick: () => { if (confirm(`Not a chain? The ${r.branches} places called "${r.name}" stop sharing photos, Food Moments and thumbs.`)) rule(r.key, 'none'); } }, 'Not a chain')));
    }));
  };
  draw();
  const done = rows.filter((r) => r.logo);
  return [
    h('p', { class: 'muted' }, `Branches of a chain in the same country share photos, Food Moments and thumbs. One logo per chain shows on all its branches (unless a branch has its own). ${done.length} of ${rows.length} chains have one, covering ${done.reduce((s, r) => s + r.branches, 0)} branches.`),
    manyLogos(rows),
    h('input', { class: 'in', type: 'search', placeholder: 'Find a chain…', value: chainFilter, oninput: (e) => { chainFilter = e.target.value; draw(); } }),
    box,
    rules.length > 0 && h('details', { class: 'box' }, h('summary', null, `Rules for chain names (${rules.length})`),
      rules.map((r) => h('div', { class: 'row' }, h('p', { style: { flex: 1 } }, h('b', null, r.key), r.kind === 'none' ? ' is not a chain' : ` is the same as ${r.value}`),
        h('button', { class: 'btn soft', type: 'button', onclick: () => rule(r.key, 'clear') }, 'Take back'))))].filter(Boolean);
}

/** Opens a claim's photo full size in a new tab. */
function openProof(dataUrl) {
  const [head, b64] = dataUrl.split(',');
  const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  const blob = new Blob([bytes], { type: head.slice(5, head.indexOf(';')) });
  window.open(URL.createObjectURL(blob), '_blank', 'noopener');
}

/** People who said yes to testing the Android app, with one button to copy every email for Play Console. */
function testersList(testers) {
  const emails = testers.map((t) => t.email).join(', ');
  return [
    h('div', { class: 'box' },
      h('b', null, `${testers.length} ${testers.length === 1 ? 'tester' : 'testers'} said yes`),
      h('p', { class: 'muted' }, 'Copy the emails, then in Play Console open Test and release → Closed testing → Testers, and paste them into the email list. Google needs at least 12; one list holds up to 2,000.'),
      testers.length > 0 && h('button', { class: 'btn primary', type: 'button', onclick: async () => {
        try { await navigator.clipboard.writeText(emails); toast(`Copied ${testers.length} emails.`); } catch { prompt('Copy these emails:', emails); }
      } }, 'Copy all emails')),
    ...(testers.length
      ? testers.map((t) => h('div', { class: 'box' }, h('b', null, t.email), h('p', { class: 'muted' }, `${t.name || 'No name'} · said yes ${new Date(t.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`)))
      : [h('p', { class: 'muted' }, 'Nobody yet. Signed-in people are asked once.')])
  ];
}
