/* global L, maplibregl */
import { cfg, $, I, h, toast, debounce, store, rpc, account, onAccount, startAccount, refreshAccount, logout, needLogin, openAuth } from './core.js';
import { sellsAlcohol, friendlyNote, KIND_GROUPS, MOVING_KINDS, PLACE_KIND_MAX, kindOf, kindLabel, kindTotals, knownKinds, kindShown, kindsShown, kindText, typeFromKinds, TYPES, CERT_BODIES, levelName, navLinks, badgeText, spotOf, spotCodes, townsFor, MUIS_URL, inSingapore, addressTries, formatPost, PRAYER, prayerSpots, postcodeIn, foodTerms, deviceKind, LOC_HELP, pickScore, walkText, walkMins, walkingLink, pickPhotos, logoOf, nameParts, brandKey, COUNTRY_NAME, DAYS, hoursLines, openNow, trustLine, dishText, AVATARS, COLOURS, FOODS, levelOf, badgesOf, foodMatch, addressLike, bestAddress, SHARE_APP, eatingText, shareHalal, shareLinks } from './shared.js';

const RADIUS = 2000;
const state = {
  filter: null, sort: 'near', mode: 'near', places: [], markers: new Map(), view: 'none', current: null,
  here: null, openPanels: new Set(), settings: { confirmAt: 5, closeAt: 5 }, aiming: false, draft: null, flagDraft: null, aimAddress: '', lockAddress: false,
  nearAll: [], // the spots found before the "where" filter, for counting by kind
  match: null // a food search shown on the map: { label, icon, ids }
};
let map, cluster, ring, gl = null;

// ---------- small helpers ----------
function celebrate() {
  const foods = ['🍛', '🍜', '🍔', '🥭', '🍨', '🍢', '🌴', '⭐'];
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2;
    const d = 140 + Math.random() * 200;
    const e = h('div', { class: 'yum', style: { left: '50%', top: '50%', '--dx': `${Math.cos(a) * d}px`, '--dy': `${Math.sin(a) * d + 60}px`, '--rot': `${Math.random() * 540 - 270}deg` } }, foods[i % foods.length]);
    document.body.append(e);
    setTimeout(() => e.remove(), 1500);
  }
}
// Colour by status: purple while something is flagged, green once confirmed (wine red if it sells alcohol), grey while new.
const shade = (p) => (p.flagged ? 'flagged' : p.status !== 'confirmed' ? 'new' : sellsAlcohol(p) ? 'wine' : 'ok');
/** "3 halal spots", or just "3 spots" when some of them are only Muslim-friendly. */
const spotWord = (list) => (list.some((p) => p.muslimFriendly) ? 'spot' : 'halal spot');
const iconOf = (p) => TYPES[p.type]?.icon || '🍽️';
/** Unit numbers like #01-01 stay on one line: the hyphen does not break. */
const noBreak = (s) => String(s ?? '').replace(/(#[\w]+)-([\w]+)/g, '$1\u2011$2');
// The sign's letters: sized from the real width of each word, so a word never breaks across lines.
const SIGN_FONT = "900 100px ui-rounded, 'Arial Rounded MT Bold', system-ui, sans-serif";
let signCtx;
const signSizes = new Map();
/** Letter size in % of the sign's width: the longest word fits one line, and the name fits about 4 lines. */
function signSize(text) {
  if (signSizes.has(text)) return signSizes.get(text);
  signCtx ||= document.createElement('canvas').getContext('2d');
  signCtx.font = SIGN_FONT;
  // Width at 100px, plus the .03em letter spacing on each letter.
  const width = (w) => signCtx.measureText(w).width + 3 * [...w].length;
  const words = text.split(/\s+/).filter(Boolean);
  const longest = Math.max(...words.map(width), 1);
  const all = width(text);
  // The board's text area is about 74% of the sign's width (margins, frame and padding take the rest).
  const size = Math.max(3, Math.min(13, 7000 / longest, (7000 * 4) / (all * 1.15)));
  signSizes.set(text, size);
  return size;
}
/**
 * The shop's sign, a signboard in the shop's colour with its food
 * icon and name. A small sign (place card, owner form) shows the initials. An owner's own logo fills the board.
 */
const signName = (p) => nameParts(p.name).main.replace(/\s+(management\s+)?(pte\.?\s*ltd\.?|sdn\.?\s*bhd\.?)$/i, '').toUpperCase();
function logoEl(p, cls = '', { small = false } = {}) {
  const own = coverThumb(p.logo, 200);
  // Branches of one chain share a colour; company words (Management Pte Ltd) stay off the sign.
  const sign = { text: logoOf(p.name).text, colour: logoOf(p.chainKey || brandKey(p.name) || p.name).colour };
  const main = signName(p);
  const size = signSize(main);
  const board = h('span', { class: 'sf-board' },
    small ? h('b', { class: 'sf-initials' }, sign.text)
      : [h('span', { class: 'sf-icon', 'aria-hidden': 'true' }, iconOf(p)), h('b', { class: 'sf-name', style: { '--fs': size.toFixed(2) } }, main.replace(/-/g, '\u2011'))]);
  // The name stays until the logo is here, so a slow connection never shows an empty board.
  if (own) board.append(h('img', { alt: '', loading: 'lazy', onload: () => board.classList.add('has-logo'), onerror: (e) => { board.classList.remove('has-logo'); e.target.remove(); }, src: own }));
  return h('span', { class: `shopfront${small ? ' small' : ''} ${cls}`, style: { '--logo': sign.colour }, 'aria-hidden': 'true' }, board);
}
/** A community photo or a logo, small: Netlify resizes it on the live site; the local preview uses it as it is. A logo is never cropped. */
const coverThumb = (src, size = 96) => (!src || !/^\/img\/(photo|post|logo)\/\d+\.(jpg|png|webp)(\?v=\d+)?$/.test(src) ? null
  : /^(localhost|127\.)/.test(location.hostname) ? src : `/.netlify/images?url=${encodeURIComponent(src)}&w=${size}&h=${size}&fit=${src.startsWith('/img/logo/') ? 'contain' : 'cover'}`);
/** The emoji, with the photo over it when there is one (a photo that fails to load leaves the emoji). */
const coverHtml = (src, icon, size) => { const t = coverThumb(src, size); return `${t ? `<img src="${t}" alt="" loading="lazy" onerror="this.remove()">` : ''}${icon}`; };
const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>';
const levelShort = (n) => (n < 0 ? `B${-n}` : n === 0 ? 'G' : String(n));
// The middle of the 2 km circle: a searched postcode (state.spot) or else the person's own location.
const centre = () => state.spot || state.here;
const fromWhere = () => (state.spot ? state.spot.label : 'you');
const metres = (p) => (centre() ? L.latLng(p.lat, p.lng).distanceTo(centre()) : null);
const far = (m) => (m === null ? '' : m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(m < 9500 ? 1 : 0)} km`);
// Computers get the same layout as phones (a bottom card over the map), so the side-list layout is off.
const wide = () => false;
const shorten = (t, max) => (t.length > max ? `${t.slice(0, max - 1).trim()}…` : t);
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const loved = (p) => p.worth.two * 2 + p.worth.one;

/** Slides the card. It moves with transform (not height) so phones keep up while it opens and closes. */
function snap(s) {
  const sheet = $('sheet');
  const was = sheet.dataset.snap;
  if (s === 'closed') {
    if (was !== 'closed' && !wide()) sheet.style.height = `${sheet.offsetHeight}px`; // keep its size while it slides away
    sheet.dataset.snap = s;
  } else if (was === 'closed') {
    sheet.classList.add('opening'); // take the new size at once, then slide up
    sheet.style.height = '';
    sheet.dataset.snap = s;
    void sheet.offsetHeight;
    sheet.classList.remove('opening');
  } else {
    sheet.style.height = '';
    sheet.dataset.snap = s;
  }
  document.body.classList.toggle('sheet-open', s !== 'closed'); // the Pin it button tucks into the bar
}
/** Fills the card. Going from one tab to another, the new content fades in instead of flashing. */
function show(...els) {
  const panel = $('panel');
  const changed = panel.dataset.view !== state.view;
  panel.dataset.view = state.view;
  panel.replaceChildren(...els);
  if (changed && $('sheet').dataset.snap !== 'closed') {
    panel.classList.remove('swap');
    void panel.offsetWidth;
    panel.classList.add('swap');
  }
}
// Every card has ✕ to close it, next to Back or another button.
const head = (title, sub, { back, action } = {}) => h('div', { class: 'head' },
  back && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Back', icon: I.back, style: { 'margin-left': '-10px' }, onclick: back }),
  h('h1', null, title, sub && h('small', null, sub)), action,
  !(action && action.getAttribute?.('aria-label') === 'Close') && close());
const close = () => h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', icon: I.x, onclick: closeSheet });
function closeSheet() { if (state.aiming) stopAim(); clearFlagSpot(); leaveHash(); state.view = 'none'; state.current = null; state.openPanels = new Set(); mark(); if (wide()) renderList(); else snap('closed'); }

/** Move the map so a spot sits in the part the sheet does not cover. */
function focusOn(lat, lng, zoom = Math.max(map.getZoom(), 17)) {
  const dy = wide() ? 0 : innerHeight * 0.275; // the card covers 75%: the spot sits in the strip of map above it
  map.setView(map.unproject(map.project([lat, lng], zoom).add([0, dy]), zoom), zoom);
}

// ---------- map ----------
function startMap() {
  map = L.map('map', { zoomControl: false, maxZoom: 19, minZoom: 3 });
  map.attributionControl.setPrefix(false);
  addBaseMap();
  cluster = L.markerClusterGroup({
    showCoverageOnHover: false, zoomToBoundsOnClick: false, spiderfyOnMaxZoom: false, maxClusterRadius: 44,
    iconCreateFunction: (c) => {
      // The ring is split by share: green confirmed, wine red confirmed but selling alcohol, grey new, purple flagged.
      const n = { ok: 0, wine: 0, new: 0, flagged: 0 };
      let favs = 0;
      for (const m of c.getAllChildMarkers()) { n[m.shade] = (n[m.shade] || 0) + 1; if (m.fav) favs++; }
      const total = c.getChildCount();
      const a = (n.ok / total) * 100;
      const w = a + (n.wine / total) * 100;
      const b = w + (n.new / total) * 100;
      const ring = `conic-gradient(var(--leaf) 0 ${a}%, var(--wine) ${a}% ${w}%, var(--stone) ${w}% ${b}%, var(--grape) ${b}% 100%)`;
      const label = `${total} places: ${[n.ok && `${n.ok} confirmed`, n.wine && `${n.wine} Muslim-friendly, alcohol sold`, n.new && `${n.new} new`, n.flagged && `${n.flagged} flagged`, favs && `${favs} favourite${favs > 1 ? 's' : ''}`].filter(Boolean).join(', ')}`;
      return L.divIcon({ className: '', html: `<div class="bunch" style="--ring: ${ring}" role="img" aria-label="${label}"><span>${total}</span>${favs ? '<i class="bunch-fav" aria-hidden="true">♥</i>' : ''}</div>`, iconSize: [46, 46] });
    }
  });
  cluster.on('clusterclick', (e) => {
    const ms = e.layer.getAllChildMarkers();
    const c = e.layer.getLatLng();
    if (ms.every((m) => m.getLatLng().distanceTo(c) < 40)) {
      focusOn(c.lat, c.lng);
      openBuilding(ms.map((m) => m.placeId));
    } else map.fitBounds(e.layer.getBounds(), { paddingTopLeft: [50, 130], paddingBottomRight: [50, 160], maxZoom: 18 });
  });
  map.addLayer(cluster);
  startPrayer();
  const saved = store.get('view');
  if (saved && [saved.lat, saved.lng, saved.z].every(Number.isFinite)) map.setView([saved.lat, saved.lng], saved.z);
  else map.setView(cfg.center || [1.3521, 103.8198], cfg.zoom || 12);

  map.on('dragstart', () => {
    state.lockAddress = false;
    if (state.mode === 'near' && !state.aiming) { state.mode = 'area'; state.spot = null; $('near').setAttribute('aria-pressed', 'false'); }
  });
  map.on('movestart', () => document.body.classList.add('moving'));
  map.on('moveend', () => {
    prayerTimesSoon();
    document.body.classList.remove('moving');
    const c = map.getCenter();
    store.set('view', { lat: c.lat, lng: c.lng, z: map.getZoom() });
    if (state.aiming) aimMoved();
    else if (state.mode === 'area') loadSoon();
  });
  map.on('click', () => { closeResults(); if (!wide() && ['list', 'building'].includes(state.view)) closeSheet(); });
  new ResizeObserver(() => map.invalidateSize()).observe($('stage'));
}

// ---------- places to pray (fixed lists, apart from the food places) ----------
// Singapore: public/prayer-sg.js, always loaded. Malaysia: public/prayer-my/<square>.json, loaded for the part of the map in view.
const PRAY_ZOOM = 15;
const prayer = {};
// A prayer mat: an arch (mihrab) on a green rug with a gold border and tassels.
const MAT = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><rect x="5" y="1.5" width="14" height="18.5" rx="1.5" fill="#1f7a5a"/><rect x="6.7" y="3.2" width="10.6" height="15.1" rx=".6" fill="none" stroke="#e8c25a" stroke-width="1"/><path d="M9.2 16.4V9.6a2.8 2.8 0 0 1 5.6 0v6.8z" fill="#f6edd2"/><path d="M12 10.6l1 1.3-1 1.3-1-1.3z" fill="#1f7a5a"/><path d="M7 20v2.6M9.5 20v2.6M12 20v2.6M14.5 20v2.6M17 20v2.6" stroke="#e8c25a" stroke-width="1.1" stroke-linecap="round"/></svg>';
const prayIcon = (x) => (x.kind === 'mosque' ? '🕌' : MAT);
const prayKey = (x) => `${x.name}|${x.lat}|${x.lng}`;
const prayerMarkers = new Map(); // prayKey → marker (Singapore ones stay; Malaysian ones come and go with the view)
let pendingPrayer = null; // a place picked in the list or search: its bubble opens once the map is there (and, in Malaysia, its square has loaded)
let prayBack = null; // picked in the list: how to bring that list back
function prayerCard(x) {
  const to = navLinks(x);
  const saved = store.get('navApp');
  const apps = navApps().sort((a, b) => (b[0] === saved) - (a[0] === saved)); // the app they usually use comes first
  const label = x.kind === 'mosque' ? (x.my ? 'Masjid' : 'Mosque') : x.my ? 'Surau / musolla' : 'Musollah (prayer room)';
  return h('div', { class: 'pray-card' },
    h('b', null, x.name),
    h('small', null, label),
    x.address ? h('p', null, x.address) : null,
    x.how ? h('p', null, x.how) : null,
    x.kind === 'musollah' && (!x.my || x.how) ? h('p', { class: 'pray-note' }, `Last checked ${x.my ? 'Dec 2026' : 'Sep 2024'}, it may have moved.`) : null,
    h('b', { class: 'pray-with', id: 'pray-with' }, 'Go there with'),
    h('div', { class: 'pray-go', role: 'group', 'aria-labelledby': 'pray-with' }, apps.map(([id, name, icon]) => h('a', {
      class: id === saved ? 'mine' : null, href: to[id], target: id === 'other' ? null : '_blank', rel: 'noopener'
    }, h('span', { 'aria-hidden': 'true' }, icon), name))),
    photoStrip({ pray_key: prayKey(x) }, x.kind === 'mosque' ? 'Add photo of entrance' : 'Add photo of the way in'),
    prayBack?.key === prayKey(x) && h('button', { class: 'pray-back', type: 'button', onclick: () => { const b = prayBack; map.closePopup(); prayerList(b.kind, b); } }, '‹ Back to the list'));
}
let prayCovers = {}; // prayKey → the community's photo
const prayDivIcon = (x) => {
  const src = prayCovers[prayKey(x)];
  return src
    ? L.divIcon({ className: '', iconSize: [40, 40], iconAnchor: [20, 20], html: `<div class="pray ${x.kind} has-photo" aria-hidden="true">${coverHtml(src, '', 96)}<i>${prayIcon(x)}</i></div>` })
    : L.divIcon({ className: '', iconSize: [34, 34], iconAnchor: [17, 17], html: `<div class="pray ${x.kind}" aria-hidden="true">${prayIcon(x)}</div>` });
};
/** Loads which mosques and musollahs have a photo, then puts it on their icons. */
async function loadPrayCovers() {
  try { prayCovers = (await rpc('pray_covers')) || {}; } catch { return; }
  for (const x of PRAYER) if (prayCovers[prayKey(x)]) prayerMarkers.get(prayKey(x))?.setIcon(prayDivIcon(x));
  for (const m of myShown.values()) if (m.pray && prayCovers[prayKey(m.pray)]) m.setIcon(prayDivIcon(m.pray));
}
function prayerMarker(x) {
  const m = L.marker([x.lat, x.lng], {
    title: x.name, alt: x.name, zIndexOffset: -1000, keyboard: true,
    icon: prayDivIcon(x)
  }).bindPopup(() => prayerCard(x), { maxWidth: Math.min(280, innerWidth - 72), minWidth: Math.min(240, innerWidth - 72), autoPanPaddingTopLeft: [12, 166], autoPanPaddingBottomRight: [12, 128] });
  m.pray = x;
  return m;
}
/** 🕌 icons for mosques and musollahs, shown only when zoomed in so the city view stays clean. */
function startPrayer() {
  prayer.mosque = L.layerGroup();
  prayer.musollah = L.layerGroup();
  for (const x of PRAYER) {
    const m = prayerMarker(x);
    prayerMarkers.set(prayKey(x), m);
    prayer[x.kind].addLayer(m);
  }
  map.on('zoomend', showPrayer);
  map.on('moveend', openPending);
  map.on('moveend', () => showMalaysia().catch(() => {}));
  map.on('popupopen', () => document.body.classList.add('bubble-open')); // the pills at the bottom make room
  map.on('popupclose', () => { prayBack = null; document.body.classList.remove('bubble-open'); });
  showPrayer();
  showMalaysia().catch(() => {});
  loadPrayCovers();
}
/** Each kind shows when it is ticked in Filter and the map is zoomed in. */
function showPrayer() {
  if (!map || !prayer.mosque) return;
  for (const k of ['mosque', 'musollah']) {
    const on = state.filter[k] && map.getZoom() >= PRAY_ZOOM;
    if (on !== map.hasLayer(prayer[k])) on ? prayer[k].addTo(map) : prayer[k].remove();
  }
}
// Malaysia, by 0.5° square. Only the places near the view are on the map, so there are never thousands of icons at once.
const MY_CELL = 0.5;
let myCells = null; // Set of squares that have a file
const myLoaded = new Map(); // square → rows (or a promise while loading)
const myShown = new Map(); // prayKey → marker
const inMalaysiaBox = (lat, lng) => lat > 0.8 && lat < 7.5 && lng > 99.5 && lng < 119.5 && !inSingapore({ lat, lng });
async function showMalaysia() {
  const b = map.getBounds().pad(0.3);
  const c = map.getCenter();
  const want = map.getZoom() >= PRAY_ZOOM && inMalaysiaBox(c.lat, c.lng);
  const keep = new Set();
  if (want) {
    myCells ||= new Set(await (await fetch('/prayer-my/cells.json')).json());
    const cells = [];
    for (let la = Math.floor(b.getSouth() / MY_CELL) * MY_CELL; la < b.getNorth(); la += MY_CELL) {
      for (let lo = Math.floor(b.getWest() / MY_CELL) * MY_CELL; lo < b.getEast(); lo += MY_CELL) {
        const k = `${la}_${lo}`;
        if (myCells.has(k)) cells.push(k);
      }
    }
    for (const k of cells) {
      if (!myLoaded.has(k)) myLoaded.set(k, fetch(`/prayer-my/${k}.json`).then((r) => r.json()).then((rows) => { myLoaded.set(k, rows); return rows; }));
    }
    const lists = await Promise.all(cells.map((k) => myLoaded.get(k)));
    for (const rows of lists) {
      for (const [kind, name, address, lat, lng, how] of rows) {
        if (!b.contains([lat, lng])) continue;
        const x = { kind, name, address, lat, lng, how, my: true };
        const key = prayKey(x);
        keep.add(key);
        if (!myShown.has(key)) { const m = prayerMarker(x); myShown.set(key, m); prayer[kind].addLayer(m); }
      }
    }
  }
  for (const [key, m] of myShown) if (!keep.has(key)) { m.remove(); prayer.mosque.removeLayer(m); prayer.musollah.removeLayer(m); myShown.delete(key); }
  openPending();
}
let myIndex = null;
/** Malaysian masjid and surau by name, for search (loaded on the first search). */
async function myPrayerSpots(q, near) {
  return prayerSpots(q, near, await myAll());
}
/** Shows a mosque or musollah on the map with its bubble. back: the list it was picked from. */
function openPrayer(x, back = null) {
  resetSearch();
  map.closePopup();
  closePrayerCard();
  if (!back && state.view !== 'none') closeSheet(); // from search: an open card would cover the mosque
  if (!state.filter[x.kind]) { state.filter[x.kind] = true; paintFilters(); showPrayer(); }
  pendingPrayer = prayKey(x);
  prayBack = back && { ...back, key: pendingPrayer };
  map.setView([x.lat, x.lng], Math.max(map.getZoom(), 17));
}
function openPending() {
  const m = pendingPrayer && (prayerMarkers.get(pendingPrayer) || myShown.get(pendingPrayer));
  if (!m || !map.hasLayer(m)) return;
  pendingPrayer = null;
  m.openPopup();
}

// ---------- prayer times: MUIS in Singapore, JAKIM in Malaysia (loaded only when needed) ----------
let pt = null; // { mod, sg, zones, my: { code → rows } }
const ptMins = (n) => (n < 60 ? `${n} min` : `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ''}`);
let ptNow = null; // { next, place, source, zone }
/** Where to show times for: the person if we know where they are, else the middle of the map. */
const ptSpot = () => { const at = centre() || map.getCenter(); return { lat: at.lat, lng: at.lng }; };
async function prayerTimesNow() {
  if (state.aiming || !map) return null;
  const at = ptSpot();
  pt ||= { mod: await import('./prayer-time.js'), sg: null, zones: null, my: {} };
  if (inSingapore(at)) {
    pt.sg ||= (await import('./prayer-times-sg.js')).PRAYER_TIMES_SG;
    return { next: pt.mod.nextPrayer(new Date(), pt.sg), place: 'Singapore', source: 'MUIS Muslim Prayer Timetable', estimatedBy: 'MUIS' };
  }
  if (!inMalaysiaBox(at.lat, at.lng)) return null;
  pt.zones ||= await (await fetch('/prayer-times-my/zones.json')).json();
  const picked = store.get('myZone');
  // A zone picked by hand counts only near that zone (within 80 km), so travelling elsewhere goes back to the nearest one.
  const mine = pt.zones.find((z) => z.code === picked);
  const chosen = mine && pt.mod.zoneFor(at.lat, at.lng, [{ ...mine, auto: true }], 80);
  const zone = chosen || pt.mod.zoneFor(at.lat, at.lng, pt.zones);
  if (!zone) return null;
  pt.my[zone.code] ||= await (await fetch(`/prayer-times-my/${zone.code}.json`)).json();
  const next = pt.mod.nextPrayer(new Date(), pt.my[zone.code], false);
  return next && { next, place: 'Malaysia', source: 'JAKIM e-Solat', zone, picked: !!chosen };
}
async function updatePrayerTimes() {
  const pill = $('pray-now');
  const now = await prayerTimesNow();
  ptNow = now;
  if (!now) { pill.hidden = true; closePrayerCard(); return; }
  const { next } = now;
  $('pray-now-text').replaceChildren(h('b', null, `${next.name} ${next.time}`), ` · in ${ptMins(next.inMinutes)}`);
  pill.setAttribute('aria-label', `Next prayer: ${next.name} at ${next.time}, in ${ptMins(next.inMinutes)}. Show today's prayer times`);
  pill.hidden = false;
  if (!$('pray-card').hidden) fillPrayerCard();
}
const prayerTimesSoon = debounce(() => updatePrayerTimes().catch(() => {}), 300);
function zonePicker(now) {
  const states = [...new Set(pt.zones.map((z) => z.state))];
  const sel = h('select', { id: 'pt-zone', 'aria-label': 'Prayer time zone', onchange: (e) => { store.set('myZone', e.target.value || null); delete $('pray-card').dataset.sig; updatePrayerTimes(); } }, // redrawn even if a far zone was not used, so the list never names the wrong one
    h('option', { value: '' }, now.picked ? 'Nearest zone (automatic)' : `${now.zone.code}: ${now.zone.areas} (nearest)`),
    ...states.map((s) => h('optgroup', { label: s }, ...pt.zones.filter((z) => z.state === s).map((z) => h('option', { value: z.code }, `${z.code}: ${z.areas}`)))));
  sel.value = now.picked ? now.zone.code : '';
  return h('label', { class: 'pt-zone' }, h('span', null, 'Zone'), sel);
}
function fillPrayerCard() {
  const now = ptNow;
  if (!now) return;
  const { next } = now;
  const { today } = next;
  const card = $('pray-card');
  const day = new Date(`${today.date}T12:00:00+08:00`).toLocaleDateString('en-SG', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Singapore' });
  const nowMin = pt.mod.sgNow().minutes;
  const toMin = (hm) => +hm.slice(0, 2) * 60 + +hm.slice(3);
  const past = pt.mod.PRAYERS.filter((p) => toMin(today.times[p]) <= nowMin);
  // It refreshes every 30 seconds: with nothing new to show, leave an open zone list and the keyboard's place alone.
  const sig = JSON.stringify([today, next.name, next.time, !!next.tomorrow, past.length, now.place, now.zone?.code, now.picked]);
  if (card.firstChild && card.dataset.sig === sig) return;
  card.dataset.sig = sig;
  const onZone = document.activeElement?.id === 'pt-zone';
  card.replaceChildren(h('div', null,
    h('div', { class: 'pt-top' }, h('b', null, day, ' · ', now.place),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', icon: I.x, onclick: () => { closePrayerCard(); $('pray-now').focus(); } })),
    h('ol', { class: 'pt-list' }, ...pt.mod.PRAYERS.map((p) => h('li', {
      class: [p === next.name && !next.tomorrow ? 'next' : '', past.includes(p) ? 'past' : ''].join(' ').trim() || null
    }, h('span', null, p, p === 'Syuruk' && h('span', { class: 'sr-only' }, ' (sunrise)')), h('b', null, today.times[p])))),
    next.tomorrow ? h('p', { class: 'pt-note' }, `Next: Subuh tomorrow at ${next.time}`) : null,
    today.estimated ? h('p', { class: 'pt-note' }, `Estimated: ${now.estimatedBy} has not published this date yet.`) : null,
    now.zone ? zonePicker(now) : null,
    h('button', { class: 'pt-go', type: 'button', onclick: prayNearHere }, '🕌 Places to pray near here', h('span', { 'aria-hidden': 'true' }, '›')),
    h('p', { class: 'pt-note' }, `Source: ${now.source}.`)));
  if (onZone) $('pt-zone')?.focus();
}
function openPrayerCard() {
  if (!ptNow) return;
  map.closePopup();
  closeFilterMenu();
  fillPrayerCard();
  $('pray-card').hidden = false;
  $('pray-now').setAttribute('aria-expanded', 'true');
  $('pray-card').querySelector('button, select')?.focus();
}
function closePrayerCard() {
  if ($('pray-card').hidden) return;
  $('pray-card').hidden = true;
  $('pray-now').setAttribute('aria-expanded', 'false');
}
/** Zoom in far enough for the 🕌 and prayer-mat icons, with both kinds switched on. */
function prayNearHere() {
  closePrayerCard();
  state.filter.mosque = state.filter.musollah = true;
  paintFilters();
  map.setView(ptSpot(), Math.max(map.getZoom(), 16));
  prayerList();
}
/** Malaysian masjid and surau, all of them (the search index), loaded once. */
const myAll = () => (myIndex ||= fetch('/prayer-my/index.json').then((r) => r.json())
  .then((rows) => rows.map(([k, name, lat, lng, where]) => ({ kind: k === 'm' ? 'mosque' : 'musollah', name, address: '', where, lat, lng, my: true }))));
/** Every mosque and musollah, nearest first, with how long it takes to walk there. */
async function prayerList(kind = '', at = null) {
  if (state.aiming) stopAim();
  closeResults();
  closeFilterMenu();
  leaveHash();
  state.view = 'pray';
  state.current = null;
  state.prayKind = kind;
  mark();
  const from = at?.from || centre() || map.getCenter();
  const fromText = at?.fromText || (centre() ? (state.spot ? `Nearest to ${state.spot.label}` : 'Nearest to you') : 'Nearest to the middle of the map');
  const apple = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
  const chip = (k, label) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(kind === k), onclick: () => prayerList(k, at && { from, fromText }) }, label);
  const list = h('div', { class: 'pray-list' }, h('p', { class: 'muted' }, 'Loading…'));
  show(head('Places to pray', fromText, { action: close() }), h('div', { class: 'scroll' },
    h('div', { class: 'pray-chips', role: 'group', 'aria-label': 'Show' }, chip('', 'All'), chip('mosque', '🕌 Mosques'), chip('musollah', 'Musollahs')),
    list,
    h('p', { class: 'pt-note pray-foot' }, 'Walking times are estimates (about 5 km/h in a straight line); the real route may be longer.')));
  snap('full');
  // Only the country you are in: crossing the border to pray is not worth it.
  const all = inSingapore(from) ? PRAYER : await myAll().catch(() => []);
  if (state.view !== 'pray' || state.prayKind !== kind) return;
  const here = L.latLng(from.lat, from.lng);
  const rows = all.filter((x) => !kind || x.kind === kind).map((x) => ({ x, m: here.distanceTo([x.lat, x.lng]) })).sort((a, b) => a.m - b.m);
  if (!rows.length) return list.replaceChildren(h('p', { class: 'muted' }, 'No places to pray found here yet.'));
  const row = ({ x, m }) => {
    const walk = walkMins(m);
    const label = x.kind === 'mosque' ? (x.my ? 'Masjid' : 'Mosque') : x.my ? 'Surau' : 'Musollah';
    return h('div', { class: 'pray-row' },
      h('button', { class: 'pray-main', type: 'button', onclick: () => {
        const back = { from, fromText, kind, shown, scroll: list.closest('.scroll').scrollTop };
        closeSheet(); // the map and the bubble need the room
        openPrayer(x, back);
      } },
        h('span', { class: 'pray-ico', 'aria-hidden': 'true', icon: x.kind === 'mosque' ? undefined : MAT }, x.kind === 'mosque' ? '🕌' : null),
        h('span', { class: 'pray-text' }, h('b', null, x.name), h('small', null, [label, x.address || x.where].filter(Boolean).join(' · '))),
        h('span', { class: 'pray-time' }, h('b', null, walk ? `🚶 ${walk}` : '🚗 far'), h('small', null, far(m)))),
      walk && h('a', { class: 'pray-walk', href: walkingLink(x, apple), target: '_blank', rel: 'noopener' }, 'Walk there'));
  };
  let shown = 0;
  const more = h('button', { class: 'btn soft wide', type: 'button' });
  const next = () => {
    more.before(...rows.slice(shown, shown + 20).map(row));
    shown = Math.min(rows.length, shown + 20);
    more.textContent = `Show ${Math.min(20, rows.length - shown)} more`;
    more.hidden = shown >= rows.length;
  };
  more.onclick = next;
  list.replaceChildren(more);
  do next(); while (shown < Math.min(at?.shown || 0, rows.length));
  if (at?.scroll) list.closest('.scroll').scrollTop = at.scroll;
}
function startPrayerTimes() {
  const pill = h('button', { id: 'pray-now', class: 'chip pray-now', type: 'button', hidden: true, 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-controls': 'pray-card',
    onclick: (e) => { e.stopPropagation(); $('pray-card').hidden ? openPrayerCard() : closePrayerCard(); } },
  h('span', { 'aria-hidden': 'true' }, '🕌'), h('span', { id: 'pray-now-text' }));
  const card = h('div', { id: 'pray-card', role: 'dialog', 'aria-label': 'Prayer times today', hidden: true });
  $('filter-menu').after(pill, card);
  document.addEventListener('pointerdown', (e) => { if (!card.hidden && !card.contains(e.target) && !pill.contains(e.target)) closePrayerCard(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !card.hidden) { closePrayerCard(); pill.focus(); } });
  setInterval(prayerTimesSoon, 30e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) prayerTimesSoon(); });
  prayerTimesSoon();
}

/** Clean vector map without other shops' icons. Falls back to image tiles when that is not possible. */
async function addBaseMap() {
  const raster = () => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
  try {
    if (!cfg.mapStyle || !document.createElement('canvas').getContext('webgl2')) throw new Error('no vector map');
    const r = await fetch(cfg.mapStyle);
    if (!r.ok) throw new Error('no map style');
    const style = await r.json();
    const paint = {
      background: '#f7faf6', park: '#cfeed6', 'landcover-grass': '#d9f1de', 'landcover-grass-park': '#cfeed6', 'landcover-wood': '#c4e8cd',
      water: '#b5e2ee', 'landuse-residential': '#f7faf6', 'landuse-commercial': '#fdf6ea', building: '#eceee9', 'building-top': '#f3f4f0'
    };
    for (const l of style.layers) {
      if (paint[l.id]) l.paint = { ...l.paint, [l.type === 'background' ? 'background-color' : 'fill-color']: paint[l.id] };
      if (l['source-layer'] === 'poi') l.layout = { ...l.layout, visibility: l.id === 'poi_transit' ? 'visible' : 'none' };
    }
    maplibregl.setWorkerUrl('/vendor/maplibre-worker.js');
    map.attributionControl.addAttribution('<a href="https://openfreemap.org">OpenFreeMap</a> &copy; <a href="https://www.openmaptiles.org/">OpenMapTiles</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>');
    const layer = L.maplibreGL({ style, attributionControl: false }).addTo(map);
    gl = layer;
    let ok = false;
    layer.getMaplibreMap().on('data', (e) => { if (e.dataType === 'source' && e.tile) ok = true; });
    setTimeout(() => { if (!ok && !document.hidden) { layer.remove(); gl = null; raster(); } }, 20000);
  } catch {
    raster();
  }
}
/** Landmarks help when aiming a pin, and are clutter the rest of the time. */
function landmarks(on) {
  const m = gl?.getMaplibreMap();
  if (!m?.isStyleLoaded()) return;
  for (const id of ['poi_r1', 'poi_r7', 'poi_r20']) if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
}

let seq = 0;
async function load() {
  const mine = ++seq;
  try {
    let places;
    const kind = foodKind();
    if (!kind) {
      places = []; // both food ticks off: places to pray only
    } else if (state.filter.fav || state.filter.group) {
      // Every favourite, not just the ones in view, so moving the map never hides one.
      places = account.user ? (await myFavourites()).places.filter((p) => p.status !== 'removed' && (!state.filter.group || state.group?.ids.includes(p.id))
        && ((state.filter.certified && p.certified) || (state.filter.muslim && p.muslimOwned) || (state.filter.friendly && p.muslimFriendly))) : [];
    } else if (state.mode === 'near' && centre()) {
      places = await rpc('places_near', { lat: centre().lat, lng: centre().lng, radius: RADIUS, kind });
    } else {
      const b = map.getBounds();
      places = await rpc('places_in_box', { s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast(), kind });
    }
    if (mine !== seq) return;
    state.nearAll = places;
    // "Where": only places with that kind among the ones they show (the community's top 3, or what we know).
    if (state.filter.where) places = places.filter((p) => kindsShown(p).includes(state.filter.where));
    // A food search shown on the map ("See all noodle spots within 2 km"): only those spots.
    if (state.match) places = places.filter((p) => state.match.ids.has(p.id));
    state.places = places;
    drawMarkers();
    updateCount();
    if (state.view === 'list') renderList();
  } catch (e) { if (mine === seq) toast(e.message); }
}
const loadSoon = debounce(load, 200);

function drawMarkers() {
  const seen = new Set();
  const add = [];
  for (const p of state.places) {
    seen.add(p.id);
    const fav = !!p.myFavourite;
    const sig = [shade(p), p.lat, p.lng, p.type, fav, p.cover].join();
    const old = state.markers.get(p.id);
    if (old?.sig === sig) continue;
    if (old) cluster.removeLayer(old);
    const m = L.marker([p.lat, p.lng], {
      title: fav ? `${p.name}, favourite` : p.name, alt: p.name,
      // A favourite is a red heart, its tip on the spot; every other place is the usual teardrop pin.
      icon: fav
        ? L.divIcon({ className: '', iconSize: [44, 44], iconAnchor: [22, 40], html: `<div class="pin fav">${HEART}<span>${coverHtml(p.cover, iconOf(p), 64)}</span></div>` })
        : L.divIcon({ className: '', iconSize: [40, 48], iconAnchor: [20, 48], html: `<div class="pin ${shade(p)}${p.cover ? ' has-photo' : ''}"><span>${coverHtml(p.cover, iconOf(p), 96)}</span></div>` })
    });
    m.placeId = p.id;
    m.sig = sig;
    m.shade = shade(p);
    m.fav = fav;
    m.on('click', () => go(p.id));
    m.on('add', mark);
    state.markers.set(p.id, m);
    add.push(m);
  }
  const gone = [];
  for (const [id, m] of state.markers) if (!seen.has(id)) { gone.push(m); state.markers.delete(id); }
  cluster.removeLayers(gone);
  cluster.addLayers(add);
  mark();
}
function mark() {
  for (const [id, m] of state.markers) m.getElement()?.classList.toggle('on', state.view === 'place' && id === state.current?.id);
}
function updateCount() {
  const n = state.places.length;
  $('count').textContent = state.match && foodKind()
    ? (n ? `${state.match.icon} ${state.match.label}: ${n} ${n === 1 ? 'spot' : 'spots'} within 2 km` : `${state.match.icon} ${state.match.label}: none within 2 km yet`)
    : !foodKind() ? 'Food spots hidden: open Filter to show them'
    : state.filter.group
    ? `📁 ${shorten(state.group?.name || 'My group', 16)}: ${n} ${n === 1 ? 'place' : 'places'}`
    : state.filter.fav
    ? (n ? `${n} ${n === 1 ? 'favourite' : 'favourites'}` : 'No favourites yet: tap ♥ on a place')
    : state.mode === 'near' && centre()
    ? (n ? `${n >= 500 ? '500+' : n} ${spotWord(state.places)}${n === 1 ? '' : 's'} within 2 km${state.spot ? ` of ${state.spot.label}` : ''}` : `No spots within 2 km${state.spot ? ` of ${state.spot.label}` : ''} yet`)
    : n >= 500 ? `500+ ${spotWord(state.places)}s here, zoom in to see more` : `${n} ${spotWord(state.places)}${n === 1 ? '' : 's'} here`;
  $('count').hidden = state.aiming;
  paintLoc();
}

/** "Halal near me": find the user, ring 2 km around them, and list what is inside. */
function nearMe({ quiet = false } = {}) {
  return new Promise((resolve) => {
    // Why it failed, in words people can act on: blocked (code 1), or the device could not tell (2, 3).
    const failed = (err) => {
      $('near').classList.remove('busy');
      state.locOff = true;
      const phone = /Android|iPhone|iPad/.test(navigator.userAgent);
      if (!quiet && !locCard('help')) {
        toast(!navigator.geolocation ? 'This browser cannot share your location. Search a place or postcode instead.'
          : err?.code === 1
            ? (phone ? 'Location is off for HalalPinIt. Allow it in your phone settings, then tap Near me again.'
              : 'Location is blocked for this site. Click the 🔒 left of the web address, allow Location, then tap Near me again.')
            : (phone ? "Couldn't find you. Turn on Location on your phone, or search a place or postcode instead."
              : "Couldn't find you. Check that location is on in your computer's settings, or search a place or postcode instead."), 8000);
      }
      state.mode = 'area';
      $('near').setAttribute('aria-pressed', 'false');
      load();
      resolve(null);
    };
    if (!navigator.geolocation) return failed();
    $('near').classList.add('busy');
    const found = (pos) => {
      $('near').classList.remove('busy');
      state.locOff = false;
      if ($('loc')?.open) $('loc').close();
      state.here = L.latLng(pos.coords.latitude, pos.coords.longitude);
      state.spot = null;
      state.match = null;
      paintFilters();
      if (state.found) { state.found.remove(); state.found = null; }
      state.mode = 'near';
      $('near').setAttribute('aria-pressed', 'true');
      if (state.hereMarker) state.hereMarker.setLatLng(state.here);
      else state.hereMarker = L.marker(state.here, { interactive: false, keyboard: false, zIndexOffset: 1000, icon: L.divIcon({ className: '', html: '<div class="you"></div>', iconSize: [20, 20] }) }).addTo(map);
      if (ring) ring.setLatLng(state.here);
      else ring = L.circle(state.here, { radius: RADIUS, color: '#0b7f52', weight: 2, dashArray: '6 8', fillColor: '#0b7f52', fillOpacity: 0.05, interactive: false }).addTo(map);
      if (state.aiming) map.setView(state.here, 18);
      else map.fitBounds(ring.getBounds(), { paddingTopLeft: [10, 120], paddingBottomRight: [10, 90] });
      const loaded = load();
      if (!quiet && !state.aiming && !store.get('moodOff')) loaded.then(askMood);
      resolve(state.here);
    };
    // First a precise fix (GPS on phones). If that times out or the device cannot tell (a computer without GPS),
    // try once more with a rough, faster one from Wi-Fi. Blocked stays blocked: no second ask.
    navigator.geolocation.getCurrentPosition(found, (err) => {
      if (err?.code === 1) return failed(err);
      navigator.geolocation.getCurrentPosition(found, failed, { enableHighAccuracy: false, timeout: 15000, maximumAge: 300000 });
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  });
}

// ---------- top picks: decide where to eat ----------
/** After "What do you feel like?": the best few places within 2 km, with their reasons, instead of a long list. */
async function showPicks(where) {
  state.filter.where = where;
  paintFilters();
  await load();
  const ranked = state.places.map((p) => ({ p, s: pickScore(p, {}, metres(p)) })).filter((x) => x.s !== null).sort((a, b) => b.s - a.s);
  const top = ranked.slice(0, 30);
  let info = {};
  try { info = await rpc('pick_info', { ids: top.map((x) => x.p.id) }); } catch { /* the picks still work without the extras */ }
  const foods = account.user ? account.profile?.foods || [] : [];
  for (const x of top) {
    const s = pickScore(x.p, info[x.p.id] || {}, metres(x.p));
    x.s = s === null ? -Infinity : s + (foodMatch(x.p, info[x.p.id] || {}, foods) ? 8 : 0);
  }
  top.sort((a, b) => b.s - a.s);
  // Real choices: a second branch with the same name waits behind every other place.
  const seen = new Set();
  const all = [...top, ...ranked.slice(30)].map((x) => x.p);
  const first = [];
  const again = [];
  for (const p of all) { const k = p.name.trim().toLowerCase(); (seen.has(k) ? again : first).push(p); seen.add(k); }
  state.picks = { where, info, shown: 3, list: [...first, ...again], all: state.places.length };
  renderPicks();
  snap('half');
}
const MOOD_TITLE = { mall: 'in a shopping mall', hawker: 'at a hawker / food court', '': '' };
function renderPicks() {
  const pk = state.picks;
  if (!pk) return renderList();
  leaveHash();
  state.view = 'picks';
  state.current = null;
  mark();
  const shown = pk.list.slice(0, pk.shown);
  const seeAll = h('button', { class: 'link small see-all', type: 'button', onclick: () => renderList() }, `See all ${pk.all >= 500 ? '500+' : pk.all} ›`);
  const scroll = h('div', { class: 'scroll' },
    shown.length
      ? [h('div', { class: 'pick-list' }, shown.map((p, i) => pickCard(p, pk.info[p.id] || {}, i === 0))),
        pk.list.length > pk.shown && h('button', { class: 'btn soft wide', type: 'button', onclick: () => { pk.shown += 3; renderPicks(); } }, 'Show 3 more'),
        h('p', { class: 'muted small picks-why' }, 'Picked for you by halal certainty, what people say, and how close it is. Places with a flag being checked are left out.')]
      : h('div', { class: 'empty' }, h('div', { class: 'big', 'aria-hidden': 'true' }, '🌴'),
        h('b', null, `No picks ${MOOD_TITLE[pk.where] || ''} within 2 km yet`),
        h('p', null, 'Try "Anything", see all spots, or pin a place you know.'),
        h('button', { class: 'btn primary', type: 'button', icon: I.pin, onclick: startPin }, 'Pin a spot')));
  show(head('Top picks', `${MOOD_TITLE[pk.where] ? `${MOOD_TITLE[pk.where]}, ` : ''}within 2 km of ${fromWhere()}`, { action: seeAll }), scroll);
}
/** One pick: photo, name, walk, the trust line, what people say, what people order, and Go there. */
function pickCard(p, info, best) {
  const plate = () => h('span', { class: `pick-img plate ${shade(p)}`, 'aria-hidden': 'true' }, iconOf(p));
  const two = p.worth?.two || 0;
  const one = p.worth?.one || 0;
  const said = [two && `👍👍 ${two} must try`, one && `👍 ${one} come back`].filter(Boolean).join(' · ') || 'No votes yet';
  const sure = !p.flagged && ((p.certified && p.certifiedConfirmed) || (p.muslimOwned && p.muslimConfirmed));
  return h('article', { class: `pick${best ? ' best' : ''}` },
    best && h('span', { class: 'pick-badge' }, '⭐ Top pick'),
    h('button', { class: 'pick-main', type: 'button', 'aria-label': `${p.name}, details`, onclick: () => { state.backTo = 'picks'; go(p.id); } },
      info.photo ? h('img', { class: 'pick-img', src: info.photo, alt: '', loading: 'lazy', onerror: (e) => e.target.replaceWith(plate()) }) : plate(),
      h('span', { class: 'pick-text' },
        h('span', { class: 'pick-top' }, h('b', null, p.name), h('small', null, walkText(metres(p)))),
        h('small', { class: 'pick-kind' }, kindText(p) || `${iconOf(p)} ${TYPES[p.type]?.label || ''}`),
        h('span', { class: `pick-line trust${sure ? '' : ' unsure'}` }, trustLine(p, info)),
        h('span', { class: 'pick-line' }, said),
        dishText(info) && h('span', { class: 'pick-line dish' }, '🍽️ ', dishText(info)),
        (() => { const f = account.user && foodMatch(p, info, account.profile?.foods || []); return f && h('span', { class: 'pick-line likes' }, `💚 You like ${f[1].replace(/^\S+\s/, '')}`); })())),
    h('div', { class: 'pick-acts' },
      h('button', { class: 'btn primary grow', type: 'button', icon: I.go, onclick: () => goThere(p) }, 'Go there'),
      h('button', { class: 'btn soft', type: 'button', onclick: () => { state.backTo = 'picks'; go(p.id); } }, 'Details')));
}

/** Next time after Go there (30 minutes to 3 days later): "How was it?" with one tap. Feeds the picks. */
function askHowItWas() {
  if (store.get('howOff')) return;
  const g = store.get('lastGo');
  if (!g?.id) return;
  const age = Date.now() - g.at;
  if (age > 3 * 86400000) { store.set('lastGo', null); return; }
  if (age < 30 * 60000 || document.querySelector('.howwas')) return;
  const done = () => { store.set('lastGo', null); card.remove(); };
  const rate = (level, thanks) => needLogin(async () => {
    try { await rpc('set_worth', { place_id: g.id, level }); toast(thanks); load(); } catch (e) { toast(e.message); }
    done();
  });
  const card = h('section', { class: 'howwas', 'aria-label': `How was ${g.name}?` },
    h('div', { class: 'howwas-head' }, h('b', null, `How was ${g.name}?`),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', icon: I.x, onclick: done })),
    h('div', { class: 'howwas-btns' },
      h('button', { class: 'worth', type: 'button', onclick: () => rate(2, 'Thanks! Marked as a must try.') }, '👍👍 Must try'),
      h('button', { class: 'worth', type: 'button', onclick: () => rate(1, "Thanks! Noted you'd come back.") }, "👍 I'd come back"),
      h('button', { class: 'worth', type: 'button', onclick: () => rate(-1, 'Thanks. We will show it less often.') }, '👎 Not for me')),
    h('button', { class: 'link small', type: 'button', onclick: done }, "Didn't go"));
  document.body.append(card);
}

// ---------- Android testers for Google Play ----------
/**
 * Asks a signed-in person once whether their sign-in email may be added as a Google Play tester.
 * change: opened from the account page (always shows). Otherwise it waits for other pop-ups to close,
 * and "Not now" lets it ask again on a later visit, up to 3 times.
 */
async function askTester({ change = false } = {}) {
  const dlg = $('tester');
  if (!dlg || typeof dlg.showModal !== 'function' || !(account.user && account.profile)) return;
  if (!change) {
    if (state.testerAsked || (store.get('testerLater') || 0) >= 3) return;
    state.testerAsked = true;
  }
  let me;
  try { me = await rpc('my_tester'); } catch { return; }
  if (!change && me.answered) return;
  const busy = () => dlg.open || document.querySelector('dialog[open], .howwas') || state.aiming;
  for (let i = 0; !change && busy() && i < 20; i++) await new Promise((r) => setTimeout(r, 3000));
  if (busy()) return;
  const tick = h('input', { type: 'checkbox', ...(me.wants ? { checked: true } : {}) });
  const later = () => { if (!change) store.set('testerLater', (store.get('testerLater') || 0) + 1); dlg.close(); };
  dlg.replaceChildren(
    h('button', { class: 'icon-btn x', type: 'button', 'aria-label': 'Close', icon: I.x, onclick: later }),
    h('div', { class: 'loc-big', 'aria-hidden': 'true' }, '📱'),
    h('h2', { id: 'tester-title' }, 'Help HalalPinIt launch on Google Play'),
    h('p', { class: 'muted' }, "We're looking for people with an Android phone to try the app before it goes public. It's free, and you can stop any time."),
    h('label', { class: 'check tester-check' }, tick,
      h('span', null, 'Yes, add ', h('b', null, me.email || 'my sign-in email'), ' as a tester. ',
        h('small', { class: 'muted' }, 'This must be the Google account on your Android phone.'))),
    h('button', { class: 'btn primary wide', type: 'button', onclick: async () => {
      try {
        const r = await rpc('set_tester', { wants: tick.checked });
        dlg.close();
        toast(r.wants ? 'Thank you! We will email you an invite to test the Android app.' : 'Saved. You are not on the tester list.', 6000);
        if (change) showAccount();
      } catch (e) { toast(e.message); }
    } }, 'Save'),
    !change && h('div', { class: 'tester-later' },
      h('button', { class: 'link', type: 'button', onclick: later }, 'Not now'),
      h('span', { 'aria-hidden': 'true' }, '·'),
      h('button', { class: 'link', type: 'button', onclick: async () => {
        store.set('testerLater', 3);
        dlg.close();
        try { await rpc('set_tester', { wants: false }); } catch { /* still stops asking on this device */ }
        toast("Okay, we won't ask again. You can still join under Me → Settings.", 6000);
      } }, "Don't remind me")));
  dlg.showModal();
}

// ---------- location card ----------
/** What the browser says about location for this site: 'granted', 'prompt', 'denied', or 'unknown' when it cannot tell. */
async function locState() {
  try { return (await navigator.permissions.query({ name: 'geolocation' })).state; } catch { return 'unknown'; }
}
/** The small "📍 Location off" pill above the count, and a dot on Near me, while we cannot see where they are. */
function paintLoc() {
  const off = !!state.locOff && !state.here;
  $('near')?.classList.toggle('off', off);
  const hint = $('loc-hint');
  if (hint) hint.hidden = !off || !!state.spot || state.aiming;
}
/**
 * mode 'ask': before the browser's own question, say why (first visit).
 * mode 'help': location is off; carry on with a place typed or the middle of the map, or see how to turn it on.
 * Returns false when the card cannot open (then the caller shows a message instead).
 */
/** "Use my home area (Tampines)", for people who set one on the Me page. */
function homeBtn(close) {
  const home = account.user && account.profile?.home;
  if (!home) return null;
  return h('button', { class: 'app', type: 'button', onclick: () => { close(); nearSpot({ lat: home.lat, lng: home.lng, label: home.label || 'home' }, { ask: true }); } },
    h('span', { 'aria-hidden': 'true' }, '🏠'), h('b', null, `Use my home area (${home.label || 'home'})`), h('small', null, 'Set on your Me page'));
}
function locCard(mode) {
  const dlg = $('loc');
  if (!dlg || typeof dlg.showModal !== 'function') return false;
  const close = () => dlg.close();
  const search = h('button', { class: 'app', type: 'button', onclick: () => { close(); $('q').focus(); } },
    h('span', { 'aria-hidden': 'true' }, '🔍'), h('b', null, 'Type an area, MRT or postcode'), h('small', null, 'See halal food within 2 km of it'));
  const middle = h('button', { class: 'app', type: 'button', onclick: () => {
    close();
    const c = map.getCenter();
    nearSpot({ lat: c.lat, lng: c.lng, label: 'the middle of the map' }, { ask: true });
  } }, h('span', { 'aria-hidden': 'true' }, '🗺️'), h('b', null, 'Use the middle of the map'), h('small', null, 'Move the map later and tap this again'));
  const tryAgain = () => { close(); nearMe(); };
  if (mode === 'ask') {
    dlg.replaceChildren(
      h('button', { class: 'icon-btn x', type: 'button', 'aria-label': 'Close', icon: I.x, onclick: close }),
      h('div', { class: 'loc-big', 'aria-hidden': 'true' }, '📍'),
      h('h2', { id: 'loc-title' }, 'Find halal food near you'),
      h('p', { class: 'muted' }, 'HalalPinIt uses your location only to show places within 2 km of you. It is not saved.'),
      h('button', { class: 'btn primary wide', type: 'button', onclick: tryAgain }, 'Use my location'),
      h('p', { class: 'muted small loc-next' }, 'Your phone will ask next: tap ', h('b', null, 'Allow'), '.'),
      h('button', { class: 'btn soft wide', type: 'button', onclick: () => { close(); $('q').focus(); } }, 'Search an area or postcode instead'));
  } else {
    const steps = LOC_HELP[deviceKind(navigator.userAgent, !!navigator.brave, navigator.maxTouchPoints || 0)] || LOC_HELP.other;
    dlg.replaceChildren(
      h('button', { class: 'icon-btn x', type: 'button', 'aria-label': 'Close', icon: I.x, onclick: close }),
      h('h2', { id: 'loc-title' }, "We can't see your location"),
      h('p', { class: 'muted' }, "That's okay. Pick a place and we'll show halal food within 2 km of it."),
      h('div', { class: 'apps' }, homeBtn(close), search, middle),
      h('details', { class: 'loc-how' }, h('summary', null, 'Turn on location'),
        h('ol', null, steps.map((t) => h('li', null, t))),
        h('button', { class: 'btn primary wide', type: 'button', onclick: tryAgain }, 'Try again')));
  }
  if (!dlg.open) dlg.showModal();
  return true;
}

// ---------- list ----------
function tags(p) {
  return h('div', { class: 'tags' }, badgeText(p).map((b) =>
    h('span', { class: `tag ${b.kind} ${b.sure ? '' : 'unsure'}` }, b.text, h('small', null, b.note))));
}

/**
 * "What kind of place is this?": up to 3 chips, under headings. The first two groups show; "More kinds" opens the rest.
 * With onSubmit it has its own Submit selection button; with onChange (the pin form) it reports the picks as they change.
 */
function kindPicker({ onSubmit, onChange, picked = [] } = {}) {
  picked = picked.slice(0, PLACE_KIND_MAX);
  const note = h('p', { class: 'muted small kind-note', 'aria-live': 'polite' });
  const hint = h('p', { class: 'kind-hint small', role: 'status', hidden: true });
  let send;
  let open = false;
  const say = (msg) => { note.textContent = msg ?? (picked.length ? `${picked.length} of ${PLACE_KIND_MAX} picked` : ''); };
  const chip = (k) => {
    const [, label, icon] = kindOf(k);
    const b = h('button', { class: 'kind', type: 'button', 'data-kind': k, 'aria-pressed': String(picked.includes(k)), onclick: () => {
      const i = picked.indexOf(k);
      if (i >= 0) picked.splice(i, 1);
      else if (picked.length >= PLACE_KIND_MAX) return say(`Up to ${PLACE_KIND_MAX}. Tap one to take it off first.`);
      else picked.push(k);
      b.setAttribute('aria-pressed', String(picked.includes(k)));
      if (send) send.disabled = !picked.length;
      say();
      hints();
      onChange?.(picked.slice());
    } }, h('span', { 'aria-hidden': 'true' }, icon), label);
    return b;
  };
  const groups = KIND_GROUPS.map(([name, keys], i) => {
    const chips = keys.map(chip);
    return { late: i > 0, chips, el: h('div', { class: 'kind-group', role: 'group', 'aria-label': name }, h('p', { class: 'kind-name' }, name), h('div', { class: 'kinds' }, chips)) };
  });
  const more = h('button', { class: 'link kind-more', type: 'button', onclick: () => { open = !open; paint(); } });
  // Closed, the later groups still show what is ticked in them.
  const paint = () => {
    for (const g of groups) {
      if (!g.late) continue;
      for (const c of g.chips) c.hidden = !open && c.getAttribute('aria-pressed') !== 'true';
      g.el.hidden = g.chips.every((c) => c.hidden);
    }
    more.textContent = open ? 'Fewer kinds ▴' : 'More kinds: stalls, vans, homes, malls… ▾';
    more.setAttribute('aria-expanded', String(open));
  };
  const hints = () => {
    hint.textContent = [
      picked.includes('home') && `To protect their home, we only show the block and street.${onChange ? ' If it is a house, leave out the house number and put the pin on the street.' : ''}`,
      onChange && picked.some((k) => MOVING_KINDS.includes(k)) && 'It moves? Pin its usual spot and put its days and times in the tip.'
    ].filter(Boolean).join(' ');
    hint.hidden = !hint.textContent;
  };
  if (onSubmit) send = h('button', { class: 'btn primary wide', type: 'button', disabled: !picked.length, onclick: () => onSubmit(picked.slice()) }, 'Submit selection');
  say();
  paint();
  hints();
  return h('div', { class: 'kind-pick' }, h('div', { role: 'group', 'aria-label': 'What kind of place is this?' }, groups.map((g) => g.el)), more, hint, note, send);
}

/** Let search engines know about a new page now (best effort: never in the way of the person posting). */
const announce = (path) => fetch('/api/indexnow', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ path }) }).catch(() => {});

/** Singapore only: let people check MUIS's own list. Its page has no link to one shop, so copy the name to paste in. */
function muisCheck(p) {
  if (!inSingapore(p)) return null;
  return h('div', { class: 'muis-check' },
    h('p', { class: 'muted' }, 'Double-check it yourself:'),
    h('a', { class: 'btn soft muis', href: MUIS_URL, target: '_blank', rel: 'noopener', onclick: () => {
      navigator.clipboard?.writeText(p.name)
        .then(() => toast('Name copied: paste it in the MUIS search box.'))
        .catch(() => toast(`Type "${p.name}" in the MUIS search box.`));
      if (!navigator.clipboard) toast(`Type "${p.name}" in the MUIS search box.`);
    } }, 'MUIS site ↗'));
}

function item(p, opts) {
  const pick = typeof opts === 'object' ? opts?.pick : null;
  const gone = p.status === 'removed';
  const bits = [far(metres(p)), spotOf(p)?.name, kindsShown(p).map(kindLabel).join(', '), levelName(p.level), p.unit].filter(Boolean).join(' · ');
  return h('button', { class: 'item', type: 'button', disabled: gone, onclick: () => (pick ? pick(p) : go(p.id)) },
    h('span', { class: `plate ${shade(p)}`, 'aria-hidden': 'true' }, coverThumb(p.cover, 128) && h('img', { src: coverThumb(p.cover, 128), alt: '', loading: 'lazy', onerror: (e) => e.target.remove() }), iconOf(p)),
    h('span', { class: 'mid' },
      h('b', null, p.name, p.myFavourite && h('span', { class: 'fav-mark', 'aria-label': 'Favourite' }, ' ♥')),
      h('span', { class: 'sub' }, noBreak(bits)),
      h('span', { class: 'sub' }, gone ? (p.removedReason === 'closed' ? 'Shop closed' : p.removedReason === 'lapsed' ? 'No halal badge left' : p.removedReason === 'duplicate' ? 'Listed twice' : 'Removed')
        : `${[p.certified && 'Halal certified', p.muslimOwned && 'Muslim-owned', p.muslimFriendly && (sellsAlcohol(p) ? '🍷 Muslim-friendly, alcohol sold' : 'Muslim-friendly')].filter(Boolean).join(', ')}${p.flagged ? ' · flag being checked' : p.status === 'confirmed' ? '' : ' · unconfirmed'}`)),
    !gone && loved(p) > 0 && h('span', { class: 'love', 'aria-label': `${p.worth.one} would come back, ${p.worth.two} say must try` },
      p.worth.two ? `👍👍 ${p.worth.two}` : `👍 ${p.worth.one}`));
}

/** 📸 Photos: an Instagram-like grid of 4 and 5 star Food Moment photos at the places in the list, nearest shown in small words. */
function photosTab(list, fresh) {
  const box = h('div', { class: 'ig-wrap' }, state.listPhotos?.tiles || h('p', { class: 'muted' }, 'Loading photos…'));
  const ids = list.slice(0, 150).map((p) => p.id);
  const key = ids.join();
  const byId = new Map(list.map((p) => [p.id, p]));
  const paint = (picked) => {
    box.replaceChildren(picked.length
      ? h('div', { class: 'ig-grid' }, picked.map((x) => {
        const p = byId.get(x.placeId);
        const d = centre() ? far(metres(p)) : '';
        return h('button', { class: 'ig-tile', type: 'button', 'aria-label': `${x.dish} at ${p.name}${d ? `, ${d} away` : ''}`, onclick: () => go(p.id) },
          h('img', { src: coverThumb(x.src, 320) || x.src, alt: '', loading: 'lazy', onerror: (e) => { e.target.closest('.ig-tile').remove(); } }),
          d && h('small', { class: 'ig-dist' }, `📍 ${d}`));
      }))
      : h('div', { class: 'empty empty-card' }, h('div', { class: 'big', 'aria-hidden': 'true' }, '📸'),
        h('b', null, 'No food photos here yet'), h('p', null, 'Ate somewhere good? Share a photo of one dish with a few words.'), momentButton()));
    state.listPhotos = { key, tiles: box.firstChild };
  };
  // A new look each time the List opens; the same photos while it stays open (the map refreshing does not shuffle them).
  if (!fresh && state.listPhotos?.key === key) return box;
  if (!ids.length) { paint([]); return box; }
  rpc('moment_photos', { ids }).then((rows) => { if (state.view === 'list') paint(pickPhotos(rows, byId)); })
    .catch(() => box.replaceChildren(h('p', { class: 'muted' }, 'Photos could not load. Try again soon.')));
  return box;
}
/** A shop card for the 🏬 Directory: the community's photo (or the food icon) with the name inside, and how far. */
function dirCard(p) {
  const d = centre() ? far(metres(p)) : '';
  const photo = coverThumb(p.cover, 320);
  const parts = nameParts(p.name);
  return h('button', { class: `dir-card ${shade(p)}${photo ? ' has-photo' : ''}`, type: 'button', 'aria-label': `${p.name}${sellsAlcohol(p) ? ', alcohol sold here' : ''}${d ? `, ${d} away` : ''}`, disabled: p.status === 'removed', onclick: () => go(p.id) },
    photo ? h('img', { class: 'dir-photo', src: photo, alt: '', loading: 'lazy', onerror: (e) => { e.target.closest('.dir-card').classList.remove('has-photo'); e.target.remove(); } }) : null,
    logoEl(p, photo ? 'dir-logo dir-badge' : 'dir-logo', { small: !!photo }),
    h('span', { class: 'dir-text' },
      photo && h('b', { class: 'dir-name' }, parts.main),
      (parts.where || parts.stall) && h('small', { class: 'dir-where' }, [parts.stall && `Stall ${parts.stall}`, parts.where].filter(Boolean).join(' ')),
      sellsAlcohol(p) && h('small', { class: 'dir-wine' }, '🍷 Alcohol sold')),
    (d || p.myFavourite) && h('small', { class: 'dir-tag' }, p.myFavourite && h('i', { class: 'dir-fav', 'aria-label': 'Favourite' }, '♥'), d));
}

function renderList() {
  state.backTo = null;
  const wasList = state.view === 'list';
  const was = wasList ? $('panel').querySelector('.scroll')?.scrollTop || 0 : 0;
  state.view = 'list';
  state.current = null;
  mark();
  const list = [...state.places];
  if (state.sort === 'near' && centre()) list.sort((a, b) => metres(a) - metres(b));
  else if (state.sort === 'loved') list.sort((a, b) => loved(b) - loved(a));
  else if (state.sort === 'new') list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const sortBtn = (id, label) => h('button', { type: 'button', 'aria-pressed': String(state.sort === id), onclick: () => { state.sort = id; renderList(); } }, label);
  const near = state.mode === 'near' && centre();
  const grouped = state.filter.group;
  const favs = state.filter.fav || grouped;
  // Same as the ♥ Favourites chip on the map: on shows only your favourites, off goes back to everything.
  const favBtn = h('button', { class: 'fav-seg', type: 'button', 'aria-pressed': String(favs), onclick: () => (grouped ? setFilter('group', false) : showFavourites(!favs)) },
    h('span', { 'aria-hidden': 'true' }, '♥'), ' Favourites');
  const tab = store.get('listTab') === 'photos' ? 'photos' : 'dir';
  const tabBtn = (id, label) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === id), onclick: () => { store.set('listTab', id); renderList(); } }, label);
  const scroll = h('div', { class: 'scroll' },
    h('div', { class: 'list-tabs', role: 'tablist', 'aria-label': 'Show as' }, tabBtn('dir', '🏬 Directory'), tabBtn('photos', '📸 Photos')),
    tab === 'dir' && h('div', { class: 'seg', role: 'group', 'aria-label': 'Sort and show' },
      list.length > 1 && [centre() && sortBtn('near', 'Nearest'), sortBtn('loved', 'Most loved'), sortBtn('new', 'Newest')], favBtn),
    favs && h('div', { class: 'group-bar', role: 'group', 'aria-label': 'Which favourites' },
      h('button', { class: 'chip', type: 'button', 'aria-pressed': String(!grouped), onclick: () => grouped && showFavourites(true) }, 'All favourites'),
      state.group
        ? h('button', { class: 'chip', type: 'button', 'aria-pressed': String(grouped), onclick: () => !grouped && setFilter('group', true) }, `📁 ${state.group.name}`)
        : h('button', { class: 'chip', type: 'button', onclick: groupForm }, '📁 Make a group')),
    list.length
      ? tab === 'photos' ? photosTab([...list].sort((a, b) => (centre() ? metres(a) - metres(b) : 0)), !wasList) : h('div', { class: 'dir-grid' }, list.slice(0, 150).map(dirCard))
      : !foodKind()
        ? h('div', { class: 'empty' }, h('div', { class: 'big', 'aria-hidden': 'true' }, '🍽️'),
          h('b', null, 'Food spots are hidden'),
          h('p', null, 'Halal certified, Muslim-owned and Muslim-friendly are all off in Filter.'),
          h('button', { class: 'btn primary', type: 'button', onclick: () => { state.filter.certified = state.filter.muslim = true; paintFilters(); load(); } }, 'Show food spots'))
      : grouped
        ? h('div', { class: 'empty' }, h('div', { class: 'big', 'aria-hidden': 'true' }, '📁'),
          h('b', null, 'Nothing to show in this group'),
          h('p', null, 'Add some of your favourites to it, or check your other filters.'),
          h('button', { class: 'btn primary', type: 'button', onclick: groupForm }, 'Edit group'))
      : favs
        ? h('div', { class: 'empty' }, h('div', { class: 'big', 'aria-hidden': 'true' }, '♡'),
          h('b', null, 'No favourites yet'),
          h('p', null, 'Tap ♥ on a place to keep it here.'))
        : h('div', { class: 'empty' }, h('div', { class: 'big', 'aria-hidden': 'true' }, '🌴'),
          h('b', null, near ? 'Nothing pinned within 2 km yet' : 'No spots here yet'),
          h('p', null, 'Know a good halal place nearby? Pin it for everyone.'),
          h('button', { class: 'btn primary', type: 'button', icon: I.pin, onclick: startPin }, 'Pin a spot')));
  show(grouped
    ? head(state.group?.name || 'My group', count(list.length, 'place'), { action: !wide() && close() })
    : favs
    ? head(list.length ? count(list.length, 'favourite') : 'Favourites', 'saved by you', { action: !wide() && close() })
    : head(list.length ? `${count(list.length, spotWord(list))}` : 'HalalPinIt', near ? `within 2 km of ${fromWhere()}` : 'in this area', { action: !wide() && close() }), scroll);
  scroll.scrollTop = was;
  if (!wide() && $('sheet').dataset.snap === 'closed') snap('half');
}

function openBuilding(ids) {
  leaveHash();
  state.view = 'building';
  state.current = null;
  mark();
  const ps = state.places.filter((p) => ids.includes(p.id)).sort((a, b) => a.level - b.level);
  show(head(`${count(ps.length, 'spot')} in one place`, ps[0]?.address, { back: () => renderList() }), h('div', { class: 'scroll' }, ps.map(item)));
  snap('half');
}

// ---------- place ----------
const hashId = () => Number((location.hash.match(/^#\/p\/(\d+)$/) || [])[1]) || 0;
function go(id) { if (hashId() === id) openPlace(id); else location.hash = `#/p/${id}`; }
function leaveHash() { if (location.hash) history.pushState(null, '', location.pathname); }

/** quiet: a refresh after signing in, which must not cover a form the sign-in just opened. */
async function openPlace(id, { quiet = false } = {}) {
  if (state.aiming) stopAim();
  closeResults();
  clearFlagSpot();
  try {
    const [place, posts, flags, infos] = await Promise.all([rpc('place_detail', { place_id: id }), rpc('posts_for_place', { place_id: id }),
      rpc('place_flags', { place_id: id }).catch(() => []), rpc('pick_info', { ids: [id] }).catch(() => ({}))]);
    if (hashId() !== id || (quiet && state.view !== 'place')) return;
    renderPlace(place, posts, flags, infos[id] || {});
    snap('half');
    focusOn(place.lat, place.lng);
  } catch (e) {
    toast(e.message);
    // Listed twice: show the place that was kept.
    if (e.hint === 'moved' && Number(e.details)) return go(Number(e.details));
    closeSheet();
    load();
  }
}

/** One "I confirm" toggle. The count is kept behind the scenes. */
function claimRow(p, claim, label, hint) {
  const on = p.myVotes.includes(claim);
  return h('button', { class: 'claim', type: 'button', 'aria-pressed': String(on), onclick: () => act(p, () => rpc('cast_vote', { place_id: p.id, claim, active: !on })) },
    h('span', { class: 'tick', icon: I.check }),
    h('span', { class: 'mid' }, h('b', null, label), hint && h('small', null, hint)));
}

/** Runs a change on a place, then shows the result (or what happened to it). */
function act(p, fn) {
  needLogin(async () => {
    try {
      const fresh = await fn();
      if (fresh?.status === 'removed') {
        toast(fresh.removedReason === 'closed' ? 'Marked as closed and taken off the map.' : 'No halal badge left, so it is off the map.');
        closeSheet();
      } else {
        if (p.status !== 'confirmed' && fresh?.status === 'confirmed') { celebrate(); toast('Confirmed by the community!'); }
        await openPlace(p.id);
      }
      load();
    } catch (e) {
      toast(e.message);
      if (e.hint === 'gone') { closeSheet(); load(); }
    }
  });
}

/**
 * A part of the place card that stays hidden until its icon in the action row is tapped,
 * and stays open while it is being used (the card re-renders after each action).
 * Returns [button, panel]. Which panels are open is kept in state.openPanels for the current place.
 */
function hiddenPanel(p, key, { id, title, btnClass, btnLabel, word, icon, iconText, n = 0, body }) {
  const isOpen = () => state.openPanels.has(key);
  let panel;
  const set = (open, scroll) => {
    if (open) state.openPanels.add(key); else state.openPanels.delete(key);
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    if (open && scroll) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const btn = h('button', { class: `act ${btnClass}`, type: 'button', 'aria-controls': id, 'aria-expanded': String(isOpen()),
    'aria-label': btnLabel, onclick: () => set(!isOpen(), true) },
  h('span', { class: 'ico', icon, 'aria-hidden': 'true' }, iconText), h('span', { class: 'w', 'aria-hidden': 'true' }, word),
  n > 0 && h('b', { class: 'count', 'aria-hidden': 'true' }, String(n)));
  panel = h('section', { class: `panel ${key}`, id, hidden: !isOpen() },
    h('div', { class: 'panel-head' }, h('h2', { class: 'h2' }, title),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Close ${title.toLowerCase()}`, icon: I.x, onclick: () => set(false) })),
    [body].flat(Infinity));
  return [btn, panel];
}

function renderPlace(p, posts, flags = [], info = {}) {
  const top = state.view === 'place' && state.current?.id === p.id ? $('panel').querySelector('.scroll')?.scrollTop : 0;
  if (state.current?.id !== p.id) state.openPanels = new Set(); // a new place starts with its panels hidden
  state.view = 'place';
  state.current = p;
  mark();
  const blogger = account.profile?.blogger;
  const claim = account.profile?.claims?.find((c) => c.placeId === p.id);

  const worthBtn = (level, label, n) => h('button', { class: 'worth', type: 'button', 'aria-pressed': String(p.myWorth === level),
    'aria-label': n === undefined ? label : `${label}: ${n}`, onclick: () => act(p, () => rpc('set_worth', { place_id: p.id, level: p.myWorth === level ? 0 : level })) },
  h('span', { 'aria-hidden': 'true' }, level === 2 ? '👍👍' : level === 1 ? '👍' : '👎'), h('span', null, label), n !== undefined && h('b', null, String(n)));

  // Badges still waiting for confirmations.
  const pending = [];
  if (p.certified && !p.certifiedConfirmed) pending.push(claimRow(p, 'certified', 'It is halal certified', p.certBody && p.certBody !== 'Other' ? `By ${p.certBody}` : null));
  if (p.muslimOwned && !p.muslimConfirmed) pending.push(claimRow(p, 'muslim_owned', 'It is Muslim-owned'));
  if (p.muslimFriendly && !p.friendlyConfirmed) pending.push(sellsAlcohol(p) ? claimRow(p, 'muslim_friendly', 'The meat is halal, but alcohol is sold here') : claimRow(p, 'muslim_friendly', 'The food is Muslim-friendly', 'The meat is halal'));

  const flagBtn = (label, hint, fn) => h('button', { class: 'claim flag-opt', type: 'button', onclick: () => needLogin(fn) },
    h('span', { class: 'tick', 'aria-hidden': 'true' }, '⚑'), h('span', { class: 'mid' }, h('b', null, label), hint && h('small', null, hint)));
  const mineHere = myMoment(p.id);
  const moments = posts.filter((x) => x.kind === 'moment' && x.id !== mineHere?.id);
  const blogs = posts.filter((x) => x.kind !== 'moment');
  const shown = moments.length + (mineHere ? 1 : 0);
  const [blogBtnEl, blogBox] = hiddenPanel(p, 'blog', {
    id: 'blog-box', title: 'Food Moments', btnClass: 'blog', word: 'Moments', icon: I.pen, n: shown,
    btnLabel: shown ? `Food Moments (${shown})` : 'Food Moments',
    body: [
      mineHere && h('div', { class: 'moment-mine' }, h('p', { class: `review ${mineHere.review || 'live'}` }, mineHere.review === 'live' ? 'Yours' : `Yours · ${MOMENT_STATUS[mineHere.review]}`), momentCard(mineHere)),
      moments.map((x) => momentCard(x)),
      !shown && h('p', { class: 'muted' }, 'No Food Moments yet. Ate here? Share one dish in a few words.'),
      blogger?.status !== 'rejected' && h('button', { class: 'btn soft wide', type: 'button', icon: I.pen, onclick: () => shareMoment(p) }, mineHere ? 'Edit your Food Moment' : 'Share a Food Moment'),
      blogs.length > 0 && [h('p', { class: 'label', style: { 'margin-top': '16px' } }, 'Older blog posts'), blogs.map((x) => momentCard(x))]] });
  const [flagBtnEl, changes] = hiddenPanel(p, 'changes', {
    id: 'flag-box', title: 'More', btnClass: 'flag', word: 'More', iconText: '⋯', n: flags.length,
    btnLabel: flags.length ? `More: flag a problem (${count(flags.length, 'flag')} to check)` : 'More: flag a problem, another map app',
    body: [
    h('button', { class: 'claim flag-opt map-opt', type: 'button', onclick: () => pickNav(p) },
      h('span', { class: 'tick', 'aria-hidden': 'true' }, '🗺️'), h('span', { class: 'mid' }, h('b', null, 'Open in a different map app'), h('small', null, 'Google Maps, Waze…'))),
    h('h3', { class: 'label' }, 'Flag a problem'),
    flags.length > 0 && h('div', { class: 'to-check' }, h('p', { class: 'label' }, 'Flags to check'),
      h('p', { class: 'muted' }, 'Compare the old details with the new ones. Only answer what you know.'),
      flags.map((f) => flagCard(p, f))),
    h('p', { class: 'muted' }, 'Others check what you flag, and the map updates once enough people agree.'),
    h('p', { class: 'label' }, 'Wrong details'),
    flagBtn('The address or location is wrong', 'Or it moved. Move the pin, fix the address, level or unit', () => flagLocation(p)),
    flagBtn('The name is wrong', null, () => flagName(p)),
    flagBtn("It's the wrong branch or chain", p.chain ? `Now a branch of ${p.chain.name}. Branches share the logo` : 'Branches of one chain share the logo', () => flagBranch(p)),
    p.hours && !p.canSetHours && flagBtn('The opening hours are wrong', null, () => hoursForm(p)),
    flagBtn('Something else', 'Tell the admin team in your own words', () => flagOther(p)),
    h('p', { class: 'label' }, 'Halal status'),
    !p.certified && claimRow(p, 'certified', 'It is now halal certified'),
    !p.muslimOwned && claimRow(p, 'muslim_owned', 'It is now Muslim-owned'),
    !p.muslimFriendly && claimRow(p, 'muslim_friendly', 'It sells alcohol (Muslim-friendly)', 'The meat is halal, but alcohol is sold here'),
    p.muslimFriendly && (sellsAlcohol(p) ? claimRow(p, 'no_alcohol', 'It does not sell alcohol', 'The food is still Muslim-friendly') : claimRow(p, 'alcohol', 'It sells alcohol', 'The food is still Muslim-friendly')),
    h('p', { class: 'label' }, 'Not halal anymore'),
    p.certified && claimRow(p, 'lost_certified', 'It lost its halal certificate', 'No certificate any more'),
    p.muslimOwned && claimRow(p, 'lost_muslim_owned', 'It is no longer Muslim-owned'),
    claimRow(p, 'not_halal', 'It is not halal at all any more', p.muslimFriendly ? 'The meat is not halal. Takes it off the map' : 'Not certified and not Muslim-owned. Takes it off the map'),
    h('div', { class: 'closed' },
      h('p', null, 'Has it closed for good?'),
      h('div', { class: 'row' },
        h('button', { class: 'mini', type: 'button', 'aria-pressed': String(p.myClosed === 1), onclick: () => act(p, () => rpc('report_closed', { place_id: p.id, value: p.myClosed === 1 ? 0 : 1 })) }, 'It closed'),
        (p.closedNet > 0 || p.myClosed === -1) && h('button', { class: 'mini', type: 'button', 'aria-pressed': String(p.myClosed === -1), onclick: () => act(p, () => rpc('report_closed', { place_id: p.id, value: p.myClosed === -1 ? 0 : -1 })) }, 'Still open')))] });

  const owner = p.isOwner
    ? h('button', { class: 'btn soft wide', type: 'button', icon: I.shop, onclick: () => ownerForm(p) }, 'Update as the owner')
    : !p.hasOwner && (claim?.status === 'pending'
      ? h('p', { class: 'muted' }, 'Your owner claim is being checked.')
      : h('button', { class: 'icon-btn owner-btn', type: 'button', icon: I.shop, 'aria-label': 'I own this place', title: 'I own this place', onclick: () => needLogin(() => claimForm(p)) }));

  // The unit only when the address does not already say it.
  const squash = (t) => String(t || '').toLowerCase().replace(/[\s#]/g, '');
  const unit = p.unit && !squash(p.address).includes(squash(p.unit)) ? ` · Unit ${p.unit}` : '';
  const away = centre() ? ` · ${far(metres(p))} away` : '';
  const sureBadge = badgeText(p).some((b) => b.sure);
  const scroll = h('div', { class: 'scroll' }, h('div', { class: 'place' },
    h('div', { class: 'place-hero' },
      h('div', { class: 'hero-sign' },
        p.logo
          ? h('button', { class: 'hero-logo-btn', type: 'button', 'aria-label': `See the logo of ${p.name}`, onclick: () => logoViewer(p) }, logoEl(p, 'hero-logo', { small: true }))
          : [logoEl(p, 'hero-logo', { small: true }), logoUpload(p, '📷 Add logo', (fresh) => { state.current = fresh; renderPlaceAgain(); load(); }, 'add-logo')]),
      h('div', { class: 'hero-text' },
        h('div', { class: 'halal-row' },
          h('p', { class: `trust${sellsAlcohol(p) ? ' wine' : sureBadge && !p.flagged ? '' : ' unsure'}` }, trustLine(p, info)),
          !p.muslimFriendly && muisCheck(p)),
        dishText(info) && h('p', { class: 'dish' }, '🍽️ ', dishText(info)))),
    p.muslimFriendly && friendlyNoteEl(p),
    placeGrid(p, () => { if (!state.openPanels.has('blog')) blogBtnEl.click(); else $('blog-box')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }),
    h('div', { class: 'where' },
      h('p', { class: 'where-top' },
        p.level != null && h('span', { class: 'lvl', title: levelName(p.level) }, p.level > 0 ? `L${p.level}` : levelShort(p.level)),
        spotOf(p)
          ? h('button', { class: 'mall tap', type: 'button', title: 'What kind of place is this?', onclick: () => openKind(p) }, `${spotOf(p).icon} ${spotOf(p).name}`)
          : h('span', { class: 'lvl-word' }, p.level === 0 ? 'Ground floor' : levelName(p.level))),
      h('p', { class: 'addr' }, noBreak(p.address), noBreak(unit), away)),
    hoursRow(p),
    p.note && h('p', { class: 'note' }, p.note),
    h('button', { class: 'btn primary wide go', type: 'button', icon: I.go, onclick: () => goThere(p) }, 'Go there'),
    h('div', { class: 'acts' },
      h('button', { class: 'act fav', type: 'button', 'aria-pressed': String(!!p.myFavourite),
        'aria-label': p.myFavourite ? 'Saved. Remove from favourites' : 'Save to favourites',
        onclick: () => act(p, async () => {
          if (p.myFavourite) return removeFavourite(p);
          const fresh = await rpc('set_favourite', { place_id: p.id, favourite: true });
          toast('Saved to your favourites.');
          return fresh;
        }) }, h('span', { class: 'ico', 'aria-hidden': 'true' }, p.myFavourite ? '♥' : '♡'), h('span', { class: 'w', 'aria-hidden': 'true' }, p.myFavourite ? 'Saved' : 'Save')),
      h('button', { class: 'act share', type: 'button', 'aria-label': 'Share', onclick: () => share(p) },
        h('span', { class: 'ico', icon: I.share, 'aria-hidden': 'true' }), h('span', { class: 'w', 'aria-hidden': 'true' }, 'Share')),
      blogBtnEl,
      flagBtnEl),
    p.myFavourite && state.group && groupToggle(p),
    h('div', { class: 'worth-row' }, h('span', { class: 'label' }, 'Worth it?'),
      h('div', { class: 'worths' }, worthBtn(1, "I'd come back", p.worth.one), worthBtn(2, 'Must try', p.worth.two), worthBtn(-1, 'Not for me')),
      p.chain && h('p', { class: 'muted small chain-note' }, `Branch of ${p.chain.name}. The thumbs, photos and Food Moments here are for this location only.`)),
    kindSection(p),
    pending.length > 0 && h('section', { class: 'confirm-row' }, h('h2', { class: 'h2' }, 'Can you confirm?'),
      h('p', { class: 'muted' }, 'Only confirm what you know.'), pending),
    blogBox,
    changes,
    h('div', { class: 'by' },
      h('span', { class: 'by-who' }, p.by && avatarEl({ ...p.byAvatar, name: p.by }), `${p.muis && !p.by ? 'From the MUIS halal list' : `Pinned by ${p.by || 'someone'}`}, ${new Date(p.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`),
      !p.isOwner && owner),
    p.isOwner && owner,
    p.mine && p.status !== 'confirmed' && h('button', { class: 'link danger', type: 'button', onclick: () => removePin(p) }, 'Delete my pin')));
  // The one line saying what kind of place it is: the top 3 (the community's, or what we know), else its type.
  // Tapping it opens "What kind of place is this?".
  const sub = h('button', { class: 'tap', type: 'button', title: 'What kind of place is this?', onclick: () => openKind(p) },
    kindText(p) || `${iconOf(p)} ${TYPES[p.type]?.label || ''}`);
  show(head(p.name, sub, { back: () => { leaveHash(); if (state.backTo === 'picks' && state.picks) renderPicks(); else renderList(); } }), scroll);
  scroll.scrollTop = top || 0;
}

/** Places where this person tapped "Not now": the question stays closed there (on this device) unless they ask for it. */
const kindSkipped = (id) => (store.get('kindSkip') || []).includes(id);
function setKindSkip(id, skip) {
  const list = (store.get('kindSkip') || []).filter((x) => x !== id);
  if (skip) list.push(id);
  store.set('kindSkip', list.slice(-500));
}
/** Opens "What kind of place is this?" on the card (even after Not now) and scrolls to it. */
function openKind(p) {
  const slot = document.querySelector('.kind-slot');
  if (!slot) return;
  setKindSkip(p.id, false);
  slot.replaceChildren(kindBox(p));
  slot.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
const kindSection = (p) => {
  const slot = h('div', { class: 'kind-slot' });
  if (Array.isArray(p.myKinds)) slot.append(kindBox(p));
  else if (!kindSkipped(p.id)) {
    slot.append(h('div', { class: 'kind-ask' },
      h('button', { class: 'kind-open', type: 'button', onclick: () => openKind(p) },
        h('span', { 'aria-hidden': 'true' }, '💬 '), 'Help others: what kind of place is this?', h('b', null, ' Answer ›')),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Not now', icon: I.x, onclick: () => {
        setKindSkip(p.id, true);
        slot.replaceChildren();
        toast('Okay. Tap the label under the name if you want to answer later.');
      } })));
  }
  return slot;
};

/** "What kind of place is this?" on the place card: the question until they answer (once), then what they said.
 *  What the place already tells us (its mall, its type) starts ticked. */
function kindBox(p) {
  const totals = kindTotals(p.kinds).slice(0, 3);
  const sofar = totals.length > 0 && h('p', { class: 'muted small' }, (p.myKinds ? '' : 'So far: ') + totals.map(([k, n]) => `${kindLabel(k)} ${n}`).join(' · '));
  if (Array.isArray(p.myKinds)) {
    return h('p', { class: 'kind-said muted small' }, 'Kind of place, you said: ', h('b', null, p.myKinds.map(kindLabel).join(', ')));
  }
  const notNow = h('button', { class: 'link small not-now', type: 'button', onclick: () => {
    setKindSkip(p.id, true);
    document.querySelector('.kind-slot')?.replaceChildren();
    toast('Okay. Tap the label under the name if you want to answer later.');
  } }, 'Not now ✕');
  return h('section', { class: 'kind-box' }, h('div', { class: 'kind-head' }, h('h2', { class: 'h2' }, 'What kind of place is this?'), notNow),
    h('p', { class: 'muted' }, `Select up to ${PLACE_KIND_MAX}. You can answer once for each place.`), sofar,
    kindPicker({ picked: knownKinds(p), onSubmit: (kinds) => act(p, async () => {
      const fresh = await rpc('submit_place_kind', { place_id: p.id, kinds });
      toast('Thanks! Saved.');
      return fresh;
    }) }));
}

async function removePin(p) {
  if (!confirm(`Delete your pin for ${p.name}?`)) return;
  try { await rpc('delete_place', { place_id: p.id }); toast('Pin deleted.'); closeSheet(); load(); } catch (e) { toast(e.message); }
}
const placeUrl = (p) => `${location.origin}/food/${encodeURIComponent(p.slug)}`;
const copyText = async (t, done) => { try { await navigator.clipboard.writeText(t); toast(done); } catch { toast('Could not copy that.'); } };
/** Can this browser's own share list take it (with the picture, if there is one)? */
const canShare = (file) => !!navigator.share && (!file || !!navigator.canShare?.({ files: [file] }));
/** Opens the phone's own share list. With a picture the link goes inside the message: many apps drop a separate link. */
async function sendShare({ title, text, url, file }) {
  try {
    await navigator.share(file ? { files: [file], text: `${text}\n${url}` } : { title, text, url });
    return true;
  } catch (e) {
    if (e.name !== 'AbortError') toast('Could not share that.'); // AbortError: they closed the list
    return false;
  }
}
/** WhatsApp, Telegram and Copy, for browsers without a share list. */
function shareButtons(text, url) {
  const to = shareLinks(text, url);
  return [h('a', { class: 'btn soft', href: to.whatsapp, target: '_blank', rel: 'noopener' }, 'WhatsApp'),
    h('a', { class: 'btn soft', href: to.telegram, target: '_blank', rel: 'noopener' }, 'Telegram')];
}
function shareDialog(title, ...kids) {
  const dlg = $('share');
  dlg.replaceChildren(h('button', { class: 'icon-btn x', type: 'button', 'aria-label': 'Close', icon: I.x, onclick: () => dlg.close() }),
    h('h2', { id: 'share-title' }, title), ...kids.filter(Boolean));
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
  return dlg;
}
/** A link and its words: straight to the phone's share list, else a pop-up with the ways to send it. */
function shareLink({ title, text, url }) {
  if (canShare()) { $('share').close(); return sendShare({ title, text, url }); }
  shareDialog(title, h('p', { class: 'share-msg' }, text, h('br'), url),
    h('div', { class: 'share-ways' }, shareButtons(text, url), h('button', { class: 'btn soft span', type: 'button', onclick: () => copyText(`${text}\n${url}`, 'Copied.') }, 'Copy message')));
}
const shareApp = () => shareLink({ title: 'Share HalalPinIt', text: SHARE_APP, url: location.origin });
/** Share on a place: "I'm eating here" with a picture, or just its name and link. */
function share(p) {
  const opt = (icon, label, sub, fn) => h('button', { class: 'app', type: 'button', onclick: fn }, h('span', { 'aria-hidden': 'true' }, icon), h('b', null, label, h('small', null, sub)));
  shareDialog(`Share ${p.name}`, h('div', { class: 'apps share-apps' },
    opt('🍽️', "I'm eating here", 'A picture and message for your friends', () => eatingHere(p)),
    opt('📍', 'Share this place', 'Its name and link', () => shareLink({ title: p.name, text: `${p.name}: halal food on HalalPinIt`, url: placeUrl(p) }))));
}

/** "I'm eating here": a tall picture for a chat, a WhatsApp Status or a Story. Nothing is saved or sent to HalalPinIt. */
function eatingHere(p) {
  const text = eatingText(p);
  const url = placeUrl(p);
  let file = null;
  let shown = null; // the preview's address
  let turn = 0;
  const pic = h('img', { class: 'share-pic', alt: `Picture: I'm eating here, ${p.name}`, width: 1080, height: 1920 });
  const send = h('button', { class: 'btn primary wide', type: 'button', icon: I.share, disabled: true, onclick: () => sendShare({ title: p.name, text, url, file }) }, 'Share');
  const save = h('a', { class: 'btn soft', download: `halalpinit-${p.slug}.jpg` }, 'Save picture');
  const ways = h('div', { class: 'share-ways' });
  const draw = async (own) => {
    const mine = ++turn;
    const blob = await eatingPicture(p, own);
    if (mine !== turn || !$('share').open) return;
    // Made before Share is tapped: phones refuse a share list that opens too long after the tap.
    file = new File([blob], `halalpinit-${p.slug}.jpg`, { type: 'image/jpeg' });
    if (shown) URL.revokeObjectURL(shown);
    pic.src = save.href = shown = URL.createObjectURL(blob);
    send.hidden = !canShare(file);
    send.disabled = false;
    ways.replaceChildren(...(send.hidden ? shareButtons(text, url) : []), h('button', { class: 'btn soft', type: 'button', onclick: () => copyText(`${text}\n${url}`, 'Message copied.') }, 'Copy message'), save);
  };
  const addText = h('span', null, 'Add my food photo');
  const input = h('input', { type: 'file', accept: 'image/*', class: 'sr-only', onchange: async () => {
    const f = input.files[0];
    input.value = '';
    if (!f) return;
    try { await draw(await shrinkPhoto(f)); addText.textContent = 'Change my photo'; } catch { toast('That photo could not be opened. Try another one.'); }
  } });
  const dlg = shareDialog("I'm eating here", pic,
    h('label', { class: 'btn soft wide share-add' }, input, h('span', { 'aria-hidden': 'true' }, '📷'), addText),
    send, ways,
    h('p', { class: 'muted small' }, 'Your photo stays on this device. Some apps send only the picture: use Copy message to add the link.'));
  dlg.addEventListener('close', () => { turn++; if (shown) URL.revokeObjectURL(shown); shown = null; }, { once: true });
  draw().catch(() => toast('Could not make the picture.'));
}
const loadImg = async (src) => { const i = new Image(); i.src = src; await i.decode(); return i; };
/** Splits text into lines that fit, making the letters smaller until it takes few enough lines. */
function fitText(g, text, { size, min, weight, width, lines }) {
  const words = noBreak(text).split(/\s+/).filter(Boolean);
  for (let s = size; ; s -= 4) {
    g.font = `${weight} ${s}px Nunito, system-ui, sans-serif`;
    const out = [];
    for (const w of words) {
      const next = out.length ? `${out.at(-1)} ${w}` : w;
      if (out.length && g.measureText(next).width <= width) out[out.length - 1] = next; else out.push(w);
    }
    if (s <= min || (out.length <= lines && out.every((l) => g.measureText(l).width <= width))) return { size: s, lines: out };
  }
}
/** Draws the picture (1080 × 1920): their food photo, else the place's photo, else its shop sign; then what and where. */
async function eatingPicture(p, own = null) {
  await Promise.all([600, 800, 900].map((w) => document.fonts.load(`${w} 40px Nunito`))).catch(() => {});
  const W = 1080, H = 1920, TOP = 1080;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#123c2d';
  g.fillRect(0, 0, W, H);
  const cover = !own && p.cover ? await loadImg(p.cover).catch(() => null) : null;
  const photo = own ? await loadImg(own) : cover;
  if (photo) {
    const k = Math.max(W / photo.naturalWidth, TOP / photo.naturalHeight);
    const w = photo.naturalWidth * k, ht = photo.naturalHeight * k;
    g.save();
    g.beginPath();
    g.rect(0, 0, W, TOP);
    g.clip();
    g.drawImage(photo, (W - w) / 2, (TOP - ht) / 2, w, ht);
    g.restore();
  } else await drawSign(g, p, W, TOP);

  g.textAlign = 'center';
  g.textBaseline = 'middle';
  // The label sits across the edge of the photo.
  g.font = '900 56px Nunito, system-ui, sans-serif';
  const label = "🍽️ I'm eating here";
  const lw = g.measureText(label).width + 96;
  g.fillStyle = '#db2c49';
  g.beginPath();
  g.roundRect((W - lw) / 2, TOP - 56, lw, 112, 56);
  g.fill();
  g.fillStyle = '#fff';
  g.fillText(label, W / 2, TOP + 3);

  let y = TOP + 110;
  const write = (text, o) => {
    const t = fitText(g, text, { width: W - 140, ...o });
    g.font = `${o.weight} ${t.size}px Nunito, system-ui, sans-serif`;
    g.fillStyle = o.colour;
    for (const l of t.lines) { y += t.size * 0.6; g.fillText(l, W / 2, y); y += t.size * 0.6; }
    y += o.gap;
  };
  write(p.name, { ...(p.name.length > 45 ? { size: 64, lines: 3 } : { size: 92, lines: 2 }), min: 40, weight: 900, colour: '#fff', gap: 14 });
  if (p.address) write(p.address, { size: 42, min: 28, weight: 600, lines: 2, colour: '#d5e6dd', gap: 22 });
  const halal = shareHalal(p);
  if (halal && p.muslimFriendly) {
    write(halal, { size: 42, min: 34, weight: 800, lines: 3, colour: sellsAlcohol(p) ? '#ffd9df' : '#fff', gap: 0 });
  } else if (halal) {
    write(halal, { size: 46, min: 30, weight: 800, lines: 1, colour: '#fff', gap: 0 });
    write(`on HalalPinIt, ${new Date().toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' })}`, { size: 32, min: 28, weight: 600, lines: 1, colour: '#a9c6b8', gap: 0 });
  }
  // Clear of the buttons apps draw over the bottom of a Story.
  const icon = await loadImg('/icon-192.png').catch(() => null);
  g.font = '900 48px Nunito, system-ui, sans-serif';
  const site = 'halalpinit.com';
  const sw = g.measureText(site).width;
  const x = (W - sw - (icon ? 92 : 0)) / 2;
  if (icon) g.drawImage(icon, x, 1690, 72, 72);
  g.textAlign = 'left';
  g.fillStyle = '#fff';
  g.fillText(site, x + (icon ? 92 : 0), 1729);
  return new Promise((done, no) => c.toBlob((bl) => (bl ? done(bl) : no(new Error('no picture'))), 'image/jpeg', 0.9));
}
/** The same signboard as in the lists, or the shop's own logo on it. */
async function drawSign(g, p, W, H) {
  const colour = logoOf(p.chainKey || brandKey(p.name) || p.name).colour;
  g.fillStyle = '#e4f1ea';
  g.fillRect(0, 0, W, H);
  const x = 170, w = W - 340, y = 290, bh = 570;
  g.fillStyle = '#fff';
  g.strokeStyle = colour;
  g.lineWidth = 12;
  g.beginPath();
  g.roundRect(x, y, w, bh, 40);
  g.fill();
  g.stroke();
  const top = y + 50, bottom = y + bh - 50;
  const logo = p.logo ? await loadImg(p.logo).catch(() => null) : null;
  if (logo) {
    const k = Math.min((w - 130) / logo.naturalWidth, (bottom - top) / logo.naturalHeight);
    const lw = logo.naturalWidth * k, lh = logo.naturalHeight * k;
    g.drawImage(logo, (W - lw) / 2, (top + bottom - lh) / 2, lw, lh);
    return;
  }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = colour;
  g.font = '110px system-ui, sans-serif';
  g.fillText(iconOf(p), W / 2, top + 70);
  const t = fitText(g, signName(p), { size: 104, min: 36, weight: 900, width: w - 130, lines: 2 });
  g.font = `900 ${t.size}px Nunito, system-ui, sans-serif`;
  g.fillStyle = colour;
  const mid = (top + 140 + bottom) / 2;
  t.lines.forEach((l, i) => g.fillText(l, W / 2, mid + (i - (t.lines.length - 1) / 2) * t.size * 1.1));
}

// ---------- going there ----------
const APPS = [
  ['google', 'Google Maps', '🗺️'], ['waze', 'Waze', '🚗'], ['apple', 'Apple Maps', '🍎'], ['other', 'Another map app', '📍']
];
/** The map apps this device can open. */
function navApps() {
  const apple = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
  const android = /Android/.test(navigator.userAgent);
  return APPS.filter(([id]) => (id !== 'other' || android) && (id !== 'apple' || apple || !android));
}
function openNav(p, app) {
  const url = navLinks(p)[app];
  if (app === 'other') location.href = url;
  else window.open(url, '_blank', 'noopener');
}
function goThere(p) {
  store.set('lastGo', { id: p.id, name: p.name, at: Date.now() });
  const app = store.get('navApp');
  if (app && navLinks(p)[app]) openNav(p, app);
  else pickNav(p);
}
function pickNav(p) {
  const dlg = $('go');
  const remember = h('input', { type: 'checkbox', checked: true });
  dlg.replaceChildren(
    h('button', { class: 'icon-btn x', type: 'button', 'aria-label': 'Close', icon: I.x, onclick: () => dlg.close() }),
    h('h2', null, 'Open in'), h('p', { class: 'muted' }, p.name),
    h('div', { class: 'apps' }, navApps().map(([id, label, icon]) => h('button', { class: 'app', type: 'button', onclick: () => {
      if (remember.checked) store.set('navApp', id);
      dlg.close();
      openNav(p, id);
      if (state.current?.id === p.id) renderPlaceAgain();
    } }, h('span', { 'aria-hidden': 'true' }, icon), label))),
    h('label', { class: 'check' }, remember, h('span', null, 'Remember my choice')));
  dlg.showModal();
}
/** After Near me: what do they feel like within 2 km? Shopping mall, hawker centre, anything, or a search. */
const MOODS = [['mall', '🛍️', 'In a shopping mall'], ['hawker', '🍜', 'At a hawker / food court'], ['', '🍽️', 'Anything']];
function askMood() {
  const dlg = $('mood');
  if (!dlg || dlg.open || state.aiming || state.mode !== 'near') return;
  const all = state.nearAll || [];
  const count = (k) => (k ? all.filter((p) => kindsShown(p).includes(k)).length : all.length);
  const off = h('input', { type: 'checkbox', checked: !!store.get('moodOff'), onchange: (e) => store.set('moodOff', e.target.checked) });
  dlg.replaceChildren(
    h('button', { class: 'icon-btn x', type: 'button', 'aria-label': 'Close', icon: I.x, onclick: () => dlg.close() }),
    h('h2', { id: 'mood-title' }, 'What do you feel like?'), h('p', { class: 'muted' }, `Halal food within 2 km of ${fromWhere()}`),
    h('div', { class: 'apps' },
      MOODS.map(([k, icon, label]) => {
        const n = count(k);
        return h('button', { class: `app${n ? '' : ' none'}`, type: 'button', onclick: () => {
          dlg.close();
          showPicks(k);
        } }, h('span', { 'aria-hidden': 'true' }, icon), h('b', null, label), h('small', null, n ? `${n >= 500 ? '500+' : n} ${n === 1 ? 'spot' : 'spots'}` : 'none yet'));
      }),
      h('button', { class: 'app', type: 'button', onclick: () => { dlg.close(); $('q').focus(); } },
        h('span', { 'aria-hidden': 'true' }, '🔍'), h('b', null, 'Search for a food or place'), h('small', null, 'noodle, Indian, prata…'))),
    h('label', { class: 'check' }, off, h('span', null, "Don't ask me again")),
    state.spot && state.locOff && h('button', { class: 'link small mood-real', type: 'button', onclick: () => { dlg.close(); locCard('help'); } }, '📍 Use my real location instead'));
  dlg.showModal();
}
function renderPlaceAgain() { if (state.current) openPlace(state.current.id); }

// ---------- forms on a place ----------
function formField(fields, id, label, control, opt) {
  // The control itself, or a text box inside it (like the post box under its formatting bar), gets the label.
  const box = ['INPUT', 'TEXTAREA'].includes(control.tagName) ? control : control.querySelector?.('textarea[data-field]');
  const isInput = Boolean(box);
  if (isInput) box.id = `f-${id}`;
  return (fields[id] = h('div', { class: 'field' },
    label && h(isInput ? 'label' : 'div', isInput ? { for: `f-${id}` } : { class: 'label' }, label, opt && h('span', { class: 'opt' }, ` ${opt}`)), control));
}
function showError(fields, err) {
  const f = fields[err.hint];
  if (!f) return toast(err.message);
  f.classList.add('bad');
  f.append(h('p', { class: 'err', role: 'alert' }, err.message));
  f.scrollIntoView({ block: 'center', behavior: 'smooth' });
  f.querySelector('input.in, textarea.in')?.focus({ preventScroll: true });
}
function clearErrors(form) {
  form.querySelectorAll('.err').forEach((x) => x.remove());
  form.querySelectorAll('.bad').forEach((x) => x.classList.remove('bad'));
}

// ---------- community photos of the outside ----------
// Up to 3 per place, one per person. 10 👍 confirm a new photo; 5 👎 delete it (15 once confirmed);
// 2 "inappropriate" hide it for an admin. The database keeps the counts and applies the rules.
const PHOTO_REASONS = [['wrong_place', 'Wrong place'], ['not_outside', 'Not the outside of the place'], ['unclear', 'Too blurry or dark'],
  ['inappropriate', 'Inappropriate'], ['other', 'Something else']];

/** A row of the photos at a place (where = { place_id } or { pray_key }), then an empty tile to add one. */
function photoStrip(where, addText = 'Add a photo of the outside') {
  // One row from the start (an empty square while loading), so a map popup does not grow and slip off screen.
  const box = h('div', { class: 'photos' }, h('span', { class: 'photo-tile skel', 'aria-hidden': 'true' }));
  const draw = (r) => {
    const tiles = r.photos.map((ph, i) => h('button', { class: 'photo-tile', type: 'button', 'aria-label': ph.status === 'confirmed' ? 'Photo, confirmed' : 'Photo, not confirmed yet', onclick: () => photoViewer(r, i, where, draw) },
      h('img', { src: ph.src, alt: '', loading: 'lazy', onerror: (e) => e.target.remove() }),
      h('span', { class: `photo-badge ${ph.status}` }, ph.status === 'confirmed' ? '✓' : `👍 ${ph.ups}/10`)));
    if (r.canAdd) tiles.push(photoAddTile(where, draw, addText));
    box.replaceChildren(...tiles);
    box.hidden = !tiles.length;
  };
  rpc('photos_for', where).then(draw).catch(() => box.remove());
  return box;
}
/** After a photo is added or voted on, the pin may show another photo. */
function coverChanged(where) { if (where.pray_key) loadPrayCovers(); else load(); }
/** The one the pin shows: the most 👍 minus 👎; on a tie a confirmed one, then the oldest (as the database picks it). */
const coverOf = (photos) => [...photos].sort((a, b) => (b.ups - b.downs) - (a.ups - a.downs) || (b.status === 'confirmed') - (a.status === 'confirmed') || a.id - b.id)[0];
/**
 * The place's photos, Instagram-like: outside photos (tap to check them with 👍 / 👎), then 4 and 5 star
 * Food Moment photos (tap to read the moment), and a tile to add one. 9 at first, "See all photos" for the rest.
 */
function placeGrid(p, openMoments) {
  const where = { place_id: p.id };
  const box = h('div', { class: 'place-grid' }, h('div', { class: 'ig-grid' }, ...Array.from({ length: 3 }, () => h('span', { class: 'ig-tile skel', 'aria-hidden': 'true' }))));
  let all = false;
  let moments = [];
  const draw = (r) => {
    const outside = r.photos.map((ph, i) => h('button', { class: 'ig-tile', type: 'button', 'aria-label': ph.status === 'confirmed' ? 'Outside photo, confirmed' : 'Outside photo, not confirmed yet', onclick: () => photoViewer(r, i, where, draw) },
      h('img', { src: coverThumb(ph.src, 320) || ph.src, alt: '', loading: 'lazy', onerror: (e) => e.target.closest('.ig-tile').remove() }),
      h('small', { class: `ig-badge ${ph.status}` }, ph.status === 'confirmed' ? '✓' : `👍 ${ph.ups}/10`)));
    const food = moments.map((x) => h('button', { class: 'ig-tile', type: 'button', 'aria-label': `Food Moment: ${x.dish}`, onclick: openMoments },
      h('img', { src: coverThumb(x.src, 320) || x.src, alt: '', loading: 'lazy', onerror: (e) => e.target.closest('.ig-tile').remove() }),
      h('small', { class: 'ig-dist' }, x.dish)));
    const tiles = [...outside, ...food];
    const add = r.canAdd && photoAddTile(where, (fresh) => { draw(fresh); }, 'Add a photo');
    const many = tiles.length > 9 && !all;
    box.replaceChildren(...[
      h('div', { class: 'ig-grid' }, ...(many ? tiles.slice(0, 8) : tiles), add || null),
      !tiles.length && h('p', { class: 'muted small grid-note' }, 'Be the first to add a photo of the outside.'),
      many && h('button', { class: 'btn soft wide', type: 'button', onclick: () => { all = true; draw(r); } }, `See all photos (${tiles.length})`)].filter(Boolean));
  };
  Promise.all([rpc('photos_for', where), rpc('moment_photos', { ids: [p.id] }).catch(() => [])]).then(([r, ms]) => {
    moments = ms.filter((x) => (x.stars ? x.stars >= 4 : true));
    draw(r);
  }).catch(() => box.remove());
  return box;
}
/** "Take a photo" (opens the camera on a phone) and "Upload a photo". onPhoto gets it made smaller: { data, width, height }. */
function photoButtons(onPhoto) {
  const btn = (text, icon, capture) => {
    const id = `photo-in-${Math.random().toString(36).slice(2)}`;
    return [h('input', { type: 'file', accept: 'image/*', ...(capture ? { capture: 'environment' } : {}), class: 'sr-only', id, onchange: async (e) => {
      const f = e.target.files?.[0];
      e.target.value = '';
      if (!f) return;
      let photo;
      try {
        const data = await shrinkPhoto(f);
        const img = new Image();
        img.src = data;
        await img.decode();
        photo = { data, width: img.naturalWidth, height: img.naturalHeight };
      } catch { return toast('That file is not a photo we can use. Try another one.'); }
      onPhoto(photo);
    } }), h('label', { for: id, class: 'btn soft' }, h('span', { 'aria-hidden': 'true' }, icon), text)];
  };
  return h('div', { class: 'photo-btns' }, btn('Take a photo', '📷', true), btn('Upload a photo', '🖼️', false));
}
/** The dashed "📷" tile: sign in first, then take a photo or upload one. */
function photoAddTile(where, draw, text) {
  const choose = () => {
    const dlg = $('photo');
    dlg.replaceChildren(
      h('button', { class: 'icon-btn x', type: 'button', 'aria-label': 'Close', icon: I.x, onclick: () => dlg.close() }),
      h('h2', null, 'Add a photo of the outside'),
      h('p', { class: 'muted' }, 'So people can spot the place when they walk up to it.'),
      photoButtons(async (image) => {
        dlg.close();
        try {
          draw(await rpc('add_photo', { ...where, image }));
          coverChanged(where);
          toast('Thanks! Others will check your photo.');
        } catch (err) { toast(err.message); }
      }));
    if (!dlg.open) dlg.showModal();
  };
  return h('button', { class: 'photo-tile add', type: 'button', onclick: () => needLogin(choose) }, h('span', { 'aria-hidden': 'true' }, '📷'), h('small', null, text));
}
/** One photo, big: its status, 👍 / 👎 with a reason, and the next one. */
function photoViewer(r, i, where, draw) {
  const dlg = $('photo');
  const show = (list, at) => {
    const ph = list.photos[at];
    if (!ph) return dlg.close();
    const n = list.photos.length;
    const vote = (up, reason) => needLogin(async () => {
      try {
        const fresh = await rpc('vote_photo', { photo_id: ph.id, up, reason, ...(where.place_id ? { at_place: where.place_id } : {}) });
        draw(fresh);
        coverChanged(where);
        const j = fresh.photos.findIndex((x) => x.id === ph.id);
        if (j < 0) { dlg.close(); toast('Thanks. That photo has been taken down.'); }
        else { toast(fresh.photos[j].status === 'confirmed' && ph.status !== 'confirmed' ? 'Thanks! The photo is now confirmed.' : 'Thanks for checking!'); show(fresh, j); }
      } catch (e) { toast(e.message); }
    });
    const reasons = h('div', { class: 'photo-reasons', hidden: true }, h('p', { class: 'muted' }, "What's wrong with it?"),
      PHOTO_REASONS.map(([k, label]) => h('button', { class: 'btn soft wide', type: 'button', onclick: () => vote(false, k) }, label)));
    const status = ph.status === 'confirmed'
      ? `✓ Confirmed by the community · ${ph.downs} of 15 👎 would remove it`
      : `Not confirmed yet: ${ph.ups} of 10 👍 · ${ph.downs} of 5 👎 would remove it`;
    const step = (d) => show(list, (at + d + n) % n);
    dlg.replaceChildren(...[
      h('button', { class: 'icon-btn x', type: 'button', 'aria-label': 'Close', icon: I.x, onclick: () => dlg.close() }),
      h('h2', null, 'Does this look right?'),
      h('img', { class: 'photo-big', src: ph.src, alt: 'Photo of the outside of the place', width: ph.w, height: ph.h }),
      n > 1 && h('div', { class: 'photo-nav' },
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Previous photo', icon: I.back, onclick: () => step(-1) }),
        h('span', null, `${at + 1} of ${n}`),
        h('button', { class: 'icon-btn flip', type: 'button', 'aria-label': 'Next photo', icon: I.back, onclick: () => step(1) })),
      h('p', { class: 'muted small' }, status),
      coverOf(list.photos)?.id === ph.id ? h('p', { class: 'cover-note' }, '📌 On the map pin') : null,
      h('p', { class: 'muted small' }, 'The photo with the most 👍 shows on the map pin.'),
      ph.mine
        ? h('p', { class: 'muted' }, 'Your photo. Others check it with 👍 and 👎.')
        : h('div', { class: 'row photo-vote' },
          h('button', { class: `btn soft grow${ph.myVote === 'up' ? ' on' : ''}`, type: 'button', 'aria-pressed': String(ph.myVote === 'up'), onclick: () => vote(true) }, '👍 Looks right'),
          h('button', { class: `btn soft grow${ph.myVote === 'down' ? ' on' : ''}`, type: 'button', 'aria-pressed': String(ph.myVote === 'down'), onclick: () => { reasons.hidden = !reasons.hidden; } }, "👎 Something's wrong")),
      reasons,
      account.profile?.role === 'admin' && h('button', { class: 'link danger', type: 'button', onclick: async () => {
        if (!confirm('Delete this photo for good?')) return;
        try { await rpc('admin_photo', { photo_id: ph.id, keep: false }); dlg.close(); draw(await rpc('photos_for', where)); toast('Photo deleted.'); } catch (e) { toast(e.message); }
      } }, 'Admin: delete this photo')].filter(Boolean));
  };
  show(r, i);
  if (!dlg.open) dlg.showModal();
}
/** A Food Moment's photo looks wrong: say why. 5 flags remove it; 2 "inappropriate" hide it for an admin. */
function flagPostPhoto(x) {
  const dlg = $('photo');
  dlg.replaceChildren(
    h('button', { class: 'icon-btn x', type: 'button', 'aria-label': 'Close', icon: I.x, onclick: () => dlg.close() }),
    h('h2', null, 'Flag this photo'),
    h('img', { class: 'photo-big', src: x.image.src, alt: x.title }),
    h('p', { class: 'muted' }, "What's wrong with it?"),
    h('div', { class: 'photo-reasons' }, [['wrong_place', 'Not from this place'], ['unclear', 'Too blurry or dark'], ['inappropriate', 'Inappropriate'], ['other', 'Something else']]
      .map(([k, label]) => h('button', { class: 'btn soft wide', type: 'button', onclick: async () => {
        try { await rpc('flag_post_image', { post_id: x.id, reason: k }); dlg.close(); toast('Thanks. We will take it down if others agree.'); } catch (e) { toast(e.message); }
      } }, label))));
  dlg.showModal();
}

/** Shrinks a photo to at most 1280px on its longest side and returns it as a JPEG data URL under about 500 KB. */
async function shrinkPhoto(f) {
  const url = URL.createObjectURL(f);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    for (const q of [0.8, 0.65, 0.5]) {
      const d = c.toDataURL('image/jpeg', q);
      if (d.length <= 680000) return d;
    }
    throw new Error('too big');
  } finally { URL.revokeObjectURL(url); }
}

function claimForm(p) {
  state.view = 'form';
  const fields = {};
  const note = h('textarea', { class: 'in', rows: 4, maxlength: 500, placeholder: 'For example: I run it with my family. You can call the shop and ask for me.' });
  const phone = h('input', { class: 'in', type: 'tel', autocomplete: 'tel', maxlength: 20 });
  // Optional photo as proof. It is shrunk here so it sends quickly, and only the admin team sees it.
  let proof = null;
  const file = h('input', { type: 'file', accept: 'image/*', class: 'sr-only', id: 'f-proof' });
  const preview = h('div', { class: 'proof' });
  const pickLabel = h('label', { for: 'f-proof', class: 'btn soft wide' }, 'Add a photo');
  const drawProof = () => preview.replaceChildren(...(proof ? [
    h('img', { src: proof, alt: 'Your photo' }),
    h('button', { class: 'link danger', type: 'button', onclick: () => { proof = null; file.value = ''; drawProof(); } }, 'Remove photo')] : []));
  file.addEventListener('change', async () => {
    const f = file.files[0];
    if (!f) return;
    try { proof = await shrinkPhoto(f); } catch { proof = null; toast('That file is not a photo we can use. Try another one.'); }
    pickLabel.textContent = proof ? 'Choose another photo' : 'Add a photo';
    drawProof();
  });
  const submit = h('button', { class: 'btn primary wide', type: 'submit' }, 'Send claim');
  const form = h('form', { class: 'form', novalidate: true },
    h('p', { class: 'muted' }, 'We check every claim, usually by calling the shop. Once confirmed, you can update this place yourself.'),
    formField(fields, 'note', 'How can we check you own it?', note),
    formField(fields, 'phone', 'Phone number', phone),
    formField(fields, 'proof', 'Photo to show you own it', h('div', null, file, pickLabel, preview,
      h('p', { class: 'muted small hint' }, 'For example your business licence, or you at the shop. Only our admin team sees it.')), '(optional)'),
    submit);
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); clearErrors(form); submit.disabled = true; submit.textContent = 'Sending…';
    try {
      await rpc('submit_owner_claim', { place_id: p.id, note: note.value, phone: phone.value, proof });
      await refreshAccount();
      toast('Thanks! We will be in touch.');
      openPlace(p.id);
    } catch (err) { submit.disabled = false; submit.textContent = 'Send claim'; showError(fields, err); }
  });
  show(head('I own this place', p.name, { back: () => openPlace(p.id) }), h('div', { class: 'scroll' }, form));
  snap('full');
}

// ---------- opening hours ----------
/** The opening hours line on a place's card: open or closed now; tap it for the whole week. */
function hoursRow(p) {
  if (!p.hours) return h('button', { class: 'hours-add', type: 'button', onclick: () => needLogin(() => hoursForm(p)) }, '🕒 Add opening hours');
  const now = openNow(p.hours);
  const box = h('details', { class: 'hours', ...(state.openPanels.has('hours') ? { open: true } : {}), ontoggle: () => { state.openPanels[box.open ? 'add' : 'delete']('hours'); } },
    h('summary', null, h('span', { class: now ? (now.open ? 'open' : 'shut') : '' }, now ? `${now.open ? '🟢' : '🔴'} ${now.text}` : '🕒 Opening hours')),
    hoursTable(p.hours),
    h('p', { class: 'muted small' }, `Added by ${p.hoursBy || 'someone'}${p.hoursAt ? `, ${new Date(p.hoursAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}. Holidays may differ.`),
    h('button', { class: 'mini', type: 'button', onclick: () => needLogin(() => hoursForm(p)) }, p.canSetHours ? 'Change the hours' : '⚑ These are wrong'));
  return box;
}
const hoursTable = (hours) => h('dl', null, hoursLines(hours).flatMap(([d, t]) => [h('dt', null, d), h('dd', null, t)]));

/**
 * What the opening hours boxes hold: { same, every, days: { mon: ... } }, each { mode: 'open' | 'all' | 'closed', slots: [[opens, closes]] }.
 * "same" is one time for every day; boxes left empty mean "not known".
 */
const blankDay = () => ({ mode: 'open', slots: [['', '']] });
function hoursModel(hours) {
  const of = (slots) => (!slots ? blankDay() : !slots.length ? { mode: 'closed', slots: [['', '']] } : slots[0][1] === '24:00' && slots[0][0] === '00:00' ? { mode: 'all', slots: [['', '']] }
    : { mode: 'open', slots: slots.map(([o, c]) => [o, c === '24:00' ? '00:00' : c]) });
  const days = Object.fromEntries(DAYS.map(([k]) => [k, of(hours?.[k])]));
  const same = !hours || hoursLines(hours).length === 1 && days.mon.mode !== 'closed';
  return { same, every: same ? of(hours?.mon) : blankDay(), days };
}
/** The hours in those boxes as the database takes them, or null when nothing is filled in. */
function hoursOf(m) {
  const one = (d) => (d.mode === 'closed' ? [] : d.mode === 'all' ? [['00:00', '24:00']] : d.slots.filter(([o, c]) => o || c));
  const out = {};
  for (const [k] of DAYS) {
    const d = m.same ? m.every : m.days[k];
    const slots = one(d);
    if (d.mode === 'closed' || slots.length) out[k] = slots;
  }
  return Object.keys(out).length ? out : null;
}
/** The boxes to fill in opening hours. They write straight into the model. */
function hoursEditor(m) {
  const el = h('div', { class: 'hours-edit' });
  const day = (label, d, closed) => {
    const time = (slot, i, what) => h('input', { class: 'in', type: 'time', value: slot[i], 'aria-label': `${label}: ${what}`, oninput: (e) => { slot[i] = e.target.value; } });
    const second = d.slots.length > 1;
    return h('div', { class: 'day' },
      h('div', { class: 'day-top' }, h('b', null, label),
        h('select', { 'aria-label': `${label}: open or closed`, onchange: (e) => { d.mode = e.target.value; draw(); } },
          [['open', 'Open'], ['all', 'Open 24 hours'], closed && ['closed', 'Closed']].filter(Boolean).map(([v, t]) => h('option', { value: v, ...(d.mode === v ? { selected: true } : {}) }, t)))),
      d.mode === 'open' && d.slots.map((s, i) => h('div', { class: 'times' }, time(s, 0, i ? 'opens again' : 'opens'), h('span', null, 'to'), time(s, 1, i ? 'closes for the day' : 'closes'))),
      d.mode === 'open' && h('button', { class: 'link small', type: 'button', onclick: () => { if (second) d.slots.pop(); else d.slots.push(['', '']); draw(); } }, second ? 'Remove the second time' : 'It closes for a break'));
  };
  const copy = (d) => ({ mode: d.mode, slots: d.slots.map((s) => [...s]) });
  const draw = () => el.replaceChildren(...(m.same ? [day('Every day', m.every, false)] : DAYS.map(([k, name]) => day(name, m.days[k], true))),
    h('button', { class: 'link small', type: 'button', onclick: () => {
      if (m.same) { for (const [k] of DAYS) m.days[k] = copy(m.every); } else m.every = m.days.mon.mode === 'closed' ? blankDay() : copy(m.days.mon);
      m.same = !m.same;
      draw();
    } }, m.same ? 'Different on some days' : 'Same time every day'),
    h('p', { class: 'muted small' }, m.same ? 'Closing after midnight is fine: type 02:00 for 2 am.' : "Leave a day empty if you don't know it. Closing after midnight is fine."));
  draw();
  return el;
}

/** Add or change the opening hours. When someone else gave them, it sends a flag for others to check instead. */
function hoursForm(p) {
  state.view = 'form';
  const fields = {};
  const flag = Boolean(p.hours) && !p.canSetHours;
  const m = hoursModel(p.hours);
  const submit = h('button', { class: 'btn primary wide', type: 'submit' }, flag ? 'Send flag' : 'Save');
  const save = async (hours) => {
    submit.disabled = true;
    try {
      await rpc('set_hours', { place_id: p.id, hours });
      toast(hours ? 'Saved. Thank you!' : 'Opening hours removed.');
      go(p.id);
    } catch (err) {
      submit.disabled = false;
      if (err.hint === 'taken') { toast(err.message); go(p.id); return; } // someone else was quicker
      showError(fields, err);
    }
  };
  const form = h('form', { class: 'form', novalidate: true },
    flag && h('div', { class: 'cmp now' }, h('small', null, 'Hours on the map now'), hoursTable(p.hours)),
    formField(fields, 'hours', flag ? 'What they should be' : 'When is it open?', hoursEditor(m)),
    flag && flagHint(), submit,
    !flag && p.hours && h('button', { class: 'link danger', type: 'button', onclick: () => { if (confirm('Remove the opening hours?')) save(null); } }, 'Remove the opening hours'));
  form.addEventListener('submit', flag ? sendFlag(form, submit, fields, p, 'hours', () => ({ hours: hoursOf(m) }))
    : (e) => { e.preventDefault(); clearErrors(form); const v = hoursOf(m); if (!v) return showError(fields, { hint: 'hours', message: 'Fill in the opening and closing time.' }); save(v); });
  show(head(flag ? 'The opening hours are wrong' : 'Opening hours', p.name, { back: flagBack(p) }), h('div', { class: 'scroll' }, form));
  snap('full');
}

// ---------- Shop logos ----------
// The first person to add a place's logo sets it, and it shows straight away. Only they (or the owner) change it;
// everyone else can flag it, and enough flags take it down.
/** A button that picks a photo and saves it as the place's logo. */
function logoUpload(p, label, done, cls = 'btn soft') {
  const id = `logo-in-${p.id}-${Math.random().toString(36).slice(2, 7)}`;
  const input = h('input', { type: 'file', accept: 'image/*', class: 'sr-only', id, onchange: async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    let image;
    try {
      const data = await shrinkPhoto(file);
      const img = new Image();
      img.src = data;
      await img.decode();
      image = { data, width: img.naturalWidth, height: img.naturalHeight };
    } catch { return toast('That file is not a photo we can use. Try another one.'); }
    try { const fresh = await rpc('set_logo', { place_id: p.id, image }); toast('Logo saved. Thank you!'); done(fresh); } catch (err) { toast(err.message); }
  } });
  if (!(account.user && account.profile)) return h('button', { class: cls, type: 'button', onclick: () => needLogin(renderPlaceAgain) }, label);
  return h('label', { class: cls, for: id }, input, label);
}
async function removeLogo(p, done) {
  if (!confirm('Remove this logo?')) return;
  try { const fresh = await rpc('set_logo', { place_id: p.id, image: null }); toast('Logo removed.'); done(fresh); } catch (err) { toast(err.message); }
}
const LOGO_FLAGS = [['wrong_shop', 'Not this shop\'s logo'], ['not_logo', 'Not a logo'], ['unclear', 'Blurry or hard to read'], ['inappropriate', 'Inappropriate']];
/** The logo, big, with who added it: Change and Remove for them or the owner, Flag for everyone else. */
function logoViewer(p) {
  const dlg = $('profile');
  const after = (fresh) => { dlg.close(); state.current = fresh; renderPlaceAgain(); load(); };
  const canEdit = p.logoMine || p.isOwner;
  const brand = !!p.logoBrand;
  const flagBox = h('div', { class: 'logo-flags' });
  const drawFlags = () => flagBox.replaceChildren(...(p.logoFlagged
    ? [h('p', { class: 'muted' }, '⚑ You flagged this logo. Thank you: if others agree, it comes down and someone can add the right one.')]
    : [h('p', { class: 'label' }, 'Something wrong with it?'), ...LOGO_FLAGS.map(([reason, label]) => h('button', { class: 'claim flag-opt', type: 'button',
      onclick: () => needLogin(async () => {
        try {
          const fresh = await rpc('flag_logo', { place_id: p.id, reason });
          toast(fresh.logo ? 'Thanks. We will take it down if others agree.' : 'Thanks. The logo has been taken down.');
          after(fresh);
        } catch (err) { toast(err.message); }
      }) }, h('span', { class: 'tick', 'aria-hidden': 'true' }, '⚑'), h('span', { class: 'mid' }, h('b', null, label))))]));
  drawFlags();
  dlg.replaceChildren(
    h('button', { class: 'icon-btn x', type: 'button', 'aria-label': 'Close', icon: I.x, onclick: () => dlg.close() }),
    h('h2', { id: 'profile-title' }, `${nameParts(p.name).main} logo`),
    h('img', { class: 'logo-big', src: coverThumb(p.logo, 600) || p.logo, alt: `Logo of ${p.name}` }),
    h('p', { class: 'muted' }, brand ? 'Chain logo, added by HalalPinIt.' : p.logoMine ? 'You added this logo.' : `Added by ${p.logoBy || 'someone'}.`),
    brand
      ? (p.isOwner
        ? h('div', { class: 'row logo-edit' }, logoUpload(p, '📷 Use my own logo', after))
        : h('p', { class: 'muted small' }, 'Wrong for this branch? Close this, then tap More → "Something else" to tell us.'))
      : canEdit
        ? h('div', { class: 'row logo-edit' }, logoUpload(p, '📷 Change logo', after), h('button', { class: 'btn soft', type: 'button', onclick: () => removeLogo(p, after) }, 'Remove'))
        : flagBox);
  dlg.showModal();
}

/** The note of a Muslim-friendly place: a wine-red warning where alcohol is sold, a soft one where it is not. */
const friendlyNoteEl = (p) => h('p', { class: sellsAlcohol(p) ? 'waswas' : 'soft-note' }, friendlyNote(p));
/** Certified and Muslim-owned can go together. Muslim-friendly stands alone, so it switches the others off, and they switch it off. */
function pickHalal(d, k) {
  d[k] = !d[k];
  if (k === 'muslimFriendly' || d[k]) d.friendlyFood = d.sellsAlcohol = false; // its two ticks start empty
  if (!d[k]) return;
  if (k === 'muslimFriendly') d.certified = d.muslimOwned = false; else d.muslimFriendly = false;
}

/** The two ticks under Muslim-friendly: the food (needed), and alcohol (only if true). */
function friendlyTicks(d, changed) {
  const note = h('div');
  const tick = (k, label, small) => h('label', { class: 'check' },
    h('input', { type: 'checkbox', checked: Boolean(d[k]), onchange: (e) => { d[k] = e.target.checked; changed(); } }), h('span', null, label, h('small', null, small)));
  const ticks = h('div', { class: 'friendly-ticks' },
    tick('friendlyFood', 'The food is Muslim-friendly', 'The meat is halal'),
    tick('sellsAlcohol', 'The shop also sells alcohol 🍷', 'Tick only if it does'));
  const sync = () => {
    ticks.querySelectorAll('input').forEach((box, i) => { box.checked = Boolean(i ? d.sellsAlcohol : d.friendlyFood); });
    note.hidden = !d.friendlyFood && !d.sellsAlcohol;
    note.replaceChildren(friendlyNoteEl(d));
  };
  return { el: h('div', { class: 'friendly-box' }, ticks, note), sync };
}
const FRIENDLY_HINT = 'Not certified or Muslim-owned, but Muslims can eat here';
const NEEDS_FOOD_TICK = { hint: 'friendlyFood', message: 'Tick that the food is Muslim-friendly. If it is not, please do not add it here.' };

function ownerForm(p) {
  state.view = 'form';
  const fields = {};
  const d = { certified: p.certified, certBody: p.certBody || '', muslimOwned: p.muslimOwned, muslimFriendly: p.muslimFriendly,
    friendlyFood: p.muslimFriendly, sellsAlcohol: sellsAlcohol(p) };
  const syncers = [];
  const sync = () => syncers.forEach((f) => f());
  const toggle = (k, cls, label, small) => {
    const b = h('button', { type: 'button', class: `card ${cls}`, onclick: () => { pickHalal(d, k); sync(); } }, h('b', null, label), h('small', null, small));
    syncers.push(() => b.setAttribute('aria-pressed', String(d[k])));
    return b;
  };
  const cert = formField(fields, 'certBody', 'Certified by', h('div', { class: 'picks' }, CERT_BODIES.map((c) => {
    const b = h('button', { type: 'button', class: 'pick', onclick: () => { d.certBody = c; sync(); } }, c);
    syncers.push(() => b.setAttribute('aria-pressed', String(d.certBody === c)));
    return b;
  })));
  syncers.push(() => { cert.hidden = !d.certified; });
  const ticks = friendlyTicks(d, () => sync());
  const friendly = formField(fields, 'friendlyFood', '', ticks.el);
  syncers.push(() => { friendly.hidden = !d.muslimFriendly; ticks.sync(); });
  const submit = h('button', { class: 'btn primary wide', type: 'submit' }, 'Save');
  // The shop's own logo: shown on the place card, in the Directory and in lists, in place of the name-logo.
  const logoBox = h('div', { class: 'logo-row' });
  const drawLogo = (q) => {
    logoBox.replaceChildren(logoEl(q, 'form-logo', { small: true }),
      h('div', { class: 'logo-acts' },
        h('b', null, 'Shop logo'),
        h('small', null, q.logo ? 'Shown on your card and in the Directory.' : 'Until you add one, a logo is made from your shop\'s name.'),
        h('div', { class: 'row' },
          logoUpload(q, q.logo ? '📷 Change logo' : '📷 Upload logo', (fresh) => { drawLogo(fresh); load(); }),
          q.logo && h('button', { class: 'btn soft', type: 'button', onclick: () => removeLogo(q, (fresh) => { drawLogo(fresh); load(); }) }, 'Remove'))));
  };
  drawLogo(p);
  const form = h('form', { class: 'form', novalidate: true },
    logoBox,
    h('p', { class: 'muted' }, 'What you set here shows straight away as "owner confirmed". If you turn them all off, the place leaves the map.'),
    h('div', { class: 'cards' }, toggle('certified', 'c', 'Halal certified', 'Has a valid certificate'), toggle('muslimOwned', 'm', 'Muslim-owned', 'Run by a Muslim'),
      toggle('muslimFriendly', 'f', 'Muslim-friendly', FRIENDLY_HINT)),
    friendly, cert, submit);
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); clearErrors(form);
    if (d.muslimFriendly && !d.friendlyFood) return showError(fields, NEEDS_FOOD_TICK);
    if (!d.certified && !d.muslimOwned && !d.muslimFriendly && !confirm('This takes the place off the map. Continue?')) return;
    submit.disabled = true;
    try {
      const fresh = await rpc('owner_set_status', { place_id: p.id, certified: d.certified, cert_body: d.certBody, muslim_owned: d.muslimOwned, muslim_friendly: d.muslimFriendly, sells_alcohol: d.sellsAlcohol });
      toast('Updated.');
      if (fresh.status === 'removed') closeSheet(); else openPlace(p.id);
      load();
    } catch (err) { submit.disabled = false; showError(fields, err); }
  });
  sync();
  show(head('Update as the owner', p.name, { back: () => openPlace(p.id) }), h('div', { class: 'scroll' }, form));
  snap('full');
}

/** A small square of a post's photo, for lists of posts. */
// ---------- Food Moments ----------
// One dish or one meal in 10 to 50 words, with an optional photo. One per person per place, editable any time.
const MOMENT_EXAMPLE = {
  dish: 'Chicken Katsu Curry',
  body: 'The chicken was crispy on the outside and tender inside. The curry was rich and flavourful, with a generous portion of rice. A satisfying meal for anyone craving Japanese comfort food!'
};
const MOMENT_STATUS = { live: 'Up', waiting: '⏳ Waiting for a quick check', reported: 'Being checked', rejected: 'Not approved: edit it to try again', hidden: 'Hidden' };
const wordCount = (t) => (t.trim() ? t.trim().split(/\s+/).length : 0);
const myMoment = (placeId) => (account.profile?.posts || []).find((x) => x.kind === 'moment' && x.placeId === placeId);
const postThumb = (x) => x.image && h('img', { class: 'thumb', src: x.image.src, alt: '', width: 64, height: 64, loading: 'lazy' });

/** A Food Moment card (photo, dish, words, who), or a link card for an older blog post. */
function momentCard(x, { place = false } = {}) {
  if (x.kind !== 'moment') {
    return h('a', { class: x.image ? 'post has-img' : 'post', href: `/blog/${encodeURIComponent(x.slug)}` }, postThumb(x),
      h('b', null, x.title), h('small', null, place ? `${x.placeName} · by ${x.penName}` : `by ${x.penName}`), h('span', null, x.excerpt));
  }
  const mine = account.profile?.posts?.some((m) => m.id === x.id);
  return h('article', { class: x.image ? 'moment has-img' : 'moment' },
    x.image && h('img', { class: 'moment-img', src: x.image.src, alt: x.title, width: x.image.w, height: x.image.h, loading: 'lazy', onerror: (e) => e.target.remove() }),
    h('div', { class: 'moment-text' },
      h('b', null, x.title),
      place && h('a', { class: 'moment-place', href: `/food/${encodeURIComponent(x.placeSlug)}`, onclick: (e) => { e.preventDefault(); go(x.placeId); } }, `📍 ${x.placeName}`),
      h('p', null, x.body),
      h('small', { class: 'by-who' }, avatarEl({ ...x.avatar, name: x.penName }), `by ${x.penName}`,
        !mine && [' · ', h('button', { class: 'link report-link', type: 'button', onclick: () => needLogin(() => reportView(x.id)) }, 'Report')],
        !mine && x.image && [' · ', h('button', { class: 'link report-link', type: 'button', onclick: () => needLogin(() => flagPostPhoto(x)) }, 'Flag photo')])));
}

/** "Share a Food Moment" at a place: sign in, then the form (which edits the one already there, if any). */
function shareMoment(p) {
  needLogin(() => momentForm(p));
}

function momentForm(p) {
  state.view = 'form';
  const mine = myMoment(p.id);
  const fields = {};
  const dish = h('input', { class: 'in', maxlength: 60, value: mine?.title || '', placeholder: `e.g. ${MOMENT_EXAMPLE.dish}`, autocomplete: 'off' });
  const body = h('textarea', { class: 'in', rows: 5, maxlength: 600, placeholder: 'How did it taste? Was the portion good? How did it look? Worth the money?' });
  body.value = mine?.body || '';
  const tally = h('p', { class: 'words', 'aria-live': 'polite' });
  const tallyUp = () => {
    const n = wordCount(body.value);
    tally.textContent = `${count(n, 'word')} · 10 to 50`;
    tally.className = `words ${n < 10 || n > 50 ? 'off' : n >= 20 && n <= 40 ? 'good' : ''}`;
  };
  body.addEventListener('input', tallyUp);
  tallyUp();
  const tips = h('div', { class: 'moment-tips', 'aria-label': 'Ideas for what to write' },
    ...['😋 Taste', '🍛 Portion', '📸 Looks', '💰 Value', '⭐ Overall'].map((t) => h('span', null, t)));
  const example = h('details', { class: 'moment-example' }, h('summary', null, 'See an example'),
    h('b', null, MOMENT_EXAMPLE.dish), h('p', null, `"${MOMENT_EXAMPLE.body}"`), h('small', null, count(wordCount(MOMENT_EXAMPLE.body), 'word')));

  // One optional photo, shrunk here so it sends quickly. When editing, the current one stays unless removed or replaced.
  let photo = null;
  let removeOld = false;
  const file = h('input', { type: 'file', accept: 'image/*', class: 'sr-only', id: 'f-photo' });
  const photoBox = h('div', { class: 'proof' });
  const pickLabel = h('label', { for: 'f-photo', class: 'btn soft wide' });
  const drawPhoto = () => {
    const old = !photo && mine?.image && !removeOld;
    photoBox.replaceChildren(...(photo || old ? [
      h('img', { src: photo ? photo.data : mine.image.src, alt: 'Your photo', onerror: (e) => e.target.remove() }),
      h('button', { class: 'link danger', type: 'button', onclick: () => { if (photo) { photo = null; file.value = ''; } else removeOld = true; drawPhoto(); } }, 'Remove photo')] : []));
    pickLabel.textContent = photo || old ? 'Choose another photo' : 'Add a photo';
  };
  file.addEventListener('change', async () => {
    const f = file.files[0];
    if (!f) return;
    try {
      const data = await shrinkPhoto(f);
      const img = new Image();
      img.src = data;
      await img.decode();
      photo = { data, width: img.naturalWidth, height: img.naturalHeight };
    } catch { photo = null; toast('That file is not a photo we can use. Try another one.'); }
    drawPhoto();
  });
  drawPhoto();

  const del = async () => {
    if (!confirm(`Delete your Food Moment at ${p.name}? You can share a new one after.`)) return;
    try {
      await rpc('delete_post', { post_id: mine.id });
      await refreshAccount().catch(() => {});
      toast('Deleted.');
      go(p.id);
    } catch (e) { toast(e.message); }
  };
  const trusted = account.profile?.blogger?.trusted;
  const submit = h('button', { class: 'btn primary wide', type: 'submit', icon: I.pen }, mine ? 'Save changes' : 'Share');
  const form = h('form', { class: 'form', novalidate: true },
    h('p', { class: 'muted' }, 'One dish or one meal, in a few words. You can share one Food Moment per place and change it any time.'),
    mine && mine.review !== 'live' && h('p', { class: `status ${mine.review === 'rejected' ? 'rejected' : 'pending'}` }, MOMENT_STATUS[mine.review]),
    formField(fields, 'dish', 'Dish or meal', dish),
    formField(fields, 'image', 'Photo', h('div', null, file, pickLabel, photoBox), '(optional)'),
    formField(fields, 'body', 'Your Food Moment', body),
    tally, tips, example,
    !trusted && h('p', { class: 'muted small' }, 'To keep HalalPinIt friendly, a new member\'s first 3 Food Moments are checked before they appear. Please write about the food, in your own words.'),
    submit,
    mine && h('button', { class: 'link danger', type: 'button', style: { 'margin-top': '10px' }, onclick: del }, 'Delete my Food Moment'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); clearErrors(form); submit.disabled = true;
    try {
      const m = await rpc('save_moment', { place_id: p.id, dish: dish.value, body: body.value, image: photo, remove_image: removeOld && !photo });
      celebrate();
      await refreshAccount().catch(() => {});
      if (m.review === 'waiting') return momentWaiting(p);
      toast(mine ? 'Saved.' : 'Shared. Thank you!');
      go(p.id);
    } catch (err) { submit.disabled = false; showError(fields, err); }
  });
  show(head(mine ? 'Your Food Moment' : 'Share a Food Moment', p.name, { back: () => go(p.id) }), h('div', { class: 'scroll' }, form));
  snap('full');
}

function momentWaiting(p) {
  state.view = 'form';
  show(head('Thank you!', p.name, { back: () => go(p.id) }), h('div', { class: 'scroll' },
    h('div', { class: 'empty empty-card' }, h('div', { class: 'big', 'aria-hidden': 'true' }, '⏳'),
      h('b', null, 'Your Food Moment is waiting for a quick check'),
      h('p', null, 'A new member\'s first 3 Food Moments are read by us before they appear, usually within a day. After that, yours go up straight away.'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => go(p.id) }, 'Back to the place'))));
  snap('full');
}

// ---------- report a post ----------
// Links from other pages land here before the sign-in has loaded, so wait for it before asking anyone to sign in.
let accountReady = Promise.resolve();
// Post pages link to /#/report/<id>. Three reports from different people hide a post until an admin looks.
const REPORT_WHY = ['Spam or advertising', 'Rude or hurtful', 'Not about food', 'Wrong place', 'Something else'];
function reportRoute() {
  const id = Number((location.hash.match(/^#\/report\/(\d+)$/) || [])[1]);
  if (!id) return false;
  leaveHash();
  accountReady.then(() => needLogin(() => reportView(id)));
  return true;
}
function reportView(postId) {
  state.view = 'form';
  state.current = null;
  const fields = {};
  let why = '';
  const opts = REPORT_WHY.map((r) => h('label', { class: 'report-opt' },
    h('input', { type: 'radio', name: 'why', value: r, onchange: () => { why = r; } }), h('span', null, r)));
  const note = h('textarea', { class: 'in', rows: 3, maxlength: 200, placeholder: 'Anything else we should know? (optional)' });
  const submit = h('button', { class: 'btn primary wide', type: 'submit' }, 'Send report');
  const form = h('form', { class: 'form', novalidate: true },
    h('p', { class: 'muted' }, 'Thanks for helping keep HalalPinIt friendly. When a few people report a post, it is hidden until we check it.'),
    formField(fields, 'reason', 'What is wrong with it?', h('div', { role: 'radiogroup' }, ...opts)),
    formField(fields, 'note', 'Details', note, '(optional)'),
    submit);
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); clearErrors(form); submit.disabled = true;
    try {
      await rpc('report_post', { post_id: postId, reason: why && note.value.trim() ? `${why}: ${note.value.trim()}` : why });
      toast('Thanks for telling us. We will take a look.');
      closeSheet();
    } catch (err) {
      submit.disabled = false;
      if (err.hint === 'reason') showError(fields, { ...err, message: 'Pick what is wrong with it.' });
      else { toast(err.message); if (err.hint === 'gone') closeSheet(); }
    }
  });
  show(head('Report a post', null, { action: close() }), h('div', { class: 'scroll' }, form));
  snap('full');
}

// ---------- flags ----------
const FLAG_TITLE = { location: 'Address or location', name: 'Name', other: 'Something else', branch: 'Branch or chain', hours: 'Opening hours' };
const chainWord = (x) => (x.chain ? `Branch of ${x.chainName}` : 'Not a branch');
const whereText = (x) => [x.address, levelName(x.level), x.unit && `Unit ${x.unit}`].filter(Boolean).join(' · ');
let flagLayer = null;
function clearFlagSpot() { if (flagLayer) { flagLayer.remove(); flagLayer = null; } }
/** Shows where the pin is now and where the flag says it should be. */
function showFlagSpot(f) {
  clearFlagSpot();
  const a = [f.before.lat, f.before.lng], b = [f.after.lat, f.after.lng];
  const tag = (text, cls) => L.divIcon({ className: '', html: `<div class="flag-spot ${cls}">${text}</div>`, iconSize: [96, 28], iconAnchor: [48, 34] });
  flagLayer = L.layerGroup([
    L.polyline([a, b], { color: '#e0663a', weight: 3, dashArray: '6 6' }),
    L.marker(a, { icon: tag('Old', 'now'), interactive: false }), L.marker(b, { icon: tag('New', 'new'), interactive: false })
  ]).addTo(map);
  map.fitBounds(L.latLngBounds([a, b]), { maxZoom: 18, paddingTopLeft: [60, 120], paddingBottomRight: [60, wide() ? 60 : innerHeight * 0.5] });
}

function flagCard(p, f) {
  const cmp = (label, cls, ...kids) => h('div', { class: `cmp ${cls}` }, h('small', null, label), h('p', null, ...kids));
  let rows;
  if (f.kind === 'location') {
    const gap = L.latLng(f.before.lat, f.before.lng).distanceTo([f.after.lat, f.after.lng]);
    rows = [cmp('Old', 'now', whereText(f.before)),
      cmp('New', 'new', whereText(f.after), gap >= 5 && h('small', null, `Pin moves ${far(gap)}`)),
      gap >= 5 && h('button', { class: 'mini', type: 'button', icon: I.pin, onclick: () => showFlagSpot(f) }, 'Show on map')];
  } else if (f.kind === 'name') {
    rows = [cmp('Old name', 'now', f.before.name), cmp('New name', 'new', f.after.name)];
  } else if (f.kind === 'branch') {
    rows = [cmp('Now', 'now', chainWord(f.before)), cmp('Should be', 'new', chainWord(f.after))];
  } else if (f.kind === 'hours') {
    const cell = (label, cls, hours) => h('div', { class: `cmp ${cls}` }, h('small', null, label), hours ? hoursTable(hours) : h('p', null, 'None'));
    rows = [cell('On the map now', 'now', f.before.hours), cell('Should be', 'new', f.after.hours)];
  } else {
    rows = [cmp('What they say', 'new', f.after.note)];
  }
  const answer = (agree) => needLogin(async () => {
    try {
      const list = await rpc('vote_flag', { flag_id: f.id, agree: f.myVote === (agree ? 1 : -1) ? null : agree });
      if (!list.some((x) => x.id === f.id)) {
        if (!agree) toast('Thanks! The flag was dropped.');
        else if (f.kind === 'other') toast('Confirmed. An admin will look into it.');
        else { celebrate(); toast('Confirmed by the community. The place is updated!'); }
      }
      await openPlace(p.id);
      load();
    } catch (e) { toast(e.message); if (e.hint === 'gone') { closeSheet(); load(); } }
  });
  const takeBack = async () => {
    try { await rpc('withdraw_flag', { flag_id: f.id }); toast('Flag taken back.'); openPlace(p.id); load(); } catch (e) { toast(e.message); }
  };
  return h('div', { class: 'flag-card' },
    h('h3', null, h('span', { 'aria-hidden': 'true' }, '⚑ '), FLAG_TITLE[f.kind]),
    ...rows,
    h('p', { class: 'muted small' }, `Flagged by ${f.by || 'someone'} · ${new Date(f.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`),
    f.mine
      ? h('div', { class: 'row' }, h('p', { class: 'muted small grow' }, 'You flagged this. Others will check it.'),
        h('button', { class: 'mini', type: 'button', onclick: takeBack }, 'Take back'))
      : h('div', { class: 'row votes' },
        h('button', { class: 'btn soft grow yes', type: 'button', 'aria-pressed': String(f.myVote === 1), onclick: () => answer(true) },
          "Yes, that's right"),
        h('button', { class: 'btn soft grow no', type: 'button', 'aria-pressed': String(f.myVote === -1), onclick: () => answer(false) },
          "No, it's wrong")));
}

/** Sends a flag from one of the flag forms. */
function sendFlag(form, submit, fields, p, kind, after) {
  return async (e) => {
    e.preventDefault(); clearErrors(form); submit.disabled = true;
    try {
      const list = await rpc('create_flag', { place_id: p.id, kind, after: after() });
      state.flagDraft = null;
      if (kind === 'other') toast('Sent to the admin team. Thanks!');
      else if (list.some((x) => x.mine && x.kind === kind)) toast('Flag sent. Others will check it.');
      else if (list.some((x) => x.kind === kind && x.myVote === 1)) toast('Thanks! Someone said the same, so we added yours to it.');
      else { celebrate(); toast('Thanks! The place is updated.'); }
      go(p.id);
      load();
    } catch (err) {
      submit.disabled = false;
      if (err.hint === 'gone') { toast(err.message); state.flagDraft = null; closeSheet(); load(); return; }
      showError(fields, err);
    }
  };
}
const flagHint = () => h('p', { class: 'muted small' }, 'Others will compare it with what the map shows now. Once enough people agree, the place is updated.');
const flagBack = (p) => () => { state.flagDraft = null; go(p.id); };

function flagName(p) {
  state.view = 'form';
  const fields = {};
  const name = h('input', { class: 'in', type: 'text', value: p.name, maxlength: 80, autocomplete: 'off' });
  const submit = h('button', { class: 'btn primary wide', type: 'submit' }, 'Send flag');
  const form = h('form', { class: 'form', novalidate: true },
    h('div', { class: 'cmp now' }, h('small', null, 'Old name'), h('p', null, p.name)),
    formField(fields, 'name', 'New name', name), flagHint(), submit);
  form.addEventListener('submit', sendFlag(form, submit, fields, p, 'name', () => ({ name: name.value })));
  show(head('The name is wrong', p.name, { back: flagBack(p) }), h('div', { class: 'scroll' }, form));
  snap('full');
  name.focus();
}

/**
 * A box to look up a chain on the map near a spot. onPick gets { key, name, branches }, or null for "Not a branch",
 * or (with allowNew) { name } for a chain that is not on the map yet.
 */
function chainSearch({ at, start = '', allowNew = false, onPick }) {
  const out = h('div', { class: 'matches', 'aria-live': 'polite' });
  const alone = () => h('button', { class: 'result', type: 'button', onclick: () => onPick(null) }, h('span', { 'aria-hidden': 'true' }, '🏠'),
    h('span', null, h('b', null, 'Not a branch'), h('small', null, 'It is a shop of its own')));
  let seq = 0;
  const look = async (q) => {
    const mine = ++seq;
    let list = [];
    if (q.trim().length > 1) { try { list = await rpc('find_chains', { q, lat: at().lat, lng: at().lng, address: at().address || '' }); } catch { /* they can still pick "Not a branch" */ } }
    if (mine !== seq) return;
    out.replaceChildren(...list.map((c) => h('button', { class: 'result', type: 'button', onclick: () => onPick(c) }, h('span', { 'aria-hidden': 'true' }, '🏬'),
      h('span', null, h('b', null, c.name), h('small', null, `${count(c.branches, 'branch', 'branches')} in ${COUNTRY_NAME[c.country]}`)))),
    ...(allowNew && q.trim().length > 1 && !list.some((c) => c.exact) ? [h('button', { class: 'result', type: 'button', onclick: () => onPick({ name: q.trim() }) }, h('span', { 'aria-hidden': 'true' }, '＋'),
      h('span', null, h('b', null, `New chain: ${q.trim()}`), h('small', null, 'Not on the map yet')))] : []), alone());
  };
  const type = debounce(() => look(input.value), 350);
  const input = h('input', { class: 'in', type: 'search', value: start, maxlength: 80, autocomplete: 'off', placeholder: 'Type the chain, e.g. KFC', 'aria-label': 'Find the chain', oninput: type });
  look(start);
  return h('div', { class: 'chain-find' }, input, out);
}

function flagBranch(p) {
  state.view = 'form';
  const fields = {};
  let picked; // undefined until they choose
  const now = p.chain ? `Branch of ${p.chain.name}` : 'Not a branch of any chain on the map';
  const chosen = h('div', { class: 'cmp new', hidden: true });
  const submit = h('button', { class: 'btn primary wide', type: 'submit', disabled: true }, 'Send flag');
  const find = chainSearch({ at: () => p, allowNew: true, onPick: (c) => {
    picked = c;
    chosen.replaceChildren(h('small', null, 'Should be'), h('p', null, c ? `Branch of ${c.name}` : 'Not a branch'));
    chosen.hidden = false;
    submit.disabled = false;
    chosen.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  } });
  const form = h('form', { class: 'form', novalidate: true },
    h('div', { class: 'cmp now' }, h('small', null, 'Now'), h('p', null, now)),
    formField(fields, 'chain', 'Which chain is it really?', find), chosen,
    h('p', { class: 'muted small' }, 'Once 5 people send or agree with the same answer, it changes. Its photos, Food Moments and thumbs stay with it.'), submit);
  form.addEventListener('submit', sendFlag(form, submit, fields, p, 'branch', () => (picked === null ? { chain: null } : picked.key ? { chain: picked.key } : { name: picked.name })));
  show(head('Wrong branch or chain', p.name, { back: flagBack(p) }), h('div', { class: 'scroll' }, form));
  snap('full');
}

function flagOther(p) {
  state.view = 'form';
  const fields = {};
  const note = h('textarea', { class: 'in', rows: 5, maxlength: 500,
    placeholder: 'For example: the halal certificate on the wall ran out in March.' });
  const submit = h('button', { class: 'btn primary wide', type: 'submit' }, 'Send flag');
  const form = h('form', { class: 'form', novalidate: true },
    formField(fields, 'note', 'What is wrong?', note),
    h('p', { class: 'muted small' }, 'This goes straight to our admin team, who will check it.'),
    submit);
  form.addEventListener('submit', sendFlag(form, submit, fields, p, 'other', () => ({ note: note.value })));
  show(head('Something else', p.name, { back: flagBack(p) }), h('div', { class: 'scroll' }, form));
  snap('full');
}

function flagLocation(p) {
  if (state.flagDraft?.p.id !== p.id) {
    state.flagDraft = { p, d: { lat: p.lat, lng: p.lng, address: p.address, pinAddress: p.address, level: p.level ?? 1, unit: p.unit } };
  }
  renderFlagLocation();
}
function renderFlagLocation() {
  const { p, d } = state.flagDraft;
  state.view = 'form';
  const fields = {};
  const out = h('output', { 'aria-live': 'polite' });
  const showLevel = () => { out.textContent = levelName(d.level).replace('Basement ', 'B'); };
  const step = (n) => { d.level = Math.max(-9, Math.min(120, d.level + n)); showLevel(); };
  const stepper = h('div', { class: 'step' },
    h('button', { type: 'button', 'aria-label': 'Level down', icon: I.minus, onclick: () => step(-1) }), out,
    h('button', { type: 'button', 'aria-label': 'Level up', icon: I.plus, onclick: () => step(1) }));
  showLevel();
  const gap = L.latLng(p.lat, p.lng).distanceTo([d.lat, d.lng]);
  const pinRow = h('div', { class: 'pinrow' },
    h('span', { class: 'pinicon', icon: I.pin }),
    h('span', { class: 'mid' }, h('small', null, gap >= 5 ? `Pin moved ${far(gap)}` : 'Pin is where the map has it'), h('b', null, d.pinAddress || `${d.lat.toFixed(5)}, ${d.lng.toFixed(5)}`)),
    h('button', { class: 'mini', type: 'button', onclick: aim }, 'Move pin'));
  const addr = h('input', { class: 'in', type: 'text', value: d.address, maxlength: 200, autocomplete: 'off', oninput: (e) => { d.address = e.target.value; } });
  const unit = h('input', { class: 'in', type: 'text', value: d.unit, maxlength: 16, placeholder: '#02-14', autocomplete: 'off', oninput: (e) => { d.unit = e.target.value; } });
  const submit = h('button', { class: 'btn primary wide', type: 'submit' }, 'Send flag');
  const form = h('form', { class: 'form', novalidate: true },
    h('div', { class: 'cmp now' }, h('small', null, 'Old address'), h('p', null, whereText(p))),
    formField(fields, 'location', 'Where it really is', pinRow),
    formField(fields, 'address', 'Address', addr),
    p.level == null // someone's home: its floor and unit are never shown, so nobody is asked for them
      ? h('p', { class: 'kind-hint small' }, 'To protect their home, we only show the block and street. Leave the unit number out.')
      : h('div', { class: 'two' }, formField(fields, 'level', 'Level', stepper), formField(fields, 'unit', 'Unit', unit, '(optional)')),
    flagHint(), submit);
  form.addEventListener('submit', sendFlag(form, submit, fields, p, 'location',
    () => ({ lat: d.lat, lng: d.lng, address: d.address, level: d.level, unit: d.unit })));
  show(head('Address or location is wrong', p.name, { back: flagBack(p) }), h('div', { class: 'scroll' }, form));
  snap('full');
}

// ---------- pinning ----------
function startPin() {
  needLogin(() => {
    state.flagDraft = null;
    state.draft = { name: '', level: 1, unit: '', address: '', certified: false, muslimOwned: false, muslimFriendly: false, friendlyFood: false, sellsAlcohol: false, certBody: '', note: '', dineIn: false, confident: false,
      hoursBox: hoursModel(null), photo: null };
    aim();
  });
}
function aim() {
  leaveHash();
  state.view = 'aim';
  state.aiming = true;
  mark();
  document.body.classList.add('aiming');
  landmarks(true);
  updateCount();
  $('q').placeholder = 'Find the address or postal code';
  if (!wide()) snap('closed');
  else show(head('Where is it?', 'Move the map, or search the address'));
  const d = state.flagDraft?.d || state.draft;
  // Coming back from the form: show where the pin really is, not whatever was typed in the Address box.
  if (d.lat) { state.lockAddress = true; state.aimAddress = d.pinAddress || d.address; map.setView([d.lat, d.lng], Math.max(map.getZoom(), 17)); }
  else { state.lockAddress = false; state.aimAddress = ''; if (state.here && map.getZoom() < 16) map.setView(state.here, 18); }
  aimMoved();
  clearPlacerFind();
}
function stopAim() {
  clearPlacerFind();
  state.aiming = false;
  document.body.classList.remove('aiming');
  landmarks(false);
  $('q').placeholder = 'Search food or address';
  updateCount();
}
function aimMoved() {
  const closeEnough = map.getZoom() >= 16;
  $('placer-ok').textContent = closeEnough ? 'Pin here' : 'Zoom in';
  if (!closeEnough) { $('placer-address').textContent = 'Get closer so the pin is exact.'; return; }
  if (state.lockAddress) { $('placer-address').textContent = state.aimAddress; return; }
  state.aimAddress = '';
  $('placer-address').textContent = 'Looking up the address…';
  lookUp();
}
// Nominatim asks for no more than one lookup a second, so wait until the map settles.
const lookUp = debounce(async () => {
  if (!state.aiming || state.lockAddress || map.getZoom() < 16) return;
  const c = map.getCenter();
  let text = '';
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&accept-language=en&lat=${c.lat.toFixed(6)}&lon=${c.lng.toFixed(6)}`);
    const j = await r.json();
    const a = j.address || {};
    const parts = [a.mall || a.building || '', [a.house_number, a.road].filter(Boolean).join(' '), a.city || a.town || a.village || '', a.postcode || ''].filter(Boolean);
    text = [...new Set(parts)].join(', ') || j.display_name || '';
  } catch { /* they can type it */ }
  if (!state.aiming || state.lockAddress || !map.getCenter().equals(c)) return;
  state.aimAddress = text;
  $('placer-address').textContent = text || 'You can type the address next.';
}, 1000);

/** Jumps the aiming map to a found address. */
function aimAt(a) {
  state.lockAddress = !/^[0-9]+$/.test(a.name); // a bare postal code is looked up properly instead
  state.aimAddress = a.address;
  map.setView([a.lat, a.lng], 18);
  aimMoved();
}

// The address box in the "Move the map to the spot" card.
let placerSeq = 0;
function clearPlacerFind() {
  placerSeq++;
  $('placer-q').value = '';
  $('placer-matches').replaceChildren();
  $('placer-matches').hidden = true;
}
function placerNote(text) {
  $('placer-matches').replaceChildren(h('p', { class: 'muted small' }, text));
  $('placer-matches').hidden = false;
}
/** Looks up what was typed. With pickFirst (Enter or Find), jumps straight to the best match. */
async function placerSearch(pickFirst) {
  const q = $('placer-q').value.trim();
  const mine = ++placerSeq;
  if (q.length < 2) {
    if (pickFirst) { $('placer-q').focus(); placerNote('Type the address or postal code first.'); }
    else { $('placer-matches').hidden = true; }
    return;
  }
  if (pickFirst) placerNote('Looking it up…');
  const here = map.getCenter();
  let list;
  try { list = (await findAddresses(q, here)).slice(0, 5); } catch (e) { if (mine === placerSeq) placerNote(e.message); return; }
  if (mine !== placerSeq || !state.aiming) return;
  if (!list.length) return placerNote('Nothing found. Try the street name and block, or drag the map.');
  if (pickFirst) return placerPick(list[0]);
  $('placer-matches').replaceChildren(...list.map((a) =>
    h('button', { class: 'result', type: 'button', onclick: () => placerPick(a) }, h('span', { icon: I.pin }),
      h('span', null, h('b', null, a.name), h('small', null, `${noBreak(a.address)} · ${far(L.latLng(a.lat, a.lng).distanceTo(here))} away`)))));
  $('placer-matches').hidden = false;
}
const placerType = debounce(() => placerSearch(false), 400);
function placerPick(a) {
  clearPlacerFind();
  $('placer-q').blur();
  aimAt(a);
  placerNote('Drag the map to fine-tune, then tap Pin here.');
}

function aimDone() {
  if (map.getZoom() < 16) { map.setZoom(17); return; }
  const c = map.getCenter();
  const d = state.flagDraft?.d || state.draft;
  const moved = d.lat !== c.lat || d.lng !== c.lng;
  d.lat = c.lat;
  d.lng = c.lng;
  if (state.aimAddress && (moved || !d.address)) d.address = state.aimAddress;
  else if (moved && !state.lockAddress) d.address = '';
  // Remember what address the pin itself was set from, so the form can tell when the typed one differs.
  if (moved || d.pinAddress === undefined) { d.pinAddress = moved ? d.address : state.aimAddress || d.address; d.keepPin = false; }
  stopAim();
  closeResults();
  if (state.flagDraft) renderFlagLocation(); else renderForm();
}

/**
 * "Branch of KFC": found from the name as it is typed and already picked; Change and Not a branch are one tap away.
 * d.chainPick: undefined = from the name, null = not a branch, { key, name, branches } = the one they chose.
 */
function chainField(d) {
  const el = h('div', { class: 'chain-pick', 'aria-live': 'polite' });
  let list = [], finding = false, seq = 0;
  const pick = (c) => { d.chainPick = c; finding = false; draw(); };
  const link = (text, fn) => h('button', { class: 'mini', type: 'button', onclick: fn }, text);
  const change = () => link('Change', () => { finding = true; draw(); el.querySelector('input')?.focus(); });
  const row = (label, name, ...kids) => h('div', { class: 'pinrow chain-row' }, h('span', { class: 'pinicon', 'aria-hidden': 'true' }, '🏬'),
    h('span', { class: 'mid' }, h('small', null, label), h('b', null, name)), h('span', { class: 'chain-acts' }, ...kids));
  const inAll = (c) => `${c.branches} in ${COUNTRY_NAME[c.country]}`;
  function draw() {
    const exact = list.find((c) => c.exact), near = list.find((c) => c.near);
    if (d.name.trim().length < 2) return el.replaceChildren();
    if (finding) return el.replaceChildren(chainSearch({ at: () => d, start: d.name, onPick: pick }), h('button', { class: 'link small', type: 'button', onclick: () => { finding = false; draw(); } }, 'Cancel'));
    if (d.chainPick === null) return el.replaceChildren(row('Not a branch', 'A shop of its own', change()));
    const c = d.chainPick || exact;
    if (c) return el.replaceChildren(row(`Branch ✓ · ${inAll(c)}`, c.name, change(), link('Not a branch', () => pick(null))));
    if (near) return el.replaceChildren(row(`Is it a branch? · ${inAll(near)}`, near.name, link('Yes, a branch', () => pick(near)), change()));
    el.replaceChildren(h('button', { class: 'link small', type: 'button', onclick: () => { finding = true; draw(); el.querySelector('input')?.focus(); } }, 'Part of a chain? Choose it'));
  }
  const look = async () => {
    const mine = ++seq;
    let got = [];
    if (d.name.trim().length > 1) { try { got = await rpc('find_chains', { q: d.name, lat: d.lat, lng: d.lng, address: d.address || '' }); } catch { /* it still joins by its name */ } }
    if (mine !== seq) return;
    list = got;
    if (!finding) draw();
  };
  const later = debounce(look, 400);
  let was = brandKey(d.name);
  const typed = () => {
    // Another name: what they chose for the old one no longer holds.
    if (brandKey(d.name) !== was) { was = brandKey(d.name); d.chainPick = undefined; finding = false; list = []; draw(); }
    later();
  };
  draw();
  look();
  return { el, typed, look };
}

function renderForm() {
  state.view = 'form';
  const d = state.draft;
  const fields = {};
  const field = (...a) => formField(fields, ...a);
  const input = (k, { also, ...props } = {}) => h('input', { class: 'in', type: 'text', value: d[k], autocomplete: 'off', ...props, oninput: (e) => { d[k] = e.target.value; also?.(); } });
  const syncers = [];
  const sync = () => syncers.forEach((f) => f());
  const toggles = (items, on, pick) => items.map(([id, props, ...kids]) => {
    const b = h('button', { type: 'button', 'aria-pressed': String(on(id)), ...props, onclick: () => { pick(id); sync(); } }, ...kids);
    syncers.push(() => b.setAttribute('aria-pressed', String(on(id))));
    return b;
  });
  const out = h('output', { 'aria-live': 'polite' });
  syncers.push(() => { out.textContent = levelName(d.level).replace('Basement ', 'B'); });
  const step = (n) => { d.level = Math.max(-9, Math.min(120, d.level + n)); sync(); };
  const stepper = h('div', { class: 'step' },
    h('button', { type: 'button', 'aria-label': 'Level down', icon: I.minus, onclick: () => step(-1) }), out,
    h('button', { type: 'button', 'aria-label': 'Level up', icon: I.plus, onclick: () => step(1) }));
  const note = h('textarea', { class: 'in', rows: 2, maxlength: 200, value: d.note, placeholder: 'Try the…', oninput: (e) => { d.note = e.target.value; } });
  const check = (k, label) => h('label', { class: 'check' },
    h('input', { type: 'checkbox', onchange: (e) => { d[k] = e.target.checked; }, ...(d[k] ? { checked: true } : {}) }), h('span', null, label));
  const cert = field('certBody', 'Certified by', h('div', { class: 'picks' },
    toggles(CERT_BODIES.map((c) => [c, { class: 'pick' }, c]), (c) => d.certBody === c, (c) => { d.certBody = c; })));
  syncers.push(() => { cert.hidden = !d.certified; });
  const submit = h('button', { class: 'btn primary wide', type: 'submit', icon: I.pin }, 'Pin it');

  // Where the pin is, and the Address box. Typing an address only changes the text, so "Find on map"
  // and the check on Pin it make sure the pin and the address agree.
  // When the address was found (postal code, address search or the map), it is done: one row with ✓.
  // The text box only opens if they tap "Edit address", or when nothing was found.
  const pinText = h('b');
  const pinLabel = h('small');
  const showPin = () => {
    const found = !!d.pinAddress;
    pinLabel.textContent = found ? 'Address found ✓' : 'Pin is at';
    pinText.textContent = noBreak(d.pinAddress || `${d.lat.toFixed(5)}, ${d.lng.toFixed(5)}`);
    if (typeof setTyping === 'function') setTyping(!found || editing);
  };
  let editing = false;
  const pinRow = h('div', { class: 'pinrow' },
    h('span', { class: 'pinicon', icon: I.pin }),
    h('span', { class: 'mid' }, pinLabel, pinText),
    h('button', { class: 'mini', type: 'button', onclick: aim }, 'Move pin'));
  const matches = h('div', { class: 'matches', 'aria-live': 'polite' });
  const choice = h('div');
  const addrInput = h('input', { class: 'in', type: 'text', value: d.address, autocomplete: 'off', maxlength: 200, id: 'f-address', 'aria-label': 'Address',
    oninput: (e) => { d.address = e.target.value; d.keepPin = false; choice.replaceChildren(); } });
  const movePin = (a, quiet) => {
    d.lat = a.lat; d.lng = a.lng; d.address = a.address; d.pinAddress = a.address; d.keepPin = false;
    addrInput.value = a.address;
    matches.replaceChildren();
    choice.replaceChildren();
    showPin();
    chainRow.look();
    if (!quiet) toast(`Pin moved to ${a.name}.`);
  };
  const findTyped = async () => {
    const q = d.address.trim();
    if (q.length < 3) { addrInput.focus(); return toast('Type the address first.'); }
    matches.replaceChildren(h('p', { class: 'muted small' }, 'Looking it up…'));
    let list = [];
    try { list = await findAddresses(q, { lat: d.lat, lng: d.lng }); } catch (e) { return matches.replaceChildren(h('p', { class: 'muted small' }, e.message)); }
    matches.replaceChildren(...(list.length
      ? [h('p', { class: 'muted small' }, 'Tap the right one to move the pin there:'), ...list.slice(0, 5).map((a) =>
        h('button', { class: 'result', type: 'button', onclick: () => movePin(a) }, h('span', { icon: I.pin }),
          h('span', null, h('b', null, a.name), h('small', null, `${a.address} · ${far(L.latLng(a.lat, a.lng).distanceTo([d.lat, d.lng]))} from the pin`))))]
      : [h('p', { class: 'muted small' }, 'No match found. Try a street name or postal code, or use Move pin.')]));
  };
  const typing = h('div', { class: 'addr-typing' },
    h('div', { class: 'addr' }, addrInput, h('button', { class: 'mini', type: 'button', onclick: findTyped }, 'Find on map')),
    h('p', { class: 'muted small hint' }, 'Type the address, or a postal code, and tap Find on map to move the pin there.'),
    matches);
  const editBtn = h('button', { class: 'link small edit-addr', type: 'button', onclick: () => { editing = true; setTyping(true); addrInput.focus(); } }, 'Edit address');
  function setTyping(open) { typing.hidden = !open; editBtn.hidden = open; }
  const addressField = h('div', null, pinRow, editBtn, typing);
  showPin();

  const chainRow = chainField(d);
  // Someone's home: no level or unit, on the form or on the map.
  const floor = h('div', { class: 'two' }, field('level', 'Level', stepper), field('unit', 'Unit', input('unit', { maxlength: 16, placeholder: '#02-14' }), '(optional)'));
  const atHome = () => {
    const home = Boolean(d.kinds?.includes('home'));
    if (home) { d.unit = ''; d.level = 1; floor.querySelector('input').value = ''; sync(); }
    floor.hidden = home;
  };
  // A photo of the outside: kept in the draft, and sent once the place is on the map.
  const photoBox = h('div');
  const drawPhoto = () => photoBox.replaceChildren(...[
    d.photo && h('div', { class: 'proof' }, h('img', { src: d.photo.data, alt: 'Your photo of the outside' }),
      h('button', { class: 'link danger', type: 'button', onclick: () => { d.photo = null; drawPhoto(); } }, 'Remove photo')),
    !d.photo && photoButtons((photo) => { d.photo = photo; drawPhoto(); })].filter(Boolean));
  drawPhoto();
  // What they promise depends on why it is halal: nobody can say "without doubt" where alcohol is sold.
  const ticks = friendlyTicks(d, () => { d.confident = false; sync(); });
  const sure = check('confident', '');
  syncers.push(() => {
    fields.friendlyFood.hidden = !d.muslimFriendly;
    ticks.sync();
    sure.querySelector('span').textContent = d.muslimFriendly ? (d.sellsAlcohol ? 'I checked: the meat is halal, and alcohol is sold here.' : 'I checked: the meat is halal.') : 'A Muslim can eat here confidently, without doubt.';
    sure.querySelector('input').checked = d.confident;
  });
  const form = h('form', { class: 'form', novalidate: true },
    field('name', 'Name of the place', input('name', { maxlength: 80, also: chainRow.typed })),
    field('chain', '', chainRow.el),
    floor,
    field('address', 'Address', addressField),
    field('halal', 'Why is it halal?', h('div', null, h('div', { class: 'cards' }, toggles([
      ['certified', { class: 'card c' }, h('b', null, h('i', { style: { background: 'var(--leaf)' } }), 'Halal certified'), h('small', null, 'Has an official certificate')],
      ['muslimOwned', { class: 'card m' }, h('b', null, h('i', { style: { background: 'var(--mango)' } }), 'Muslim-owned'), h('small', null, 'Run by a Muslim')],
      ['muslimFriendly', { class: 'card f' }, h('b', null, h('i', { style: { background: 'var(--wine)' } }), 'Muslim-friendly'), h('small', null, FRIENDLY_HINT)]
    ], (k) => d[k], (k) => { const was = d.muslimFriendly; pickHalal(d, k); if (was !== d.muslimFriendly) d.confident = false; })))),
    field('friendlyFood', '', ticks.el),
    cert,
    field('kinds', 'What kind of place is this?', kindPicker({ picked: d.kinds || [], onChange: (k) => { d.kinds = k; atHome(); } }), `(pick 1 to ${PLACE_KIND_MAX})`),
    field('hours', 'Opening hours', hoursEditor(d.hoursBox), '(optional)'),
    field('photo', 'Photo of the outside', photoBox, '(optional)'),
    field('note', 'Tip', note, '(optional)'),
    field('dineIn', '', check('dineIn', 'Anyone can buy food here, to eat here, take away or have delivered. It is not catering or a factory.')),
    field('confident', '', sure),
    h('p', { class: 'muted small' }, 'Your pin shows as unconfirmed (grey) until other people confirm it.'),
    choice,
    submit,
    h('button', { class: 'btn plain', type: 'button', onclick: () => { state.draft = null; closeSheet(); } }, 'Cancel'));

  /** Typed address differs from where the pin is: look it up, and if it is far from the pin, let them choose. */
  async function addressFarFromPin() {
    const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (d.keepPin || d.address.trim().length < 3 || norm(d.address) === norm(d.pinAddress)) return null;
    let best;
    try { [best] = await findAddresses(d.address, { lat: d.lat, lng: d.lng }); } catch { return null; } // lookup down: do not block pinning
    if (!best) return null;
    const metresAway = L.latLng(best.lat, best.lng).distanceTo([d.lat, d.lng]);
    return metresAway > 150 ? { best, metresAway } : null;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    submit.disabled = true;
    const gap = await addressFarFromPin();
    if (gap) {
      submit.disabled = false;
      choice.replaceChildren(h('div', { class: 'choice', role: 'alert' },
        h('b', null, 'The pin and the address are far apart'),
        h('p', { class: 'muted small' }, `The address you typed looks like ${gap.best.address}, about ${far(gap.metresAway)} from where the pin is.`),
        h('button', { class: 'btn primary wide', type: 'button', icon: I.pin, onclick: () => { movePin(gap.best, true); form.requestSubmit(); } }, 'Move pin to this address'),
        h('button', { class: 'btn soft wide', type: 'button', onclick: () => { d.keepPin = true; choice.replaceChildren(); form.requestSubmit(); } }, 'Keep pin where it is')));
      choice.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    try {
      const place = await rpc('create_place', { place: { ...d, type: typeFromKinds(d.kinds), photo: undefined, hoursBox: undefined, hours: hoursOf(d.hoursBox), chainPick: undefined, chain: d.chainPick === undefined ? undefined : d.chainPick && d.chainPick.key } });
      if (place.slug) announce(`/food/${encodeURIComponent(place.slug)}`);
      // The pinner's own answer to "What kind of place is this?": their one submission for it.
      if (d.kinds?.length) await rpc('submit_place_kind', { place_id: place.id, kinds: d.kinds }).catch((e) => toast(e.message));
      // The pin stays even when only the photo could not be sent.
      const photoSent = !d.photo || await rpc('add_photo', { place_id: place.id, image: d.photo }).then(() => true, () => false);
      state.draft = null;
      celebrate();
      toast(photoSent ? 'Pinned! Ask friends who know it to confirm.' : 'Pinned, but the photo did not go through. Add it with "Add a photo" on this card.', photoSent ? undefined : 8000);
      go(place.id);
      load();
    } catch (err) {
      submit.disabled = false;
      if (err.hint === 'dup') { toast(err.message); state.draft = null; go(Number(err.details)); return; }
      if (err.hint === 'login') return needLogin(renderForm);
      if (err.hint === 'type') err = { hint: 'kinds', message: 'Pick at least one.' };
      showError(fields, err);
    }
  });
  sync();
  atHome();
  show(head('Tell us about it', null, { back: aim }), h('div', { class: 'scroll' }, form));
  snap('full');
}

// ---------- posts, blogger, account ----------
async function postsView() {
  if (state.aiming) stopAim();
  leaveHash();
  state.view = 'posts';
  state.current = null;
  mark();
  const box = h('div', null, h('p', { class: 'muted' }, 'Loading…'));
  show(head('Food Moments', 'One dish, a few words, from people who ate there', { action: !wide() && close() }), h('div', { class: 'scroll' }, momentButton(), box));
  snap('full');
  let last = null;
  const more = async () => {
    try {
      const rows = await rpc('posts_recent', { before_id: last, lim: 20 });
      if (last === null) box.replaceChildren();
      box.querySelector('.more')?.remove();
      if (!rows.length && last === null) box.append(h('div', { class: 'empty' }, h('div', { class: 'big' }, '🍽️'), h('b', null, 'No Food Moments yet'), h('p', null, 'Open a place you ate at and share what you had.')));
      box.append(...rows.map((x) => momentCard(x, { place: true })));
      if (rows.length === 20) { last = rows[rows.length - 1].id; box.append(h('button', { class: 'btn soft wide more', type: 'button', onclick: more }, 'Show more')); }
    } catch (e) { box.replaceChildren(h('p', null, e.message)); }
  };
  more();
}

async function meView() {
  if (!account.user) {
    openAuth({ done: meView });
    $('auth').append(h('button', { class: 'link share-app-link', type: 'button', onclick: () => { $('auth').close(); shareApp(); } }, '💚 Share HalalPinIt with friends'));
    return;
  }
  // Already on Me (a change was saved, or another tab was tapped): keep the page where it was.
  const old = state.view === 'me' && $('panel').dataset.view === 'me' && $('panel').querySelector('.scroll');
  const keep = old ? { top: old.scrollTop, tab: state.meShown, bodyH: old.querySelector('.me-body')?.offsetHeight || 0 } : null;
  if (state.aiming) stopAim();
  leaveHash();
  state.view = 'me';
  state.current = null;
  mark();
  const pr = account.profile;
  const tab = state.meTab || 'fav';
  const open = (t) => { state.meTab = t; meView(); };
  const line = (e, t) => h('div', null, h('span', { 'aria-hidden': 'true' }, e), h('p', null, t));
  const loading = () => h('p', { class: 'muted' }, 'Loading…');
  const favN = h('b', null, '…');
  const pinN = h('b', null, '…');
  const stat = (t, num, label) => h('button', { class: 'me-stat', type: 'button', 'aria-pressed': String(tab === t), onclick: () => open(t) }, num, h('small', null, label));
  const tabBtn = (t, label) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === t), 'aria-pressed': String(tab === t), onclick: () => open(t) }, label);

  const st = pr.stats || {};
  const lv = levelOf(st.points || 0);
  const since = pr.memberSince && new Date(pr.memberSince).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  const card = h('div', { class: 'me-card' },
    h('div', { class: 'me-who' },
      h('button', { class: 'me-av-btn', type: 'button', 'aria-label': 'Change your avatar', onclick: editProfile }, avatarEl(pr, 'me-avatar')),
      h('div', { class: 'me-name' },
        h('div', { class: 'me-name-row' }, h('b', null, pr.name),
          h('button', { class: 'icon-btn me-edit', type: 'button', 'aria-label': 'Edit your profile', icon: I.pen, onclick: editProfile })),
        h('small', null, account.user.email),
        (pr.role === 'admin' || pr.blogger) && h('div', { class: 'me-badges' },
          pr.role === 'admin' && h('span', { class: 'me-badge' }, 'Admin'),
          pr.blogger && pr.blogger.status !== 'rejected' && h('span', { class: 'me-badge' }, pr.blogger.trusted ? '✍️ Trusted writer' : '✍️ Writer')))),
    h('button', { class: 'me-level', type: 'button', onclick: () => open('badges') },
      h('span', { class: 'me-level-top' }, h('b', null, `${lv.icon} ${lv.name}`), h('small', null, `${lv.points} points`)),
      h('span', { class: 'meter', role: 'img', 'aria-label': lv.next ? `${lv.toNext} points to ${lv.next.name}` : 'Top level' }, h('i', { style: { width: `${lv.pct}%` } })),
      h('small', { class: 'me-level-next' }, lv.next ? `${lv.toNext} to ${lv.next.icon} ${lv.next.name}` : 'You reached the top level. Thank you!')),
    h('p', { class: 'me-since' }, [since && `Member since ${since}`, st.helped ? `You helped ${st.helped} ${st.helped === 1 ? 'person' : 'people'}` : 'Pin or confirm places to help others'].filter(Boolean).join(' · ')),
    h('div', { class: 'me-stats three' }, stat('fav', favN, '♥ Favourites'), stat('pins', pinN, '📍 My pins'),
      stat('moments', h('b', null, String(st.moments ?? (pr.posts || []).filter((x) => x.kind === 'moment').length)), '🍽️ Moments')));

  const tabs = h('div', { class: 'seg me-tabs', role: 'tablist', 'aria-label': 'Me' },
    tabBtn('fav', '♥ Saved'), tabBtn('pins', '📍 Pins'), tabBtn('moments', '🍽️ Moments'), tabBtn('badges', '🏅 Badges'), tabBtn('account', '⚙️ Settings'));

  const body = h('div', { class: 'me-body', role: 'tabpanel' }, tab === 'account' ? accountTab(pr, line) : tab === 'badges' ? badgesTab(pr) : loading());
  if (keep) body.style.minHeight = `${keep.bodyH}px`;
  show(head('Me', null, { action: !wide() && close() }), h('div', { class: 'scroll' }, card,
    h('button', { class: 'btn soft wide share-app', type: 'button', icon: I.share, onclick: shareApp }, 'Share HalalPinIt with friends'), tabs, body));
  if (!keep) snap('full');
  state.meShown = tab;
  const sc = $('panel').querySelector('.scroll');
  const tabTop = tabs.getBoundingClientRect().top - sc.getBoundingClientRect().top;
  // The same tab stays at the same spot; another tab opens at its start (just under the tab bar).
  const place = () => { if (keep) sc.scrollTop = tab === keep.tab ? keep.top : Math.min(keep.top, tabTop); };
  place();

  // The counters fill in for every tab; the open tab also lists them.
  const favs = myFavourites().then((f) => {
    const live = f.places.filter((p) => p.status !== 'removed');
    favN.textContent = `${live.length}/${f.max}`;
    return { ...f, live };
  });
  const pins = rpc('my_places').then((ps) => { pinN.textContent = String(ps.length); return ps; });
  favs.catch(() => { favN.textContent = '–'; });
  pins.catch(() => { pinN.textContent = '–'; });
  // Lists fill in a moment later: put the page back once they have, then let the space shrink to fit.
  if (keep) Promise.allSettled([favs, pins]).then(() => setTimeout(() => { place(); body.style.minHeight = ''; }, 0));

  if (tab === 'fav') {
    try {
      const f = await favs;
      body.replaceChildren(...(f.places.length ? [
        h('div', { class: 'me-meter-row' },
          h('div', { class: 'meter', role: 'img', 'aria-label': `${f.live.length} of ${f.max} saved` }, h('i', { style: { width: `${Math.min(100, (f.live.length / f.max) * 100)}%` } })),
          h('small', null, `${f.live.length} of ${f.max} saved`)),
        f.live.length > 0 && groupCard(f),
        ...f.places.map((p) => h('div', { class: 'fav-row' }, h('div', { class: 'fav-item' }, item(p), f.group?.ids.includes(p.id) && h('small', { class: 'group-tag' }, `📁 ${f.group.name}`)),
          h('button', { class: 'mini', type: 'button', 'aria-label': `Remove ${p.name} from favourites`, onclick: async () => {
            try { await removeFavourite(p); meView(); load(); } catch (e) { toast(e.message); }
          } }, 'Remove'))),
        f.live.length > 0 && h('button', { class: 'btn primary wide', type: 'button', icon: I.pin, style: { 'margin-top': '14px' }, onclick: () => { closeSheet(); showFavourites(true); } }, 'Show them on the map')
      ].filter(Boolean) : [h('div', { class: 'empty empty-card' }, h('div', { class: 'big', 'aria-hidden': 'true' }, '♡'),
        h('b', null, 'No favourites yet'), h('p', null, `Tap ♡ on a place you love. You can keep up to ${f.max}.`))]));
    } catch (e) { body.replaceChildren(h('p', null, e.message)); }
  } else if (tab === 'moments') {
    const ms = (pr.posts || []).filter((x) => x.kind === 'moment');
    body.replaceChildren(...(ms.length ? ms.map((x) => h('div', { class: 'my-moment' },
      h('p', { class: `review ${x.review || 'live'}` }, MOMENT_STATUS[x.review] || 'Up'), momentCard(x, { place: true }),
      h('button', { class: 'mini', type: 'button', onclick: () => momentForm({ id: x.placeId, name: x.placeName }) }, 'Edit')))
      : [h('div', { class: 'empty empty-card' }, h('div', { class: 'big', 'aria-hidden': 'true' }, '🍽️'),
        h('b', null, 'No Food Moments yet'), h('p', null, 'Ate somewhere good? Share one dish in a few words.'), momentButton())]));
  } else if (tab === 'pins') {
    try {
      const ps = await pins;
      if (ps.length) {
        // 10 at a time, so a long list stays short; "Show more" adds the next 10 in place.
        let shown = 0;
        const more = h('button', { class: 'btn soft wide', type: 'button', style: { 'margin-top': '10px' } });
        const next = () => {
          more.before(...ps.slice(shown, shown + 10).map((p) => item(p)));
          shown = Math.min(ps.length, shown + 10);
          more.textContent = `Show more (${ps.length - shown} more)`;
          more.hidden = shown >= ps.length;
        };
        more.onclick = next;
        body.replaceChildren(more);
        next();
        return;
      }
      body.replaceChildren(...[h('div', { class: 'empty empty-card' }, h('div', { class: 'big', 'aria-hidden': 'true' }, '📍'),
        h('b', null, 'Know a good spot?'), h('p', null, 'Places you pin show up here.'),
        h('button', { class: 'btn primary', type: 'button', icon: I.pin, onclick: startPin }, 'Pin a spot'))]);
    } catch (e) { body.replaceChildren(h('p', null, e.message)); }
  }
}

/** The Account tab: roles, how it works, privacy, log out, and deleting the account. */
/** The Badges tab: the level ladder and every badge, earned in colour and locked in grey. */
function badgesTab(pr) {
  const st = pr.stats || {};
  const lv = levelOf(st.points || 0);
  const ladder = [[0, '🌱', 'Newcomer'], [20, '🧭', 'Explorer'], [60, '🏅', 'Halal Hunter'], [150, '🌟', 'Food Guide'], [400, '👑', 'Local Legend']];
  return [
    h('section', { class: 'me-section' }, h('h2', null, 'Your level'),
      h('ol', { class: 'ladder' }, ladder.map(([at, icon, name]) => h('li', { class: (st.points || 0) >= at ? (name === lv.name ? 'now' : 'done') : '' },
        h('span', { 'aria-hidden': 'true' }, icon), h('b', null, name), h('small', null, at ? `${at} points` : 'Start')))),
      h('p', { class: 'muted small' }, 'Points: pin a place 5 · Food Moment 5 · photo 3 · confirm a halal badge 2 · "worth it" vote or "what kind of place" answer 1.')),
    h('section', { class: 'me-section' }, h('h2', null, 'Badges'),
      h('div', { class: 'badge-grid' }, badgesOf(st).map(([icon, name, how, got]) => h('div', { class: `badge-tile${got ? ' got' : ''}` },
        h('span', { class: 'badge-ico', 'aria-hidden': 'true' }, icon), h('b', null, name), h('small', null, got ? 'Earned ✓' : how)))))
  ];
}

/** Saves part of the profile, keeping the rest as it is. */
async function saveProfile(patch) {
  const pr = account.profile;
  const fresh = await rpc('save_profile', { name: pr.name, avatar: pr.avatar || '', colour: pr.colour || '', home: pr.home || null,
    foods: pr.foods || [], strict: pr.strict || 'either', ...patch });
  account.profile = fresh;
  showAccount();
  return fresh;
}

/** "Edit profile": name, emoji avatar and colour, with a live preview. */
function editProfile() {
  const dlg = $('profile');
  const pr = account.profile;
  if (!dlg || !pr) return;
  let avatar = pr.avatar || '';
  let colour = pr.colour || 'leaf';
  const name = h('input', { id: 'profile-name', type: 'text', maxlength: 30, value: pr.name, autocomplete: 'nickname' });
  const preview = h('div', { class: 'profile-preview' });
  const paint = () => {
    preview.replaceChildren(avatarEl({ avatar, colour, name: name.value || pr.name }, 'me-avatar big'));
    for (const b of dlg.querySelectorAll('.av-pick')) b.setAttribute('aria-pressed', String(b.dataset.v === avatar));
    for (const b of dlg.querySelectorAll('.col-pick')) b.setAttribute('aria-pressed', String(b.dataset.v === colour));
  };
  name.oninput = paint;
  const err = h('p', { class: 'err', hidden: true });
  dlg.replaceChildren(
    h('button', { class: 'icon-btn x', type: 'button', 'aria-label': 'Close', icon: I.x, onclick: () => dlg.close() }),
    h('h2', { id: 'profile-title' }, 'Edit profile'),
    preview,
    h('label', { class: 'field' }, h('span', null, 'Display name'), name, h('small', { class: 'muted' }, 'Shown on places you pin and your Food Moments.')),
    h('p', { class: 'pick-label' }, 'Avatar'),
    h('div', { class: 'av-grid' },
      h('button', { class: 'av-pick letter', type: 'button', 'data-v': '', 'aria-label': 'First letter of my name', onclick: () => { avatar = ''; paint(); } }, (name.value || pr.name || '?').trim().charAt(0).toUpperCase()),
      AVATARS.map((a) => h('button', { class: 'av-pick', type: 'button', 'data-v': a, 'aria-label': a, onclick: () => { avatar = a; paint(); } }, a))),
    h('p', { class: 'pick-label' }, 'Colour'),
    h('div', { class: 'col-grid' }, Object.entries(COLOURS).map(([k, c]) => h('button', { class: 'col-pick', type: 'button', 'data-v': k, 'aria-label': k, style: { background: c }, onclick: () => { colour = k; paint(); } }))),
    err,
    h('button', { class: 'btn primary wide', type: 'button', onclick: async (e) => {
      e.target.disabled = true;
      try {
        await saveProfile({ name: name.value, avatar, colour });
        dlg.close();
        toast('Profile saved.');
        if (state.view === 'me') meView();
      } catch (x) { err.textContent = x.message; err.hidden = false; }
      e.target.disabled = false;
    } }, 'Save'));
  paint();
  dlg.showModal();
}

/** The person's favourites, also keeping their one group ({ name, ids }, or null) for Filter, the list and the place card. */
async function myFavourites() { return keepGroup(await rpc('my_favourites')); }
function keepGroup(f) {
  state.group = f.group || null;
  const gone = !state.group && state.filter.group;
  if (gone) state.filter.group = false;
  paintFilters();
  if (gone) load();
  return f;
}
/** Takes a place off the favourites, with a few seconds to undo it: back in the favourites, and in the group if it was in it. */
async function removeFavourite(p) {
  const wasIn = (await myFavourites()).group?.ids.includes(p.id);
  const fresh = await rpc('set_favourite', { place_id: p.id, favourite: false });
  if (state.group) state.group.ids = state.group.ids.filter((id) => id !== p.id);
  const undo = async () => {
    try {
      await rpc('set_favourite', { place_id: p.id, favourite: true });
      const { group } = await myFavourites();
      if (wasIn && group) keepGroup(await rpc('save_favourite_group', { name: group.name, places: [...group.ids, p.id] }));
      toast('Back in your favourites.');
    } catch (e) { toast(e.message); }
    // Only what is open now is redrawn: they may have moved on.
    if (state.view === 'me') meView();
    else if (state.view === 'place' && state.current?.id === p.id) openPlace(p.id, { quiet: true });
    load();
  };
  // A place that left the map cannot be saved again.
  if (p.status === 'removed') toast('Removed from your favourites.');
  else toast('Removed from your favourites.', 8000, { label: 'Undo', run: undo });
  return fresh;
}
/** Me, Saved: the person's group, or an offer to make it. */
function groupCard(f) {
  const g = f.group;
  if (!g) {
    return h('div', { class: 'group-card' }, h('span', { class: 'group-ico', 'aria-hidden': 'true' }, '📁'),
      h('div', { class: 'group-text' }, h('b', null, 'Make a group'), h('small', null, 'Put some favourites together, like "Malaysia Trip", and show only those.')),
      h('button', { class: 'mini', type: 'button', onclick: groupForm }, 'Make'));
  }
  return h('div', { class: 'group-card' }, h('span', { class: 'group-ico', 'aria-hidden': 'true' }, '📁'),
    h('div', { class: 'group-text' }, h('b', null, g.name), h('small', null, count(g.ids.length, 'place'))),
    h('button', { class: 'mini', type: 'button', 'aria-label': `Edit ${g.name}`, onclick: groupForm }, 'Edit'),
    g.ids.length > 0 && h('button', { class: 'mini show', type: 'button', onclick: () => { closeSheet(); setFilter('group', true); } }, 'Show on map'));
}
/** After the group changed: redraw what is showing it. */
function groupChanged(f) {
  keepGroup(f);
  if (state.view === 'me') meView();
  if (state.filter.group || state.filter.fav) load();
}
/** Make or edit the one group: its name, and which favourites are in it. */
async function groupForm() {
  const dlg = $('profile');
  let f;
  try { f = await myFavourites(); } catch (e) { toast(e.message); return; }
  const live = f.places.filter((p) => p.status !== 'removed');
  if (!live.length) { toast('Save a favourite first: tap ♡ on a place.'); return; }
  const g = f.group;
  const name = h('input', { id: 'group-name', class: 'in', type: 'text', maxlength: 30, value: g?.name || '', placeholder: 'e.g. Malaysia Trip', autocomplete: 'off' });
  const boxes = live.map((p) => h('input', { type: 'checkbox', value: p.id, checked: g?.ids.includes(p.id) || false }));
  const err = h('p', { class: 'err', role: 'alert', hidden: true });
  const run = async (e, fn, done) => {
    e.target.disabled = true;
    try { const fresh = await fn(); dlg.close(); toast(done); groupChanged(fresh); } catch (x) { err.textContent = x.message; err.hidden = false; }
    e.target.disabled = false;
  };
  dlg.replaceChildren(
    h('button', { class: 'icon-btn x', type: 'button', 'aria-label': 'Close', icon: I.x, onclick: () => dlg.close() }),
    h('h2', { id: 'profile-title' }, g ? 'Edit group' : 'Make a group'),
    h('label', { class: 'field' }, h('span', null, 'Group name'), name),
    h('p', { class: 'pick-label' }, 'Which favourites go in it?'),
    h('div', { class: 'group-picks' }, live.map((p, i) => h('label', { class: 'check' }, boxes[i],
      h('span', null, p.name, h('small', { class: 'muted' }, p.address || ''))))),
    h('p', { class: 'muted small' }, 'You can have 1 group. Only you can see it.'),
    err,
    h('button', { class: 'btn primary wide', type: 'button', onclick: (e) => run(e, () => {
      const ids = boxes.filter((b) => b.checked).map((b) => Number(b.value));
      if (!name.value.trim()) throw new Error('Give your group a name.');
      if (!ids.length) throw new Error('Tick at least one place.');
      return rpc('save_favourite_group', { name: name.value, places: ids });
    }, 'Group saved.') }, 'Save group'),
    g ? h('button', { class: 'link danger', type: 'button', onclick: (e) => {
      if (confirm(`Remove the group "${g.name}"? The places stay in your favourites.`)) run(e, () => rpc('delete_favourite_group'), 'Group removed. Your favourites are still saved.');
    } }, 'Remove group') : '');
  dlg.showModal();
}
/** On a saved place: put it in the group, or take it out. */
function groupToggle(p) {
  const { name, ids } = state.group;
  const on = ids.includes(p.id);
  return h('button', { class: 'group-toggle', type: 'button', 'aria-pressed': String(on), onclick: async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const g = (await myFavourites()).group; // it may have changed on another phone
      if (g) groupChanged(await rpc('save_favourite_group', { name: g.name, places: on ? g.ids.filter((id) => id !== p.id) : [...g.ids, p.id] }));
      toast(on ? `Taken out of ${name}.` : `Added to ${name}.`);
    } catch (x) { toast(x.message); }
    btn.disabled = false;
    if (state.group) btn.replaceWith(groupToggle(p)); else btn.remove();
  } }, on ? `📁 In ${name} ✓` : `📁 Add to ${name}`);
}

/** Pick a home area: type an area, MRT or postcode and choose one result. */
function homePicker() {
  const dlg = $('profile');
  const q = h('input', { type: 'search', placeholder: 'e.g. Tampines, Bugis MRT, 769098', enterkeyhint: 'search', 'aria-label': 'Home area' });
  const list = h('div', { class: 'apps home-results' });
  const lookup = debounce(async () => {
    const t = q.value.trim();
    if (t.length < 3) { list.replaceChildren(); return; }
    list.replaceChildren(h('p', { class: 'muted' }, 'Searching…'));
    let found = [];
    try { found = await findAddresses(t, map.getCenter()); } catch (e) { list.replaceChildren(h('p', { class: 'muted' }, e.message)); return; }
    list.replaceChildren(...(found.length ? found.slice(0, 5).map((a) => {
      const label = a.name || a.street || t;
      return h('button', { class: 'app', type: 'button', onclick: async () => {
        try { await saveProfile({ home: { label, lat: a.lat, lng: a.lng } }); dlg.close(); toast(`Home area set: ${label}`); meView(); } catch (e) { toast(e.message); }
      } }, h('span', { 'aria-hidden': 'true' }, '🏠'), h('b', null, label), h('small', null, [a.street, a.town, a.postcode].filter(Boolean).join(', ')));
    }) : [h('p', { class: 'muted' }, 'Nothing found. Try another spelling or a postcode.')]));
  }, 500);
  q.oninput = lookup;
  dlg.replaceChildren(
    h('button', { class: 'icon-btn x', type: 'button', 'aria-label': 'Close', icon: I.x, onclick: () => dlg.close() }),
    h('h2', { id: 'profile-title' }, 'Your home area'),
    h('p', { class: 'muted' }, 'Used when your location is off: we can show halal food near home in one tap.'),
    q, list);
  dlg.showModal();
  q.focus();
}

const SETTING_KEYS = { mood: 'moodOff', prayer: 'prayerOff', how: 'howOff' };
/** One on/off row. Stored on this device; "off" keys are saved as true. */
function settingRow(icon, label, sub, key, after) {
  const box = h('input', { type: 'checkbox', role: 'switch', ...(store.get(key) ? {} : { checked: true }),
    onchange: (e) => { store.set(key, !e.target.checked); after?.(); toast(e.target.checked ? 'Turned on.' : 'Turned off.'); } });
  return h('label', { class: 'set-row' }, h('span', { class: 'set-ico', 'aria-hidden': 'true' }, icon),
    h('span', { class: 'set-text' }, h('b', null, label), sub && h('small', null, sub)), box, h('span', { class: 'switch', 'aria-hidden': 'true' }));
}

/** The map app Go there opens, in words. */
function mapAppName() {
  const id = store.get('navApp');
  return APPS.find(([k]) => k === id)?.[1] || 'Ask me each time';
}
/** "Which map app should Go there open?": the same apps as the Open in chooser, plus "Ask me each time". */
function mapAppPicker(sub) {
  const dlg = $('profile');
  const now = store.get('navApp') || '';
  const apps = [...navApps(), ['', 'Ask me each time', '❓']];
  dlg.replaceChildren(
    h('button', { class: 'icon-btn x', type: 'button', 'aria-label': 'Close', icon: I.x, onclick: () => dlg.close() }),
    h('h2', { id: 'profile-title' }, 'Which map app should Go there open?'),
    h('p', { class: 'muted' }, 'You can change this any time.'),
    h('div', { class: 'apps map-apps' }, apps.map(([id, label, icon]) => h('button', { class: 'app', type: 'button', 'aria-pressed': String(now === id), onclick: () => {
      store.set('navApp', id || null);
      dlg.close();
      sub.textContent = mapAppName();
      toast(id ? `Go there will open ${label}.` : 'Go there will ask which map app to use.');
    } }, h('span', { 'aria-hidden': 'true' }, icon), label, now === id && h('b', { class: 'map-tick', 'aria-hidden': 'true' }, '✓')))));
  dlg.showModal();
}

function accountTab(pr, line) {
  const foods = new Set(pr.foods || []);
  const mapSub = h('small', null, mapAppName());
  return [
    h('section', { class: 'me-section' }, h('h2', null, '🍽️ My food profile'),
      h('p', { class: 'muted small' }, 'Saved to your account, so it follows you to every phone and computer.'),
      h('button', { class: 'set-row', type: 'button', onclick: homePicker },
        h('span', { class: 'set-ico', 'aria-hidden': 'true' }, '🏠'),
        h('span', { class: 'set-text' }, h('b', null, 'Home area'), h('small', null, pr.home ? pr.home.label : 'Not set: tap to choose')),
        h('span', { class: 'set-go', 'aria-hidden': 'true' }, '›')),
      pr.home && h('button', { class: 'link small', type: 'button', onclick: async () => { try { await saveProfile({ home: null }); meView(); } catch (e) { toast(e.message); } } }, 'Remove home area'),
      h('p', { class: 'pick-label' }, `Favourite foods (${foods.size} of 5)`),
      h('div', { class: 'food-chips' }, FOODS.map(([k, label]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(foods.has(k)), onclick: async () => {
        const next = new Set(foods);
        if (next.has(k)) next.delete(k);
        else if (next.size >= 5) { toast('Pick up to 5. Tap one to remove it first.'); return; }
        else next.add(k);
        try { await saveProfile({ foods: [...next] }); meView(); } catch (e) { toast(e.message); }
      } }, label))),
      h('p', { class: 'muted small' }, 'Top picks lean towards these and say "You like…".'),
      h('p', { class: 'pick-label' }, 'How strict are you?'),
      h('div', { class: 'seg strict-seg' },
        [['either', '✅ Certified or Muslim-owned'], ['certified', '🏅 Certified only']].map(([k, label]) => h('button', { type: 'button', 'aria-pressed': String((pr.strict || 'either') === k), onclick: async () => {
          try {
            await saveProfile({ strict: k });
            applyStrict(true);
            toast(k === 'certified' ? 'The map now starts with halal-certified places only.' : 'The map shows certified, Muslim-owned and Muslim-friendly places.');
            meView();
          } catch (e) { toast(e.message); }
        } }, label)))),
    h('section', { class: 'me-section' }, h('h2', null, '📱 App settings'),
      h('p', { class: 'muted small' }, 'Saved on this device.'),
      h('button', { class: 'set-row', type: 'button', onclick: () => mapAppPicker(mapSub) },
        h('span', { class: 'set-ico', 'aria-hidden': 'true' }, '🧭'),
        h('span', { class: 'set-text' }, h('b', null, 'Map app for directions'), mapSub),
        h('span', { class: 'set-go', 'aria-hidden': 'true' }, '›')),
      settingRow('🍽️', 'Ask "What do you feel like?"', 'After Near me or a search', SETTING_KEYS.mood),
      settingRow('🕌', 'Show prayer times', 'The next prayer at the top of the map', SETTING_KEYS.prayer, applyPrayerSetting),
      settingRow('💬', 'Ask me how a place was', 'After you tap Go there', SETTING_KEYS.how)),
    h('section', { class: 'me-section' }, h('h2', null, 'Your roles'),
      pr.role === 'admin' && h('a', { class: 'btn soft wide', href: '/admin' }, 'Admin: claims, writers, Food Moments'),
      momentButton()),
    h('details', { class: 'me-section me-how' }, h('summary', null, 'How HalalPinIt works'),
      h('div', { class: 'how' },
        line('📍', 'Pin places you can buy food from, to eat there or take away.'),
        line('✅', 'When enough people confirm a badge, the place is confirmed.'),
        line('🔄', 'When enough people say something changed, the map follows.'),
        line('🔒', 'When enough people say a shop closed, it is taken down.'),
        line('👍', 'Tap 👍 or 👍👍 to tell others it is worth the trip.'),
        line('♥', 'Tap ♡ on a place to keep it in your favourites (up to 8), and put some in a group, like a trip.'))),
    h('section', { class: 'me-section' }, h('h2', null, 'Your account'),
      h('button', { class: 'btn soft wide', type: 'button', onclick: () => askTester({ change: true }) }, '🤖 Android app tester: tap to change'),
      h('a', { class: 'btn soft wide', href: '/privacy' }, 'Privacy'),
      h('button', { class: 'btn soft wide', type: 'button', onclick: async () => { await logout(); closeSheet(); load(); toast('Logged out.'); } }, 'Log out')),
    h('section', { class: 'me-section danger-zone' }, h('h2', null, 'Delete account'),
      h('p', { class: 'muted' }, 'Deleting your account removes your name, favourites, confirmations and Food Moments. Places you pinned stay on the map without your name.'),
      h('button', { id: 'delete-account', class: 'btn soft wide danger', type: 'button', onclick: deleteAccount }, 'Delete my account'))
  ];
}

/** "Share a Food Moment" from the feed or the Me page: pick the place first. */
function momentButton() {
  if (account.profile?.blogger?.status === 'rejected') return h('p', { class: 'muted' }, 'Your writing on HalalPinIt has been paused.');
  return h('button', { class: 'btn soft wide', type: 'button', icon: I.pen, onclick: () => needLogin(pickMomentPlace) }, 'Share a Food Moment');
}

/** Every Food Moment is about a place, so first pick one: a favourite, one of your pins, or any place on the map. */
async function pickMomentPlace() {
  const from = state.view;
  state.view = 'write';
  const back = () => (from === 'posts' ? postsView() : meView());
  const box = h('div', null, h('p', { class: 'muted' }, 'Loading…'));
  const other = h('button', { class: 'btn soft wide', type: 'button', style: { 'margin-top': '14px' }, onclick: () => {
    closeSheet();
    $('q').focus();
    toast('Find the place, open it, then tap "Share a Food Moment".');
  } }, 'Another place? Find it on the map');
  show(head('Share a Food Moment', 'Where did you eat?', { back }), h('div', { class: 'scroll' }, box, other));
  snap('full');
  const pick = { pick: momentForm };
  const [f, ps] = await Promise.all([rpc('my_favourites').catch(() => ({ places: [] })), rpc('my_places').catch(() => [])]);
  const favs = f.places.filter((p) => p.status !== 'removed');
  const pins = ps.filter((p) => p.status !== 'removed' && !favs.some((x) => x.id === p.id)).slice(0, 10);
  box.replaceChildren(...[
    favs.length && h('h2', { class: 'h2' }, 'Your favourites'), ...favs.map((p) => item(p, pick)),
    pins.length && h('h2', { class: 'h2' }, 'Your pins'), ...pins.map((p) => item(p, pick)),
    !favs.length && !pins.length && h('p', { class: 'muted' }, 'Find the place on the map, open it, and tap "Share a Food Moment".')
  ].filter(Boolean));
}

async function deleteAccount() {
  if (!confirm('Delete your HalalPinIt account for good?\n\nYour name, favourites, confirmations and Food Moments will be removed. This cannot be undone.')) return;
  try {
    await rpc('delete_my_account');
  } catch (e) { return toast(e.message); }
  await logout();
  closeSheet();
  load();
  toast('Your account has been deleted.');
}

/** The "delete my account" link from the website (and the Play Store listing) opens the Me tab at the button. */
function deleteRoute() {
  if (location.hash !== '#delete-account') return false;
  leaveHash();
  accountReady.then(() => needLogin(async () => {
    state.meTab = 'account';
    await meView();
    const b = $('delete-account');
    b?.scrollIntoView({ block: 'center' });
    b?.focus();
  }));
  return true;
}

// ---------- search ----------
function closeResults() { $('results').hidden = true; }

/**
 * Looks up an address or place name, best match first, then nearest to `near`. Returns [{ name, address, lat, lng }]
 * with `best` (see bestAddress) when one really fits the words.
 */
async function findAddresses(q, near) {
  // As typed it may find nothing, or the wrong place: then try tidier, shorter forms of it, one at a time, until one fits.
  const tries = addressTries(q);
  const home = inSingapore(near) ? 'Singapore' : 'Malaysia';
  // Best to worst: exact here, the right street here without the number, exact across the border, the closest.
  const rank = (b) => (b.at.country === home ? (b.exact ? 4 : b.number ? 3 : 1) : b.exact ? 2 : 0);
  // The same street is often in both countries: "12 Jalan Besar" in Singapore means the one in Singapore.
  if (addressLike(q) && !/singapore|malaysia/i.test(q) && !postcodeIn(q)) tries.splice(1, 0, `${tries[0]}, ${home}`);
  let kept = [];
  let best = null;
  for (const [i, t] of tries.entries()) {
    let found;
    try { found = await findAddress(t, near); } catch (e) { if (i === 0) throw e; break; }
    const b = bestAddress(q, found);
    const better = b && (!best || rank(b) > rank(best) || (rank(b) === rank(best) && b.score > best.score));
    if (better || !kept.length) { kept = found; if (better) best = b; }
    if (best && rank(best) === 4) break;
    if (kept.length && !addressLike(q) && !postcodeIn(q)) break; // a name, not an address: what it found is what there is
  }
  const list = best ? [best.at, ...kept.filter((a) => a !== best.at)] : kept;
  list.best = best;
  return list;
}

// Photon finds addresses; when it is down, Nominatim (slower, one lookup a second) stands in for a few minutes.
let photonDownUntil = 0;
let nominatimAt = 0;
const NOT_AVAILABLE = 'Address search is not available right now.';

async function findAddress(q, near) {
  // Only Singapore and Malaysia (the box, then the country). A bare number is a postal code: keep exact matches only.
  const code = /^[0-9]+$/.test(q.trim()) ? q.trim() : null;
  let found = null;
  if (Date.now() > photonDownUntil) {
    // A slow or down address service must not hold up the halal spots, so give up after a few seconds.
    try {
      const r = await fetch(`https://photon.komoot.io/api/?limit=10&lang=en&lat=${near.lat.toFixed(4)}&lon=${near.lng.toFixed(4)}&bbox=99.5,0.8,119.5,7.5&q=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(6000) });
      if (r.ok) found = ((await r.json()).features || []).map((f) => {
        const p = f.properties;
        return { name: p.name, number: p.housenumber, street: p.street, town: p.city || p.town || p.village, postcode: p.postcode, country: p.country,
          lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0] };
      });
    } catch { /* down: try Nominatim */ }
    if (!found) photonDownUntil = Date.now() + 5 * 60e3;
  }
  if (!found) {
    const wait = nominatimAt + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    nominatimAt = Date.now();
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=6&accept-language=en&countrycodes=sg,my&q=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error();
      found = (await r.json()).map((x) => {
        const p = x.address || {};
        return { name: x.name, number: p.house_number, street: p.road, town: p.city || p.town || p.village || p.suburb, postcode: p.postcode, country: p.country,
          lat: Number(x.lat), lng: Number(x.lon) };
      });
    } catch { throw new Error(NOT_AVAILABLE); }
  }
  return found.filter((p) => /^(singapore|malaysia)$/i.test(p.country || '') && (!code || p.name === code || p.postcode === code)).map((p) => {
    const street = [p.number, p.street].filter(Boolean).join(' ');
    const parts = [...new Set([p.name, street, p.town, p.postcode, p.country].filter(Boolean))];
    return { name: parts[0] || q, address: parts.join(', '), lat: p.lat, lng: p.lng, number: p.number, street: p.street, postcode: p.postcode, town: p.town, country: p.country };
  }).filter((a, i, all) => all.findIndex((b) => b.address === a.address) === i).slice(0, 6); // same address twice is one choice
}

let searchSeq = 0;
let searchFor = ''; // the words being looked up now
let enterFor = ''; // Enter was pressed for these words: open the first result once it is here
const runSearch = async () => {
  const q = $('q').value.trim();
  if (q && q === searchFor) return; // already looking these up
  const mine = ++searchSeq;
  searchFor = q;
  if (q.length < 2) return closeResults();
  // A mall or MRT station name finds it: its halal spots share its postal code.
  const malls = state.aiming ? [] : [...new Map(spotCodes(q).map((x) => [`${x.name}|${x.town || ''}`, x])).values()].slice(0, 4);
  // A town or its short form ("AMK", "WDL"): show the area, and search places and addresses by its full name.
  const { towns, exact } = state.aiming ? { towns: [], exact: null } : townsFor(q);
  const words = exact ? exact.name : q;
  const ft = { ...foodTerms(exact ? '' : q), q: words };
  const here = centre() || map.getCenter();
  const [spots, addr, ...inMalls] = await Promise.allSettled([
    state.aiming ? [] : rpc('search_food', { q: words, terms: ft.terms, kinds: ft.kinds, lat: here.lat, lng: here.lng }),
    findAddresses(words, map.getCenter()),
    ...malls.map((x) => (x.code ? rpc('search_places', { q: x.code }) : [{ lat: x.lat, lng: x.lng }]))
  ]);
  if (mine !== searchSeq) return;
  const places = spots.value || [];
  const found = addr.value || [];
  const result = (icon, title, sub, fn) => h('button', { class: 'result', type: 'button', onclick: fn }, icon, h('span', null, h('b', null, title), h('small', null, typeof sub === 'string' ? noBreak(sub) : sub)));
  const kids = [];
  if (ft.cat && !state.aiming) kids.push(h('h3', null, 'Food'), result(h('span', { 'aria-hidden': 'true' }, ft.cat.icon), `${ft.cat.label}: every spot within 2 km`,
    centre() ? `Around ${state.spot ? state.spot.label : 'you'}, on the map` : 'Around the middle of the map', () => showMatch(ft)));
  if (towns.length) kids.push(h('h3', null, 'Areas'), ...towns.slice(0, 3).map((x) => result(h('span', { 'aria-hidden': 'true' }, '📍'), x.name,
    'Halal food within 2 km of this area', () => pickAddress({ lat: x.lat, lng: x.lng, name: x.name }, 15))));
  const mallHits = malls.map((x, i) => ({ ...x, at: (inMalls[i].value || [])[0] })).filter((m) => m.at);
  if (mallHits.length) kids.push(h('h3', null, 'Malls and MRT stations'), ...mallHits.map((m) => result(h('span', { 'aria-hidden': 'true' }, m.icon), m.name,
    m.icon === '🚇' ? 'Halal food around this station' : m.town ? `${m.town}, Malaysia` : 'Halal food in and around this mall', () => pickAddress({ lat: m.at.lat, lng: m.at.lng, name: m.name }))));
  const near = map.getCenter();
  const myPray = state.aiming || q.length < 3 ? [] : await myPrayerSpots(q, near).catch(() => []);
  if (mine !== searchSeq) return;
  const d2 = (x) => (x.lat - near.lat) ** 2 + (x.lng - near.lng) ** 2;
  const pray = state.aiming ? [] : [...prayerSpots(q, near), ...myPray].filter((x) => state.filter[x.kind]).sort((x, y) => d2(x) - d2(y)).slice(0, 4);
  const prayWord = !state.aiming && /^(mosques?|masjids?|musoll?ah?s?|musalla|surau|prayer( room)?s?|pray|solat|places? to pray)$/i.test(q.trim());
  if (pray.length || prayWord) kids.push(h('h3', null, 'Places to pray'));
  if (prayWord) kids.push(result(h('span', { 'aria-hidden': 'true' }, '📋'), 'See all places to pray near here', 'Nearest first, with walking time', () => { resetSearch(); prayerList(); }));
  if (pray.length) kids.push(...pray.map((x) => result(h('span', { 'aria-hidden': 'true', icon: prayIcon(x) === MAT ? MAT : undefined }, x.kind === 'mosque' ? '🕌' : null), x.name, x.address || `${x.kind === 'mosque' ? 'Masjid' : 'Surau'} · ${x.where || 'Malaysia'}`, () => openPrayer(x))));
  if (places.length) kids.push(h('h3', null, 'Halal spots'), ...places.map((p) => result(h('span', null, iconOf(p)), p.name, [centre() && far(metres(p)), spotOf(p)?.name, levelName(p.level), p.address].filter(Boolean).join(' · '), () => { resetSearch(); go(p.id); })));
  // A postcode: offer the 2 km circle around it, first.
  const pc = state.aiming ? null : postcodeIn(q);
  const inCountry = (a) => (pc.country === 'sg' ? /Singapore/ : /Malaysia/).test(a.address);
  const pcAt = pc && found.find((a) => a.address.includes(pc.code) && inCountry(a));
  // A bare postcode: only addresses in that country (80000 is also a postcode in Vietnam, France and more).
  if (pc && /^\d+$/.test(q.trim())) found.splice(0, found.length, ...found.filter(inCountry));
  if (pcAt) kids.unshift(h('h3', null, 'Postcode'), result(h('span', { 'aria-hidden': 'true' }, '📍'), `Halal food within 2 km of ${pc.code}`,
    pcAt.address.replace(new RegExp(`\\b${pc.code}\\b,? ?`), '').replace(/^,\s*|,\s*$/g, '') || (pc.country === 'sg' ? 'Singapore' : 'Malaysia'),
    () => nearSpot({ lat: pcAt.lat, lng: pcAt.lng, label: pc.code }, { ask: true })));
  // A typed address goes straight to the map with its 2 km list. First in line when it is clearly an address, or when nothing else matches.
  const best = found.best;
  const like = addressLike(q);
  const bare = pc && !like; // just a postcode, maybe with its town: the Postcode row above is the one
  const first = like === 'full' || (like && best?.exact) || !kids.length;
  if (best && !state.aiming && !bare) {
    const go = result(h('span', { 'aria-hidden': 'true' }, '📍'), `Go to ${best.label}`, `Halal food within 2 km${best.at.town ? ` · ${best.at.town}` : ''}`, () => goAddress(best));
    if (first) kids.unshift(go); else kids.push(h('h3', null, 'Address'), go);
  }
  const others = found.filter((a) => state.aiming || bare || a !== best?.at);
  const weak = !state.aiming && !bare && !best;
  if (weak && like) kids.unshift(h('p', null, addr.status === 'rejected' ? NOT_AVAILABLE : "We couldn't find that address. Check the spelling, or try the postal code."));
  if (others.length) kids.push(h('h3', null, best && !state.aiming && !bare ? 'Other addresses' : 'Addresses'), ...others.map((a) => {
    const row = result(h('span', { icon: I.pin }), a.name, a.address, () => pickAddress(a));
    if (weak) row.classList.add('weak');
    return row;
  }));
  if (!kids.length || (weak && like && !others.length)) {
    if (!kids.length) kids.push(h('p', null, addr.status === 'rejected' ? NOT_AVAILABLE : state.aiming ? 'Nothing found. Try a street name or postal code.' : "We couldn't find that. Check the spelling, or try a street name or postal code."));
    if (!state.aiming) {
      const mid = result(h('span', { 'aria-hidden': 'true' }, '🗺️'), 'Use the middle of the map', 'Halal food within 2 km of it', () => { const c = map.getCenter(); nearSpot({ lat: c.lat, lng: c.lng, label: 'the map centre' }, { list: true }); });
      mid.classList.add('weak');
      kids.push(mid);
    }
  }
  searchFor = '';
  $('results').replaceChildren(...kids);
  $('results').hidden = false;
  $('results').dataset.q = q;
  if (enterFor === q) openFirst();
};
const search = debounce(runSearch, 350);
/** Enter: the first result, as soon as there is one. Weak guesses are only shown, never opened by themselves. */
function openFirst() {
  enterFor = '';
  $('results').querySelector('.result:not(.weak)')?.click();
}
function enterSearch() {
  const q = $('q').value.trim();
  if (q.length < 2) return;
  if (!$('results').hidden && $('results').dataset.q === q && !searchFor) return openFirst();
  enterFor = q;
  $('results').replaceChildren(h('p', null, 'Searching…'));
  $('results').hidden = false;
  runSearch();
}
function resetSearch() { searchSeq++; searchFor = enterFor = ''; $('q').value = ''; $('q-clear').hidden = true; closeResults(); $('q').blur(); }
/** A place picked in search: while pinning it moves the pin; otherwise it is "near me" around that place (circle, list, pop-up). */
function pickAddress(a) {
  resetSearch();
  if (state.aiming) aimAt(a);
  else nearSpot({ lat: a.lat, lng: a.lng, label: a.name || 'this place' }, a.address ? { list: true } : { ask: true });
}
/** A typed address: its pin, the 2 km circle and the list, and a word when it is only the closest thing found. */
function goAddress(b) {
  nearSpot({ lat: b.at.lat, lng: b.at.lng, label: b.label }, { list: true });
  if (!b.exact) toast(b.number ? `Showing ${b.label}. We couldn't find the exact number.` : `Showing ${b.label}, the closest we found.`, 6000);
}

/** Halal spots within 2 km of a searched postcode: like Near me, but around that spot instead of the person. */
function nearSpot(a, { ask = false, list = false } = {}) {
  resetSearch();
  state.spot = { lat: a.lat, lng: a.lng, label: a.label };
  state.mode = 'near';
  state.sort = 'near';
  $('near').setAttribute('aria-pressed', 'false');
  if (state.found) state.found.remove();
  state.found = L.circleMarker([a.lat, a.lng], { radius: 9, color: '#fff', weight: 3, fillColor: '#db2c49', fillOpacity: 1, interactive: false }).addTo(map);
  if (ring) ring.setLatLng(state.spot);
  else ring = L.circle(state.spot, { radius: RADIUS, color: '#0b7f52', weight: 2, dashArray: '6 8', fillColor: '#0b7f52', fillOpacity: 0.05, interactive: false }).addTo(map);
  map.fitBounds(ring.getBounds(), { paddingTopLeft: [10, 120], paddingBottomRight: [10, 90], animate: !list });
  if (list) { if (state.view === 'place') leaveHash(); focusOn(a.lat, a.lng, map.getZoom()); } // the pin shows above the list
  load().then(() => {
    if (list) { state.sort = 'near'; renderList(); snap('half'); return; }
    if (wide() || state.view === 'list') renderList();
    if (ask && !state.aiming && !store.get('moodOff')) askMood();
  });
  prayerTimesSoon();
}

// ---------- filters, sheet, boot ----------
// What the map shows. Food ticks add up: all on is every spot, one on is just that kind, none on hides food.
const FILTER_DEFAULT = { certified: true, muslim: true, friendly: true, fav: false, group: false, mosque: true, musollah: true, where: '' };
const FUNNEL = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8.5V19l-4 2v-7.5z"/></svg>';
state.filter = { ...FILTER_DEFAULT };
function foodKind() {
  return ['certified', 'muslim', 'friendly'].filter((k) => state.filter[k]).join(',') || null;
}
const filtersChanged = () => Object.keys(FILTER_DEFAULT).filter((k) => state.filter[k] !== FILTER_DEFAULT[k]).length;
function paintFilters() {
  const n = filtersChanged();
  $('f-all').setAttribute('aria-pressed', String(n === 0));
  $('f-open').setAttribute('aria-pressed', String(n > 0));
  $('f-badge').textContent = n || '';
  $('f-badge').hidden = !n;
  for (const box of $('filter-menu').querySelectorAll('input')) box.checked = !!state.filter[box.name];
  const where = $('f-where');
  if (where) where.value = state.filter.where || '';
  const mood = $('f-mood');
  if (mood) mood.checked = !store.get('moodOff');
  const group = $('f-group');
  if (group) {
    group.hidden = !state.group;
    group.querySelector('.f-name').textContent = state.group?.name || '';
  }
  const match = $('f-match');
  if (match) { match.hidden = !state.match; match.textContent = state.match ? `${state.match.icon} ${state.match.label} ✕` : ''; }
  showPrayer();
}
/** Turn one filter on or off. Favourites needs an account, so it asks to sign in first. */
function setFilter(k, on) {
  if (k === 'fav' && on && !(account.user && account.profile)) { paintFilters(); closeFilterMenu(); needLogin(() => setFilter('fav', true)); return; }
  state.filter[k] = on;
  if (on && k === 'group') state.filter.fav = false; // the group is part of the favourites: one or the other
  if (on && k === 'fav') state.filter.group = false;
  paintFilters();
  if (k === 'mosque' || k === 'musollah') return;
  load().then(() => { if ((k === 'fav' || k === 'group') && on) fitFavourites(); });
}
function resetFilters() { state.filter = { ...FILTER_DEFAULT }; state.match = null; paintFilters(); load(); }
/** Stop showing just one food search's spots. */
function clearMatch() { state.match = null; paintFilters(); load(); }
/** "See all noodle spots within 2 km": around the person (or the searched spot), or else the middle of the map. */
async function showMatch(ft) {
  resetSearch();
  const c = centre() || map.getCenter();
  try {
    const hits = await rpc('search_food', { q: ft.q, terms: ft.terms, kinds: ft.kinds, lat: c.lat, lng: c.lng, radius: RADIUS, lim: 200 });
    state.match = { label: ft.cat.label, icon: ft.cat.icon, ids: new Set(hits.map((p) => p.id)) };
    if (!centre()) return nearSpot({ lat: c.lat, lng: c.lng, label: 'the map centre' });
    paintFilters();
    await load();
    renderList();
  } catch (e) { toast(e.message); }
}
function openFilterMenu() {
  closePrayerCard();
  $('filter-menu').hidden = false;
  $('f-open').setAttribute('aria-expanded', 'true');
  $('filter-menu').querySelector('input')?.focus();
}
function closeFilterMenu() {
  if ($('filter-menu').hidden) return;
  $('filter-menu').hidden = true;
  $('f-open').setAttribute('aria-expanded', 'false');
}
function buildFilters() {
  const dot = (color) => h('i', { class: 'dot', style: { background: color } });
  const row = (k, icon, label) => h('label', { class: 'f-row' },
    h('span', { class: 'f-icon', 'aria-hidden': 'true' }, icon), h('span', null, label),
    h('input', { type: 'checkbox', name: k, onchange: (e) => setFilter(k, e.target.checked) }));
  const mat = h('span', { class: 'mat' }); mat.innerHTML = MAT;
  const menu = h('div', { id: 'filter-menu', role: 'dialog', 'aria-label': 'Filter the map', hidden: true },
    h('p', { class: 'f-head' }, 'Food'),
    row('certified', dot('var(--leaf)'), 'Halal certified'),
    row('muslim', dot('var(--mango)'), 'Muslim-owned'),
    row('friendly', dot('var(--wine)'), h('span', null, 'Muslim-friendly ', h('small', null, '(some sell alcohol)'))),
    row('fav', h('i', { class: 'heart' }, '♥'), 'Favourites'),
    h('label', { id: 'f-group', class: 'f-row', hidden: true }, h('span', { class: 'f-icon', 'aria-hidden': 'true' }, '📁'), h('span', { class: 'f-name' }),
      h('input', { type: 'checkbox', name: 'group', onchange: (e) => setFilter('group', e.target.checked) })),
    h('p', { class: 'f-head' }, 'Where'),
    h('label', { class: 'f-row f-where' }, h('span', { class: 'f-icon', 'aria-hidden': 'true' }, '📍'), h('span', { class: 'sr-only' }, 'Kind of place'),
      h('select', { id: 'f-where', onchange: (e) => setFilter('where', e.target.value) },
        h('option', { value: '' }, 'Anywhere'), KIND_GROUPS.map(([name, keys]) => h('optgroup', { label: name }, keys.map((k) => h('option', { value: k }, `${kindOf(k)[2]} ${kindOf(k)[1]}`)))))),
    h('label', { class: 'f-row' }, h('span', { class: 'f-icon', 'aria-hidden': 'true' }, '🤔'), h('span', null, 'Ask what I feel like on Near me'),
      h('input', { type: 'checkbox', id: 'f-mood', onchange: (e) => store.set('moodOff', !e.target.checked) })),
    h('p', { class: 'f-head' }, 'Places to pray'),
    row('mosque', '🕌', 'Mosques'),
    row('musollah', mat, 'Musollahs'),
    h('button', { class: 'btn soft wide f-praylist', type: 'button', onclick: () => prayerList() }, '📋 See the list, nearest first'),
    h('div', { class: 'f-foot' },
      h('button', { class: 'btn', type: 'button', onclick: () => { resetFilters(); } }, 'Reset'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => { closeFilterMenu(); $('f-open').focus(); } }, 'Done')));
  const open = h('button', { id: 'f-open', class: 'chip', type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-controls': 'filter-menu',
    onclick: (e) => { e.stopPropagation(); $('filter-menu').hidden ? openFilterMenu() : closeFilterMenu(); } },
  h('span', { icon: FUNNEL }), 'Filter', h('b', { id: 'f-badge', class: 'f-badge', hidden: true }));
  const match = h('button', { id: 'f-match', class: 'chip', type: 'button', 'aria-pressed': 'true', hidden: true, title: 'Show every spot again', onclick: clearMatch });
  $('filters').append(h('button', { id: 'f-all', class: 'chip', type: 'button', onclick: () => { closeFilterMenu(); resetFilters(); } }, 'All'), open, match);
  $('filters').after(menu);
  document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !menu.contains(e.target) && !$('f-open').contains(e.target)) closeFilterMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { closeFilterMenu(); $('f-open').focus(); } });
  paintFilters();
}
/** Show only the signed-in person's favourites (on), or everything again (off). Asks them to sign in first if needed. */
function showFavourites(on) { setFilter('fav', on); }
function fitFavourites() {
  const ps = state.filter.fav || state.filter.group ? state.places : [];
  if (ps.length === 1) map.setView([ps[0].lat, ps[0].lng], 17);
  else if (ps.length > 1) map.fitBounds(L.latLngBounds(ps.map((p) => [p.lat, p.lng])), { paddingTopLeft: [50, 130], paddingBottomRight: [50, 160], maxZoom: 17 });
}

function buildDock() {
  const btn = (id, label, icon, fn, cls = '') => h('button', { id, class: `dock-btn ${cls}`, type: 'button', onclick: fn }, h('span', { icon }), h('small', null, label));
  $('dock').append(
    btn('near', 'Near me', I.near, async () => {
      if (state.aiming) return;
      closeResults();
      if (await locState() !== 'denied') return nearMe();
      state.locOff = true;
      paintLoc();
      // Location is blocked, but they picked a place: "near me" means near that place.
      if (state.spot && !store.get('moodOff')) {
        state.mode = 'near';
        if (ring) map.fitBounds(ring.getBounds(), { paddingTopLeft: [10, 120], paddingBottomRight: [10, 90] });
        await load();
        askMood();
      } else locCard('help');
    }),
    btn('list-btn', 'List', I.list, () => { if (state.aiming) stopAim(); leaveHash(); renderList(); }),
    btn('pin-btn', 'Pin it', I.pin, () => { if (!state.aiming && state.view !== 'form') startPin(); }, 'big'),
    btn('posts-btn', 'Moments', I.pen, postsView),
    btn('me', 'Log in', I.user, meView));
}
function showAccount() {
  const me = $('me');
  me.querySelector('small').textContent = account.user ? 'Me' : 'Log in';
  me.classList.toggle('in', !!account.user);
  // Their avatar on the Me button, once they chose one.
  const ico = me.querySelector('span');
  const pr = account.user && account.profile;
  if (!ico.dataset.svg) ico.dataset.svg = ico.innerHTML;
  if (pr?.avatar) { ico.className = 'dock-av'; ico.style.background = COLOURS[pr.colour] || COLOURS.leaf; ico.textContent = pr.avatar; }
  else if (ico.className === 'dock-av') { ico.className = ''; ico.style.background = ''; ico.innerHTML = ico.dataset.svg; }
  applyStrict();
}
/** A round avatar: their emoji on their colour, or the first letter of their name. who: { avatar, colour, name }. */
function avatarEl(who, cls = 'mini-av') {
  return h('span', { class: cls, 'aria-hidden': 'true', style: { background: COLOURS[who?.colour] || COLOURS.leaf } },
    who?.avatar || (who?.name || '?').trim().charAt(0).toUpperCase());
}
/** "Certified only" people start with the Muslim-owned-only and Muslim-friendly places hidden. Once per sign-in, or right away when changed. */
let strictDone = null;
function applyStrict(now = false) {
  const pr = account.user && account.profile;
  const key = pr ? `${account.user.id}:${pr.strict}` : null;
  if (!pr || (!now && strictDone === key)) return;
  strictDone = key;
  const on = pr.strict !== 'certified';
  FILTER_DEFAULT.muslim = FILTER_DEFAULT.friendly = on;
  if (state.filter.muslim !== on || state.filter.friendly !== on) { state.filter.muslim = state.filter.friendly = on; paintFilters(); load(); }
}
function applyPrayerSetting() { document.body.classList.toggle('no-prayer', !!store.get('prayerOff')); }

/**
 * Slides the card like Google Maps: it follows the finger, then glides to 75%, 90% or closed. The handle and title
 * always drag it. The content drags it too when it cannot scroll that way: down from its top, or up while at 75%.
 */
function dragSheet() {
  const sheet = $('sheet');
  let d = null; // the drag: where it started, the stops, the last few positions
  /** The heights the style sheet gives each stop, so the two can never disagree. */
  const stopsNow = () => {
    const { snap: was } = sheet.dataset, h = sheet.style.height;
    const stops = { closed: 0 };
    sheet.classList.add('drag');
    sheet.style.height = '';
    for (const k of ['half', 'full']) { sheet.dataset.snap = k; stops[k] = sheet.offsetHeight; }
    sheet.dataset.snap = was;
    sheet.style.height = h;
    return stops;
  };
  const begin = (y) => {
    const h = sheet.offsetHeight;
    d = { ...d, on: true, y, h, stops: stopsNow(), path: [{ y, t: performance.now() }] };
    sheet.style.height = `${h}px`;
  };
  const move = (y) => {
    const h = d.h + d.y - y;
    sheet.style.height = `${Math.max(40, Math.min(d.stops.full, h))}px`;
    // Past the top stop, the rest of the swipe scrolls the content.
    if (d.scroll && h > d.stops.full) d.scroll.scrollTop = h - d.stops.full;
    const now = performance.now();
    d.path = [...d.path.filter((x) => now - x.t < 120), { y, t: now }];
  };
  const finish = (cancelled) => {
    const g = d;
    d = null;
    if (!g?.on) return;
    sheet.classList.remove('drag');
    // The click that follows a drag is not a tap on whatever was under the finger.
    sheet.dataset.dragged = '1';
    setTimeout(() => delete sheet.dataset.dragged, 50);
    const h = sheet.offsetHeight, now = performance.now();
    const recent = g.path.filter((x) => now - x.t < 120);
    const [first, last] = [recent[0], recent.at(-1)];
    const speed = !cancelled && first && last.t > first.t ? (first.y - last.y) / (last.t - first.t) : 0; // px a millisecond, up is +
    const names = ['closed', 'half', 'full'];
    let to = names.reduce((x, y) => (Math.abs(g.stops[x] - h) <= Math.abs(g.stops[y] - h) ? x : y));
    if (speed > 0.4) to = names.find((k) => g.stops[k] > h) || 'full';
    if (speed < -0.4) to = names.findLast((k) => g.stops[k] < h) || 'closed';
    // A form or settings being filled in stops at 75%: only ✕ closes it, so nothing typed is lost.
    if (to === 'closed' && (cancelled || state.view === 'form' || $('panel').querySelector('form, textarea, input:not([type=file], [type=search])'))) to = 'half';
    if (to === 'closed') closeSheet(); else snap(to);
  };

  // The handle and the title: finger or mouse.
  sheet.addEventListener('pointerdown', (e) => {
    if (e.button || !e.isPrimary || !e.target.closest('#grip, .head') || e.target.closest('input')) return;
    d = { startY: e.clientY, id: e.pointerId };
  });
  addEventListener('pointermove', (e) => {
    if (!d || d.id !== e.pointerId) return;
    if (!d.on) { if (Math.abs(e.clientY - d.startY) < 6) return; begin(d.startY); }
    move(e.clientY);
  });
  addEventListener('pointerup', (e) => { if (d?.id === e.pointerId) finish(); });
  sheet.addEventListener('dragstart', (e) => { if (d) e.preventDefault(); }); // a selection or picture under the mouse
  addEventListener('pointercancel', (e) => { if (d?.id === e.pointerId) finish(true); });

  // The content: touch only, and only when it takes over from scrolling.
  let t = null;
  sheet.addEventListener('touchstart', (e) => {
    if (t && d?.on) finish(true); // a second finger
    const scroll = e.target.closest('.scroll');
    t = e.touches.length === 1 && scroll && !e.target.closest('input, textarea, select') ? { x: e.touches[0].clientX, y: e.touches[0].clientY, scroll } : null;
  }, { passive: true });
  sheet.addEventListener('touchmove', (e) => {
    if (!t) return;
    const { clientX: x, clientY: y } = e.touches[0];
    if (!d?.on) {
      const dx = x - t.x, dy = y - t.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 4) return;
      const ours = e.cancelable && Math.abs(dy) > Math.abs(dx) && (dy > 0 ? t.scroll.scrollTop <= 0 : sheet.dataset.snap === 'half');
      if (!ours) { t = null; return; }
      d = { scroll: t.scroll };
      begin(t.y);
    }
    if (e.cancelable) e.preventDefault();
    move(y);
  }, { passive: false });
  const lift = (cancelled) => () => { if (t && d?.on) finish(cancelled); t = null; };
  sheet.addEventListener('touchend', lift(false));
  sheet.addEventListener('touchcancel', lift(true));

  sheet.addEventListener('click', (e) => { if (sheet.dataset.dragged) { e.preventDefault(); e.stopPropagation(); } }, true);
  $('grip').addEventListener('click', () => snap(sheet.dataset.snap === 'full' ? 'half' : 'full'));
}

function route() {
  if (deleteRoute() || reportRoute()) return;
  const id = hashId();
  if (id) openPlace(id);
  else if (state.view === 'place') closeSheet();
}

async function boot() {
  if (!cfg.supabaseUrl) {
    document.body.append(h('p', { class: 'setup' }, 'This copy is not connected to a database yet. See DEPLOY.md.'));
    return;
  }
  $('q-clear').innerHTML = I.x;
  buildFilters();
  buildDock();
  startMap();
  startPrayerTimes();
  applyPrayerSetting();
  dragSheet();
  snap('closed');
  onAccount(() => {
    showAccount();
    if (account.user && account.profile) askTester();
    // Signed out while showing favourites: there are none to show, so go back to everything.
    if (!account.user) {
      const was = state.filter.fav || state.filter.group;
      state.group = null;
      state.filter.fav = state.filter.group = false;
      paintFilters();
      if (was) load();
    }
    const again = () => { if (state.view === 'place' && state.current) openPlace(state.current.id, { quiet: true }); };
    if (account.user && account.profile) myFavourites().catch(() => {}).then(again); // first the group's name, for Filter and the place card
    else again();
  });
  accountReady = startAccount().catch(() => {});
  rpc('get_settings').then((s) => { state.settings = s; }).catch(() => {});

  $('count').onclick = () => { leaveHash(); renderList(); };
  $('placer-cancel').onclick = () => { stopAim(); if (state.flagDraft) { renderFlagLocation(); return; } state.draft = null; closeSheet(); };
  $('placer-ok').onclick = aimDone;
  $('placer-q').addEventListener('input', placerType);
  $('placer-q').addEventListener('focus', () => setTimeout(() => $('placer').scrollIntoView({ block: 'nearest' }), 300));
  $('placer-find').addEventListener('submit', (e) => { e.preventDefault(); placerSearch(true); });
  $('q').addEventListener('input', () => { $('q-clear').hidden = !$('q').value; enterFor = ''; search(); });
  $('q').addEventListener('focus', () => { if ($('q').value.trim().length > 1) search(); });
  $('q').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') resetSearch();
    if (e.key === 'Enter') { e.preventDefault(); enterSearch(); }
  });
  $('q-clear').onclick = () => { resetSearch(); $('q').focus(); };
  addEventListener('hashchange', route);

  if (wide()) renderList();
  $('loc-hint').onclick = () => locCard('help');
  // Where they are: allowed already, the map opens on "halal near me". Never asked, a card says why before
  // the phone asks (once). Blocked, a small "Location off" pill offers a place instead.
  const loc = await locState();
  if (loc === 'denied') { state.locOff = true; load(); }
  else if (loc !== 'granted' && !store.get('locAsked')) { store.set('locAsked', true); load(); locCard('ask'); }
  else await nearMe({ quiet: true });
  askHowItWas();
  if (!deleteRoute() && !reportRoute() && hashId()) openPlace(hashId());
}
boot();

// Lets the phone show a friendly page when there's no internet (also needed for the Play Store app).
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
