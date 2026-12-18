/* global L, maplibregl */
import { cfg, $, I, h, toast, debounce, store, rpc, account, onAccount, startAccount, refreshAccount, logout, needLogin, openAuth } from './core.js';
import { TYPES, CERT_BODIES, levelName, navLinks, badgeText, spotOf, spotCodes, townsFor, MUIS_URL, inSingapore, addressTries, formatPost, PRAYER, prayerSpots, postcodeIn } from './shared.js';

const RADIUS = 2000;
const state = {
  filter: null, sort: 'near', mode: 'near', places: [], markers: new Map(), view: 'none', current: null,
  here: null, openPanels: new Set(), settings: { confirmAt: 5, closeAt: 5 }, aiming: false, draft: null, flagDraft: null, aimAddress: '', lockAddress: false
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
const look = (p) => (p.certified && p.muslimOwned ? 'both' : p.certified ? 'certified' : 'muslim');
// Colour by status: purple while something is flagged, green once confirmed, grey while new.
const shade = (p) => (p.flagged ? 'flagged' : p.status === 'confirmed' ? 'ok' : 'new');
const iconOf = (p) => TYPES[p.type]?.icon || '🍽️';
const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>';
const levelShort = (n) => (n < 0 ? `B${-n}` : n === 0 ? 'G' : String(n));
// The middle of the 2 km circle: a searched postcode (state.spot) or else the person's own location.
const centre = () => state.spot || state.here;
const fromWhere = () => (state.spot ? state.spot.label : 'you');
const metres = (p) => (centre() ? L.latLng(p.lat, p.lng).distanceTo(centre()) : null);
const far = (m) => (m === null ? '' : m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(m < 9500 ? 1 : 0)} km`);
const wide = () => matchMedia('(min-width: 860px)').matches;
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
const head = (title, sub, { back, action } = {}) => h('div', { class: 'head' },
  back && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Back', icon: I.back, style: { 'margin-left': '-10px' }, onclick: back }),
  h('h1', null, title, sub && h('small', null, sub)), action);
const close = () => h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', icon: I.x, onclick: closeSheet });
function closeSheet() { clearFlagSpot(); leaveHash(); state.view = 'none'; state.current = null; state.openPanels = new Set(); mark(); if (wide()) renderList(); else snap('closed'); }

/** Move the map so a spot sits in the part the sheet does not cover. */
function focusOn(lat, lng, zoom = Math.max(map.getZoom(), 17)) {
  const dy = wide() ? 0 : innerHeight * 0.22;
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
      // The ring is split by share: green confirmed, grey new, purple flagged.
      const n = { ok: 0, new: 0, flagged: 0 };
      let favs = 0;
      for (const m of c.getAllChildMarkers()) { n[m.shade] = (n[m.shade] || 0) + 1; if (m.fav) favs++; }
      const total = c.getChildCount();
      const a = (n.ok / total) * 100;
      const b = a + (n.new / total) * 100;
      const ring = `conic-gradient(var(--leaf) 0 ${a}%, var(--stone) ${a}% ${b}%, var(--grape) ${b}% 100%)`;
      const label = `${total} places: ${[n.ok && `${n.ok} confirmed`, n.new && `${n.new} new`, n.flagged && `${n.flagged} flagged`, favs && `${favs} favourite${favs > 1 ? 's' : ''}`].filter(Boolean).join(', ')}`;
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
let pendingPrayer = null; // a Malaysian place picked in search, opened once its square has loaded
function prayerCard(x) {
  const to = navLinks(x);
  const label = x.kind === 'mosque' ? (x.my ? 'Masjid' : 'Mosque') : x.my ? 'Surau / musolla' : 'Musollah (prayer room)';
  return h('div', { class: 'pray-card' },
    h('b', null, x.name),
    h('small', null, label),
    x.address ? h('p', null, x.address) : null,
    x.how ? h('p', null, x.how) : null,
    x.kind === 'musollah' && (!x.my || x.how) ? h('p', { class: 'pray-note' }, `Last checked ${x.my ? 'Dec 2026' : 'Sep 2024'}, it may have moved.`) : null,
    h('div', { class: 'pray-go' }, h('a', { href: to.google, target: '_blank', rel: 'noopener' }, 'Google Maps'), h('a', { href: to.waze, target: '_blank', rel: 'noopener' }, 'Waze')));
}
function prayerMarker(x) {
  return L.marker([x.lat, x.lng], {
    title: x.name, alt: x.name, zIndexOffset: -1000, keyboard: true,
    icon: L.divIcon({ className: '', iconSize: [34, 34], iconAnchor: [17, 17], html: `<div class="pray ${x.kind}" aria-hidden="true">${prayIcon(x)}</div>` })
  }).bindPopup(() => prayerCard(x), { maxWidth: 260 });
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
  map.on('moveend', () => showMalaysia().catch(() => {}));
  showPrayer();
  showMalaysia().catch(() => {});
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
  if (pendingPrayer) { const m = myShown.get(pendingPrayer); if (m) { pendingPrayer = null; m.openPopup(); } }
}
let myIndex = null;
/** Malaysian masjid and surau by name, for search (loaded on the first search). */
async function myPrayerSpots(q, near) {
  myIndex ||= fetch('/prayer-my/index.json').then((r) => r.json())
    .then((rows) => rows.map(([k, name, lat, lng, where]) => ({ kind: k === 'm' ? 'mosque' : 'musollah', name, address: '', where, lat, lng, my: true })));
  return prayerSpots(q, near, await myIndex);
}
function openPrayer(x) {
  resetSearch();
  map.setView([x.lat, x.lng], Math.max(map.getZoom(), 17));
  if (x.my) { pendingPrayer = prayKey(x); return; }
  setTimeout(() => prayerMarkers.get(prayKey(x))?.openPopup(), 300);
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
  const sel = h('select', { id: 'pt-zone', 'aria-label': 'Prayer time zone', onchange: (e) => { store.set('myZone', e.target.value || null); updatePrayerTimes(); } },
    h('option', { value: '' }, 'Nearest zone (automatic)'),
    ...states.map((s) => h('optgroup', { label: s }, ...pt.zones.filter((z) => z.state === s).map((z) => h('option', { value: z.code }, `${z.code}: ${z.areas}`)))));
  sel.value = now.picked ? now.zone.code : '';
  return h('label', { class: 'pt-zone' }, h('span', null, 'Zone'), sel);
}
function fillPrayerCard() {
  const now = ptNow;
  if (!now) return;
  const { next } = now;
  const { today } = next;
  const day = new Date(`${today.date}T12:00:00+08:00`).toLocaleDateString('en-SG', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Singapore' });
  const nowMin = pt.mod.sgNow().minutes;
  const toMin = (hm) => +hm.slice(0, 2) * 60 + +hm.slice(3);
  $('pray-card').replaceChildren(h('div', null,
    h('p', { class: 'f-head' }, 'Prayer times today'),
    h('p', { class: 'pt-day' }, day, ' · ', now.place),
    now.zone ? h('p', { class: 'pt-note pt-area' }, `${now.zone.code}: ${now.zone.areas}`) : null,
    h('ol', { class: 'pt-list' }, ...pt.mod.PRAYERS.map((p) => h('li', {
      class: [p === next.name && !next.tomorrow ? 'next' : '', toMin(today.times[p]) <= nowMin ? 'past' : '', p === 'Syuruk' ? 'sunrise' : ''].join(' ').trim() || null
    }, h('span', null, p === 'Syuruk' ? 'Syuruk (sunrise)' : p), h('b', null, today.times[p])))),
    next.tomorrow ? h('p', { class: 'pt-note' }, `Next: Subuh tomorrow at ${next.time}`) : null,
    today.estimated ? h('p', { class: 'pt-note' }, `Estimated: ${now.estimatedBy} has not published this date yet.`) : null,
    now.zone ? zonePicker(now) : null,
    h('p', { class: 'pt-note' }, `Source: ${now.source}.`),
    h('div', { class: 'f-foot' },
      h('button', { class: 'btn', type: 'button', onclick: prayNearHere }, '🕌 Places to pray near here'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => { closePrayerCard(); $('pray-now').focus(); } }, 'Done'))));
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
    } else if (state.filter.fav) {
      // Every favourite, not just the ones in view, so moving the map never hides one.
      places = account.user ? (await rpc('my_favourites')).places.filter((p) => p.status !== 'removed'
        && (kind === 'all' || (kind === 'certified' ? p.certified : p.muslimOwned))) : [];
    } else if (state.mode === 'near' && centre()) {
      places = await rpc('places_near', { lat: centre().lat, lng: centre().lng, radius: RADIUS, kind });
    } else {
      const b = map.getBounds();
      places = await rpc('places_in_box', { s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast(), kind });
    }
    if (mine !== seq) return;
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
    const sig = [shade(p), p.lat, p.lng, p.type, fav].join();
    const old = state.markers.get(p.id);
    if (old?.sig === sig) continue;
    if (old) cluster.removeLayer(old);
    const m = L.marker([p.lat, p.lng], {
      title: fav ? `${p.name}, favourite` : p.name, alt: p.name,
      // A favourite is a red heart, its tip on the spot; every other place is the usual teardrop pin.
      icon: fav
        ? L.divIcon({ className: '', iconSize: [44, 44], iconAnchor: [22, 40], html: `<div class="pin fav">${HEART}<span>${iconOf(p)}</span></div>` })
        : L.divIcon({ className: '', iconSize: [40, 48], iconAnchor: [20, 48], html: `<div class="pin ${shade(p)}"><span>${iconOf(p)}</span></div>` })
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
  $('count').textContent = !foodKind() ? 'Food spots hidden: open Filter to show them'
    : state.filter.fav
    ? (n ? `${n} ${n === 1 ? 'favourite' : 'favourites'}` : 'No favourites yet: tap ♥ on a place')
    : state.mode === 'near' && centre()
    ? (n ? `${n >= 500 ? '500+' : n} halal ${n === 1 ? 'spot' : 'spots'} within 2 km${state.spot ? ` of ${state.spot.label}` : ''}` : `No spots within 2 km${state.spot ? ` of ${state.spot.label}` : ''} yet`)
    : n >= 500 ? '500+ halal spots here, zoom in to see more' : `${n} halal ${n === 1 ? 'spot' : 'spots'} here`;
  $('count').hidden = state.aiming;
}

/** "Halal near me": find the user, ring 2 km around them, and list what is inside. */
function nearMe({ quiet = false } = {}) {
  return new Promise((resolve) => {
    const failed = () => {
      $('near').classList.remove('busy');
      if (!quiet) toast('Turn on location to see halal food near you.');
      state.mode = 'area';
      $('near').setAttribute('aria-pressed', 'false');
      load();
      resolve(null);
    };
    if (!navigator.geolocation) return failed();
    $('near').classList.add('busy');
    navigator.geolocation.getCurrentPosition((pos) => {
      $('near').classList.remove('busy');
      state.here = L.latLng(pos.coords.latitude, pos.coords.longitude);
      state.spot = null;
      if (state.found) { state.found.remove(); state.found = null; }
      state.mode = 'near';
      $('near').setAttribute('aria-pressed', 'true');
      if (state.hereMarker) state.hereMarker.setLatLng(state.here);
      else state.hereMarker = L.marker(state.here, { interactive: false, keyboard: false, zIndexOffset: 1000, icon: L.divIcon({ className: '', html: '<div class="you"></div>', iconSize: [20, 20] }) }).addTo(map);
      if (ring) ring.setLatLng(state.here);
      else ring = L.circle(state.here, { radius: RADIUS, color: '#0b7f52', weight: 2, dashArray: '6 8', fillColor: '#0b7f52', fillOpacity: 0.05, interactive: false }).addTo(map);
      if (state.aiming) map.setView(state.here, 18);
      else map.fitBounds(ring.getBounds(), { paddingTopLeft: [10, 120], paddingBottomRight: [10, 90] });
      load();
      resolve(state.here);
    }, failed, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  });
}

// ---------- list ----------
function tags(p) {
  return h('div', { class: 'tags' }, badgeText(p).map((b) =>
    h('span', { class: `tag ${b.kind} ${b.sure ? '' : 'unsure'}` }, b.text, h('small', null, b.note))));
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
  const bits = [far(metres(p)), spotOf(p)?.name, levelName(p.level), p.unit].filter(Boolean).join(' · ');
  return h('button', { class: 'item', type: 'button', disabled: gone, onclick: () => (pick ? pick(p) : go(p.id)) },
    h('span', { class: `plate ${shade(p)}`, 'aria-hidden': 'true' }, iconOf(p)),
    h('span', { class: 'mid' },
      h('b', null, p.name, p.myFavourite && h('span', { class: 'fav-mark', 'aria-label': 'Favourite' }, ' ♥')),
      h('span', { class: 'sub' }, bits),
      h('span', { class: 'sub' }, gone ? (p.removedReason === 'closed' ? 'Shop closed' : p.removedReason === 'lapsed' ? 'No halal badge left' : p.removedReason === 'duplicate' ? 'Listed twice' : 'Removed')
        : `${[p.certified && 'Halal certified', p.muslimOwned && 'Muslim-owned'].filter(Boolean).join(', ')}${p.flagged ? ' · flag being checked' : p.status === 'confirmed' ? '' : ' · unconfirmed'}`)),
    !gone && loved(p) > 0 && h('span', { class: 'love', 'aria-label': `${p.worth.one} would come back, ${p.worth.two} say must try` },
      p.worth.two ? `👍👍 ${p.worth.two}` : `👍 ${p.worth.one}`));
}

function renderList() {
  const was = state.view === 'list' ? $('panel').querySelector('.scroll')?.scrollTop || 0 : 0;
  state.view = 'list';
  state.current = null;
  mark();
  const list = [...state.places];
  if (state.sort === 'near' && centre()) list.sort((a, b) => metres(a) - metres(b));
  else if (state.sort === 'loved') list.sort((a, b) => loved(b) - loved(a));
  else if (state.sort === 'new') list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const sortBtn = (id, label) => h('button', { type: 'button', 'aria-pressed': String(state.sort === id), onclick: () => { state.sort = id; renderList(); } }, label);
  const near = state.mode === 'near' && centre();
  const favs = state.filter.fav;
  // Same as the ♥ Favourites chip on the map: on shows only your favourites, off goes back to everything.
  const favBtn = h('button', { class: 'fav-seg', type: 'button', 'aria-pressed': String(favs), onclick: () => showFavourites(!favs) },
    h('span', { 'aria-hidden': 'true' }, '♥'), ' Favourites');
  const scroll = h('div', { class: 'scroll' },
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Sort and show' },
      list.length > 1 && [centre() && sortBtn('near', 'Nearest'), sortBtn('loved', 'Most loved'), sortBtn('new', 'Newest')], favBtn),
    list.length
      ? list.slice(0, 150).map(item)
      : !foodKind()
        ? h('div', { class: 'empty' }, h('div', { class: 'big', 'aria-hidden': 'true' }, '🍽️'),
          h('b', null, 'Food spots are hidden'),
          h('p', null, 'Halal certified and Muslim-owned are both off in Filter.'),
          h('button', { class: 'btn primary', type: 'button', onclick: () => { state.filter.certified = state.filter.muslim = true; paintFilters(); load(); } }, 'Show food spots'))
      : favs
        ? h('div', { class: 'empty' }, h('div', { class: 'big', 'aria-hidden': 'true' }, '♡'),
          h('b', null, 'No favourites yet'),
          h('p', null, 'Tap ♥ on a place to keep it here.'))
        : h('div', { class: 'empty' }, h('div', { class: 'big', 'aria-hidden': 'true' }, '🌴'),
          h('b', null, near ? 'Nothing pinned within 2 km yet' : 'No spots here yet'),
          h('p', null, 'Know a good halal place nearby? Pin it for everyone.'),
          h('button', { class: 'btn primary', type: 'button', icon: I.pin, onclick: startPin }, 'Pin a spot')));
  show(favs
    ? head(list.length ? count(list.length, 'favourite') : 'Favourites', 'saved by you', { action: !wide() && close() })
    : head(list.length ? `${count(list.length, 'halal spot')}` : 'HalalPinIt', near ? `within 2 km of ${fromWhere()}` : 'in this area', { action: !wide() && close() }), scroll);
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
    const [place, posts, flags] = await Promise.all([rpc('place_detail', { place_id: id }), rpc('posts_for_place', { place_id: id }),
      rpc('place_flags', { place_id: id }).catch(() => [])]);
    if (hashId() !== id || (quiet && state.view !== 'place')) return;
    renderPlace(place, posts, flags);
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
function hiddenPanel(p, key, { id, title, btnClass, btnLabel, icon, iconText, n = 0, body }) {
  const isOpen = () => state.openPanels.has(key);
  let panel;
  const set = (open, scroll) => {
    if (open) state.openPanels.add(key); else state.openPanels.delete(key);
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    if (open && scroll) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const btn = h('button', { class: `btn soft ${btnClass}`, type: 'button', 'aria-controls': id, 'aria-expanded': String(isOpen()),
    'aria-label': btnLabel, icon, onclick: () => set(!isOpen(), true) },
  iconText && h('span', { 'aria-hidden': 'true' }, iconText), n > 0 && h('b', { class: 'count', 'aria-hidden': 'true' }, String(n)));
  panel = h('section', { class: `panel ${key}`, id, hidden: !isOpen() },
    h('div', { class: 'panel-head' }, h('h2', { class: 'h2' }, title),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Close ${title.toLowerCase()}`, icon: I.x, onclick: () => set(false) })),
    [body].flat(Infinity));
  return [btn, panel];
}

function renderPlace(p, posts, flags = []) {
  const top = state.view === 'place' && state.current?.id === p.id ? $('panel').querySelector('.scroll')?.scrollTop : 0;
  if (state.current?.id !== p.id) state.openPanels = new Set(); // a new place starts with its panels hidden
  state.view = 'place';
  state.current = p;
  mark();
  const blogger = account.profile?.blogger;
  const claim = account.profile?.claims?.find((c) => c.placeId === p.id);

  const worthBtn = (level, label, n) => h('button', { class: 'worth', type: 'button', 'aria-pressed': String(p.myWorth === level),
    onclick: () => act(p, () => rpc('set_worth', { place_id: p.id, level: p.myWorth === level ? 0 : level })) },
  h('span', { class: 'big', 'aria-hidden': 'true' }, level === 2 ? '👍👍' : '👍'), h('span', null, label), h('b', null, String(n)));

  // Badges still waiting for confirmations.
  const pending = [];
  if (p.certified && !p.certifiedConfirmed) pending.push(claimRow(p, 'certified', 'It is halal certified', p.certBody && p.certBody !== 'Other' ? `By ${p.certBody}` : null));
  if (p.muslimOwned && !p.muslimConfirmed) pending.push(claimRow(p, 'muslim_owned', 'It is Muslim-owned'));

  const flagBtn = (label, hint, fn) => h('button', { class: 'claim flag-opt', type: 'button', onclick: () => needLogin(fn) },
    h('span', { class: 'tick', 'aria-hidden': 'true' }, '⚑'), h('span', { class: 'mid' }, h('b', null, label), hint && h('small', null, hint)));
  const [blogBtnEl, blogBox] = hiddenPanel(p, 'blog', {
    id: 'blog-box', title: 'From food bloggers', btnClass: 'blog', icon: I.pen, n: posts.length,
    btnLabel: posts.length ? `Food bloggers (${count(posts.length, 'post')})` : 'Food bloggers',
    body: [
      posts.length ? posts.map((x) => h('a', { class: x.image ? 'post has-img' : 'post', href: `/blog/${encodeURIComponent(x.slug)}` }, postThumb(x), h('b', null, x.title), h('small', null, `by ${x.penName}`), h('span', null, x.excerpt)))
        : h('p', { class: 'muted' }, 'No posts yet.'),
      blogger?.status !== 'rejected' && h('button', { class: 'btn soft wide', type: 'button', icon: I.pen, onclick: () => writeAbout(p) }, 'Write about this place')] });
  const [flagBtnEl, changes] = hiddenPanel(p, 'changes', {
    id: 'flag-box', title: 'Flag a problem', btnClass: 'flag', iconText: '⚑', n: flags.length,
    btnLabel: flags.length ? `Flag a problem (${count(flags.length, 'flag')} to check)` : 'Flag a problem',
    body: [
    flags.length > 0 && h('div', { class: 'to-check' }, h('p', { class: 'label' }, 'Flags to check'),
      h('p', { class: 'muted' }, 'Compare the old details with the new ones. Only answer what you know.'),
      flags.map((f) => flagCard(p, f))),
    h('p', { class: 'muted' }, 'Others check what you flag, and the map updates once enough people agree.'),
    h('p', { class: 'label' }, 'Wrong details'),
    flagBtn('The address or location is wrong', 'Or it moved. Move the pin, fix the address, level or unit', () => flagLocation(p)),
    flagBtn('The name is wrong', null, () => flagName(p)),
    flagBtn('Something else', 'Tell the admin team in your own words', () => flagOther(p)),
    h('p', { class: 'label' }, 'Halal status'),
    !p.certified && claimRow(p, 'certified', 'It is now halal certified'),
    !p.muslimOwned && claimRow(p, 'muslim_owned', 'It is now Muslim-owned'),
    h('p', { class: 'label' }, 'Not halal anymore'),
    p.certified && claimRow(p, 'lost_certified', 'It lost its halal certificate', 'No certificate any more'),
    p.muslimOwned && claimRow(p, 'lost_muslim_owned', 'It is no longer Muslim-owned'),
    claimRow(p, 'not_halal', 'It is not halal at all any more', 'Not certified and not Muslim-owned. Takes it off the map'),
    h('div', { class: 'closed' },
      h('p', null, 'Has it closed for good?'),
      h('div', { class: 'row' },
        h('button', { class: 'mini', type: 'button', 'aria-pressed': String(p.myClosed === 1), onclick: () => act(p, () => rpc('report_closed', { place_id: p.id, value: p.myClosed === 1 ? 0 : 1 })) }, 'It closed'),
        (p.closedNet > 0 || p.myClosed === -1) && h('button', { class: 'mini', type: 'button', 'aria-pressed': String(p.myClosed === -1), onclick: () => act(p, () => rpc('report_closed', { place_id: p.id, value: p.myClosed === -1 ? 0 : -1 })) }, 'Still open')))] });

  const owner = p.isOwner
    ? h('button', { class: 'btn soft wide', type: 'button', icon: I.shop, onclick: () => ownerForm(p) }, 'Update as the owner')
    : !p.hasOwner && (claim?.status === 'pending'
      ? h('p', { class: 'muted' }, 'Your owner claim is being checked.')
      : h('button', { class: 'link', type: 'button', onclick: () => needLogin(() => claimForm(p)) }, 'I own this place'));

  const scroll = h('div', { class: 'scroll' }, h('div', { class: 'place' },
    tags(p),
    muisCheck(p),
    p.ownerConfirmed && h('p', { class: 'muted' }, 'The owner confirmed this.'),
    h('div', { class: 'where' },
      h('div', { class: 'lvl' }, p.level < 0 ? 'Basement' : p.level === 0 ? 'Ground' : 'Level', h('b', null, levelShort(p.level))),
      h('p', null, spotOf(p) && h('b', { class: 'mall' }, `${spotOf(p).icon} ${spotOf(p).name}`), p.address, p.unit && h('small', null, `Unit ${p.unit}`), centre() && h('small', null, `${far(metres(p))} from ${fromWhere()}`))),
    h('div', { class: 'row actions' },
      h('button', { class: 'btn primary grow', type: 'button', icon: I.go, onclick: () => goThere(p) }, 'Go there'),
      h('button', { class: 'btn soft fav', type: 'button', 'aria-pressed': String(!!p.myFavourite),
        'aria-label': p.myFavourite ? 'Remove from favourites' : 'Add to favourites',
        onclick: () => act(p, async () => {
          const fresh = await rpc('set_favourite', { place_id: p.id, favourite: !p.myFavourite });
          toast(fresh.myFavourite ? 'Added to your favourites.' : 'Removed from your favourites.');
          return fresh;
        }) }, h('span', { 'aria-hidden': 'true' }, p.myFavourite ? '♥' : '♡')),
      blogBtnEl,
      flagBtnEl,
      h('button', { class: 'btn soft share', type: 'button', icon: I.share, 'aria-label': 'Share', onclick: () => share(p) }, h('span', { class: 'lbl' }, 'Share'))),
    store.get('navApp') && h('button', { class: 'link small', type: 'button', onclick: () => pickNav(p) }, 'Use a different map app'),
    p.note && h('p', { class: 'note' }, p.note),
    h('section', null, h('h2', { class: 'h2' }, 'Worth it?'),
      h('div', { class: 'worths' }, worthBtn(1, "I'd come back", p.worth.one), worthBtn(2, 'Must try', p.worth.two))),
    pending.length > 0 && h('section', null, h('h2', { class: 'h2' }, 'Can you confirm?'),
      h('p', { class: 'muted' }, 'Only confirm what you know.'), pending),
    blogBox,
    changes,
    h('div', { class: 'by' },
      h('span', null, `${p.muis && !p.by ? 'From the MUIS halal list' : `Pinned by ${p.by || 'someone'}`}, ${new Date(p.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`),
      owner),
    p.mine && p.status !== 'confirmed' && h('button', { class: 'link danger', type: 'button', onclick: () => removePin(p) }, 'Delete my pin')));
  show(head(p.name, `${iconOf(p)} ${TYPES[p.type]?.label || ''}`, { back: () => { leaveHash(); renderList(); } }), scroll);
  scroll.scrollTop = top || 0;
}

async function removePin(p) {
  if (!confirm(`Delete your pin for ${p.name}?`)) return;
  try { await rpc('delete_place', { place_id: p.id }); toast('Pin deleted.'); closeSheet(); load(); } catch (e) { toast(e.message); }
}
async function share(p) {
  const url = `${location.origin}/food/${encodeURIComponent(p.slug)}`;
  try {
    if (navigator.share) await navigator.share({ title: p.name, text: `${p.name}: halal food on HalalPinIt`, url });
    else { await navigator.clipboard.writeText(url); toast('Link copied.'); }
  } catch (e) { if (e.name !== 'AbortError') toast('Could not share that.'); }
}

// ---------- going there ----------
const APPS = [
  ['google', 'Google Maps', '🗺️'], ['waze', 'Waze', '🚗'], ['apple', 'Apple Maps', '🍎'], ['other', 'Another map app', '📍']
];
function openNav(p, app) {
  const url = navLinks(p)[app];
  if (app === 'other') location.href = url;
  else window.open(url, '_blank', 'noopener');
}
function goThere(p) {
  const app = store.get('navApp');
  if (app && navLinks(p)[app]) openNav(p, app);
  else pickNav(p);
}
function pickNav(p) {
  const dlg = $('go');
  const apple = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
  const android = /Android/.test(navigator.userAgent);
  const remember = h('input', { type: 'checkbox', checked: true });
  const apps = APPS.filter(([id]) => (id !== 'other' || android) && (id !== 'apple' || apple || !android));
  dlg.replaceChildren(
    h('button', { class: 'icon-btn x', type: 'button', 'aria-label': 'Close', icon: I.x, onclick: () => dlg.close() }),
    h('h2', null, 'Open in'), h('p', { class: 'muted' }, p.name),
    h('div', { class: 'apps' }, apps.map(([id, label, icon]) => h('button', { class: 'app', type: 'button', onclick: () => {
      if (remember.checked) store.set('navApp', id);
      dlg.close();
      openNav(p, id);
      if (state.current?.id === p.id) renderPlaceAgain();
    } }, h('span', { 'aria-hidden': 'true' }, icon), label))),
    h('label', { class: 'check' }, remember, h('span', null, 'Remember my choice')));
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

function ownerForm(p) {
  state.view = 'form';
  const fields = {};
  const d = { certified: p.certified, certBody: p.certBody || '', muslimOwned: p.muslimOwned };
  const syncers = [];
  const sync = () => syncers.forEach((f) => f());
  const toggle = (k, cls, label, small) => {
    const b = h('button', { type: 'button', class: `card ${cls}`, onclick: () => { d[k] = !d[k]; sync(); } }, h('b', null, label), h('small', null, small));
    syncers.push(() => b.setAttribute('aria-pressed', String(d[k])));
    return b;
  };
  const cert = formField(fields, 'certBody', 'Certified by', h('div', { class: 'picks' }, CERT_BODIES.map((c) => {
    const b = h('button', { type: 'button', class: 'pick', onclick: () => { d.certBody = c; sync(); } }, c);
    syncers.push(() => b.setAttribute('aria-pressed', String(d.certBody === c)));
    return b;
  })));
  syncers.push(() => { cert.hidden = !d.certified; });
  const submit = h('button', { class: 'btn primary wide', type: 'submit' }, 'Save');
  const form = h('form', { class: 'form', novalidate: true },
    h('p', { class: 'muted' }, 'What you set here shows straight away as "owner confirmed". If you turn both off, the place leaves the map.'),
    h('div', { class: 'cards' }, toggle('certified', 'c', 'Halal certified', 'Has a valid certificate'), toggle('muslimOwned', 'm', 'Muslim-owned', 'Run by a Muslim')),
    cert, submit);
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); clearErrors(form);
    if (!d.certified && !d.muslimOwned && !confirm('This takes the place off the map. Continue?')) return;
    submit.disabled = true;
    try {
      const fresh = await rpc('owner_set_status', { place_id: p.id, certified: d.certified, cert_body: d.certBody, muslim_owned: d.muslimOwned });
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
const postThumb = (x) => x.image && h('img', { class: 'thumb', src: x.image.src, alt: '', width: 64, height: 64, loading: 'lazy' });

function postForm(p) {
  state.view = 'form';
  const fields = {};
  const title = h('input', { class: 'in', maxlength: 100 });
  const body = h('textarea', { class: 'in', rows: 12, maxlength: 5000, 'data-field': '', placeholder: 'What did you eat? What was it like? Leave a blank line between paragraphs.' });
  const left = h('p', { class: 'muted small' });
  const tally = () => { const n = body.value.trim().length; left.textContent = n < 300 ? `${300 - n} more characters to go` : `${n} / 5,000`; };
  body.addEventListener('input', tally);
  tally();

  // Formatting: the buttons add simple marks (**bold**, ## heading, - list…) that the post page turns into safe HTML.
  const edit = (fn) => {
    const { selectionStart: a, selectionEnd: b, value: v } = body;
    const [text, selA, selB] = fn(v.slice(0, a), v.slice(a, b), v.slice(b));
    body.value = text;
    body.focus();
    body.setSelectionRange(selA, selB);
    body.dispatchEvent(new Event('input'));
  };
  const wrap = (mark, end, hint) => edit((before, sel, after) => {
    const inner = sel || hint;
    return [before + mark + inner + end + after, before.length + mark.length, before.length + mark.length + inner.length];
  });
  // Puts a mark at the start of each chosen line (or the current line); a list counts 1, 2, 3.
  const lines = (mark) => edit((before, sel, after) => {
    const start = before.lastIndexOf('\n') + 1;
    const head = before.slice(0, start);
    const chunk = before.slice(start) + sel;
    const out = chunk.split('\n').map((l, i) => (typeof mark === 'function' ? mark(i) : mark) + l.replace(/^\s*(#{1,3}|>|[-*]|[0-9]{1,3}[.)])\s+/, '')).join('\n');
    return [head + out + after, head.length, head.length + out.length];
  });
  const link = () => {
    const url = (prompt('Web address for the link (starts with https://)', 'https://') || '').trim();
    if (!url || url === 'https://') return;
    if (!/^https?:\/\/[^\s)]+$/.test(url)) return toast('Use a full web address that starts with https://');
    wrap('[', `](${url})`, 'link text');
  };
  const tool = (label, aria, fn) => h('button', { class: 'tool', type: 'button', 'aria-label': aria, title: aria, onclick: fn }, label);
  const bar = h('div', { class: 'toolbar', role: 'toolbar', 'aria-label': 'Formatting' },
    tool(h('b', null, 'B'), 'Bold', () => wrap('**', '**', 'bold text')),
    tool(h('i', null, 'I'), 'Italic', () => wrap('*', '*', 'italic text')),
    tool('H', 'Heading', () => lines('## ')),
    tool('• List', 'Bullet list', () => lines('- ')),
    tool('1. List', 'Numbered list', () => lines((i) => `${i + 1}. `)),
    tool('❝', 'Quote', () => lines('> ')),
    tool('🔗', 'Link', link));

  // One optional photo, shrunk here so it sends quickly.
  let photo = null;
  const file = h('input', { type: 'file', accept: 'image/*', class: 'sr-only', id: 'f-photo' });
  const caption = h('input', { class: 'in', maxlength: 120, placeholder: 'Caption (optional), e.g. The beef rendang' });
  const photoBox = h('div', { class: 'proof' });
  const pickLabel = h('label', { for: 'f-photo', class: 'btn soft wide' }, 'Add a photo');
  const drawPhoto = () => {
    photoBox.replaceChildren(...(photo ? [
      h('img', { src: photo.data, alt: 'Your photo' }),
      h('button', { class: 'link danger', type: 'button', onclick: () => { photo = null; file.value = ''; drawPhoto(); } }, 'Remove photo')] : []));
    caption.hidden = !photo;
    pickLabel.textContent = photo ? 'Choose another photo' : 'Add a photo';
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

  // Preview: the post as readers will see it.
  const preview = h('div', { class: 'post-preview', hidden: true });
  const previewBtn = h('button', { class: 'btn soft', type: 'button' }, 'Preview');
  previewBtn.addEventListener('click', () => {
    const on = preview.hidden;
    if (on) {
      preview.replaceChildren(
        h('h2', null, title.value.trim() || 'Your title'),
        photo && h('figure', { class: 'photo' }, h('img', { src: photo.data, alt: '' }), caption.value.trim() && h('figcaption', null, caption.value.trim())),
        Object.assign(h('div', { class: 'text' }), { innerHTML: formatPost(body.value) })); // formatPost escapes everything it is given
    }
    preview.hidden = !on;
    bar.hidden = on;
    body.hidden = on;
    previewBtn.textContent = on ? 'Back to editing' : 'Preview';
  });

  const submit = h('button', { class: 'btn primary wide', type: 'submit', icon: I.pen }, 'Publish');
  const w = account.profile?.blogger;
  const form = h('form', { class: 'form', novalidate: true },
    formField(fields, 'title', 'Title', title),
    formField(fields, 'image', 'Photo', h('div', null, file, pickLabel, photoBox)),
    formField(fields, 'caption', '', caption),
    formField(fields, 'body', 'Your post', h('div', { class: 'writer' }, bar, body, preview)),
    h('div', { class: 'row between' }, left, previewBtn),
    h('p', { class: 'muted small' }, 'Tip: select some words, then tap B, I or 🔗. Start a line with H, a list or a quote.'),
    w && !w.trusted && h('p', { class: 'muted small' }, `To keep HalalPinIt friendly, a new writer's first ${w.trustAfter || 3} posts are checked before they appear. Please write about the food, in your own words, with at most 2 links.`),
    submit);
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); clearErrors(form); submit.disabled = true;
    try {
      const image = photo ? { ...photo, caption: caption.value } : null;
      const post = await rpc('create_post', { place_id: p.id, title: title.value, body: body.value, image });
      celebrate();
      refreshAccount().catch(() => {});
      if (post.review === 'waiting') return postWaiting(p);
      announce(`/blog/${encodeURIComponent(post.slug)}`);
      location.href = `/blog/${encodeURIComponent(post.slug)}`;
    } catch (err) { submit.disabled = false; showError(fields, err); }
  });
  show(head('Write about it', p.name, { back: () => openPlace(p.id) }), h('div', { class: 'scroll' }, form));
  snap('full');
}

function postWaiting(p) {
  state.view = 'form';
  const n = account.profile?.blogger?.trustAfter || 3;
  show(head('Thank you!', p.name, { back: () => openPlace(p.id) }), h('div', { class: 'scroll' },
    h('div', { class: 'empty empty-card' }, h('div', { class: 'big', 'aria-hidden': 'true' }, '⏳'),
      h('b', null, 'Your post is waiting for a quick check'),
      h('p', null, `A new writer's first ${n} posts are read by us before they appear, usually within a day. After that, your posts go up straight away.`),
      h('button', { class: 'btn primary', type: 'button', onclick: () => openPlace(p.id) }, 'Back to the place'))));
  snap('full');
}

/** "Write about this place": sign in, pick a pen name if there is none yet, then the post form. */
function writeAbout(p) {
  needLogin(() => (account.profile?.blogger ? postForm(p) : bloggerView({ next: () => postForm(p) })));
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
const FLAG_TITLE = { location: 'Address or location', name: 'Name', other: 'Something else' };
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

function flagOther(p) {
  state.view = 'form';
  const fields = {};
  const note = h('textarea', { class: 'in', rows: 5, maxlength: 500,
    placeholder: 'For example: the halal certificate on the wall ran out in March. Or: they started selling beer.' });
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
    state.flagDraft = { p, d: { lat: p.lat, lng: p.lng, address: p.address, pinAddress: p.address, level: p.level, unit: p.unit } };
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
    h('div', { class: 'two' }, formField(fields, 'level', 'Level', stepper), formField(fields, 'unit', 'Unit', unit, '(optional)')),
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
    state.draft = { name: '', level: 1, unit: '', address: '', type: '', certified: false, muslimOwned: false, certBody: '', note: '', dineIn: false, confident: false };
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
      h('span', null, h('b', null, a.name), h('small', null, `${a.address} · ${far(L.latLng(a.lat, a.lng).distanceTo(here))} away`)))));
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

function renderForm() {
  state.view = 'form';
  const d = state.draft;
  const fields = {};
  const field = (...a) => formField(fields, ...a);
  const input = (k, props) => h('input', { class: 'in', type: 'text', value: d[k], autocomplete: 'off', ...props, oninput: (e) => { d[k] = e.target.value; } });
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
  const pinText = h('b');
  const showPin = () => { pinText.textContent = d.pinAddress || `${d.lat.toFixed(5)}, ${d.lng.toFixed(5)}`; };
  const pinRow = h('div', { class: 'pinrow' },
    h('span', { class: 'pinicon', icon: I.pin }),
    h('span', { class: 'mid' }, h('small', null, 'Pin is at'), pinText),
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
  const addressField = h('div', null,
    pinRow,
    h('div', { class: 'addr' }, addrInput, h('button', { class: 'mini', type: 'button', onclick: findTyped }, 'Find on map')),
    h('p', { class: 'muted small hint' }, 'Typing here only changes the text. Use Find on map to move the pin.'),
    matches);
  showPin();

  const form = h('form', { class: 'form', novalidate: true },
    field('name', 'Name of the place', input('name', { maxlength: 80 })),
    h('div', { class: 'two' }, field('level', 'Level', stepper), field('unit', 'Unit', input('unit', { maxlength: 16, placeholder: '#02-14' }), '(optional)')),
    field('address', 'Address', addressField),
    field('halal', 'Why is it halal?', h('div', { class: 'cards' }, toggles([
      ['certified', { class: 'card c' }, h('b', null, h('i', { style: { background: 'var(--leaf)' } }), 'Halal certified'), h('small', null, 'Has an official certificate')],
      ['muslimOwned', { class: 'card m' }, h('b', null, h('i', { style: { background: 'var(--mango)' } }), 'Muslim-owned'), h('small', null, 'Run by a Muslim')]
    ], (k) => d[k], (k) => { d[k] = !d[k]; })), '(pick one or both)'),
    cert,
    field('type', 'Kind of place', h('div', { class: 'types' },
      toggles(Object.entries(TYPES).map(([id, t]) => [id, { class: 'type' }, h('span', { 'aria-hidden': 'true' }, t.icon), t.label]), (id) => d.type === id, (id) => { d.type = id; }))),
    field('note', 'Tip', note, '(optional)'),
    field('dineIn', '', check('dineIn', 'You can sit down and eat here. It is not catering or a factory.')),
    field('confident', '', check('confident', 'A Muslim can eat here confidently, without doubt.')),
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
      const place = await rpc('create_place', { place: d });
      if (place.slug) announce(`/food/${encodeURIComponent(place.slug)}`);
      state.draft = null;
      celebrate();
      toast('Pinned! Ask friends who know it to confirm.');
      go(place.id);
      load();
    } catch (err) {
      submit.disabled = false;
      if (err.hint === 'dup') { toast(err.message); state.draft = null; go(Number(err.details)); return; }
      if (err.hint === 'login') return needLogin(renderForm);
      showError(fields, err);
    }
  });
  sync();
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
  const blogger = account.profile?.blogger;
  const action = bloggerButton();
  show(head('Food blog', 'Written by our bloggers', { action: !wide() && close() }), h('div', { class: 'scroll' }, action, box));
  snap('full');
  let last = null;
  const more = async () => {
    try {
      const rows = await rpc('posts_recent', { before_id: last, lim: 20 });
      if (last === null) box.replaceChildren();
      box.querySelector('.more')?.remove();
      if (!rows.length && last === null) box.append(h('div', { class: 'empty' }, h('div', { class: 'big' }, '✍️'), h('b', null, 'No posts yet'), h('p', null, 'Be the first to write about a halal spot.')));
      box.append(...rows.map((x) => h('a', { class: x.image ? 'post has-img' : 'post', href: `/blog/${encodeURIComponent(x.slug)}` }, postThumb(x),
        h('b', null, x.title), h('small', null, `${x.placeName} · by ${x.penName}`), h('span', null, x.excerpt))));
      if (rows.length === 20) { last = rows[rows.length - 1].id; box.append(h('button', { class: 'btn soft wide more', type: 'button', onclick: more }, 'Show more')); }
    } catch (e) { box.replaceChildren(h('p', null, e.message)); }
  };
  more();
}

/** The writer profile: a pen name to start writing, the ladder explained, and how each post is doing. */
function bloggerView(opts) {
  const next = typeof opts?.next === 'function' ? opts.next : null;
  state.view = 'form';
  const b = account.profile?.blogger;
  const n = b?.trustAfter || 3;
  const fields = {};
  const pen = h('input', { class: 'in', maxlength: 30, value: b?.penName || '', autocomplete: 'off' });
  const bio = h('textarea', { class: 'in', rows: 3, maxlength: 300, value: b?.bio || '', placeholder: 'A line or two about you and the food you love.' });
  const site = h('input', { class: 'in', type: 'url', maxlength: 200, value: b?.site || '', placeholder: 'https://', inputmode: 'url' });
  const submit = h('button', { class: 'btn primary wide', type: 'submit', icon: I.pen }, b ? 'Save' : 'Save and start writing');
  const back = () => (state.meTab && state.view !== 'posts' ? meView() : postsView());
  if (b?.status === 'rejected') {
    show(head('Writing paused', null, { back }), h('div', { class: 'scroll' },
      h('p', { class: 'status rejected' }, 'Your writing on HalalPinIt has been paused, so your posts are hidden. If you think this is a mistake, write to us from the Privacy page.')));
    snap('full');
    return;
  }
  const status = !b ? null : b.trusted
    ? `Trusted writer: your posts go up straight away. Your page: ${location.origin}/b/${encodeURIComponent(b.penName)}`
    : `You can write now. Your first ${n} posts are checked by us before they appear; after that they go up straight away.`;
  const REVIEW = { live: 'Up', waiting: 'Waiting for a check', reported: 'Being checked', rejected: 'Not approved', hidden: 'Hidden' };
  const mine = account.profile?.posts || [];
  const form = h('form', { class: 'form', novalidate: true },
    status && h('p', { class: `status ${b.trusted ? 'approved' : 'pending'}` }, status),
    !b && h('p', { class: 'muted' }, `Anyone can write about the halal places on the map, under a pen name. To keep it friendly, your first ${n} posts are read by us before they appear. After that, your posts go up straight away.`),
    formField(fields, 'penName', 'Pen name', pen),
    formField(fields, 'bio', 'About you', bio, '(optional)'),
    formField(fields, 'site', 'Your blog or site', site, '(optional)'),
    submit,
    mine.length > 0 && h('h2', { class: 'h2' }, 'Your posts'),
    ...mine.map((x) => h('div', { class: 'my-post' }, h('b', null, x.title),
      h('small', null, `${x.placeName} · `, h('span', { class: `review ${x.review || 'live'}` }, REVIEW[x.review] || 'Up')))));
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); clearErrors(form); submit.disabled = true;
    try {
      account.profile = await rpc('apply_blogger', { pen_name: pen.value, bio: bio.value, site_url: site.value });
      showAccount();
      if (!b) { toast('You are all set. Happy writing!'); return next ? next() : writeBlogView(); }
      toast('Saved.');
      bloggerView();
    } catch (err) { submit.disabled = false; showError(fields, err); }
  });
  show(head(b ? 'Your writer profile' : 'Choose your pen name', null, { back }), h('div', { class: 'scroll' }, form));
  snap('full');
}

async function meView() {
  if (!account.user) return openAuth({ done: meView });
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

  const card = h('div', { class: 'me-card' },
    h('div', { class: 'me-who' },
      h('div', { class: 'me-avatar', 'aria-hidden': 'true' }, (pr.name || account.user.email || '?').trim().charAt(0).toUpperCase()),
      h('div', { class: 'me-name' }, h('b', null, pr.name), h('small', null, account.user.email),
        (pr.role === 'admin' || pr.blogger) && h('div', { class: 'me-badges' },
          pr.role === 'admin' && h('span', { class: 'me-badge' }, 'Admin'),
          pr.blogger && pr.blogger.status !== 'rejected' && h('span', { class: 'me-badge' }, pr.blogger.trusted ? '✍️ Trusted writer' : '✍️ Writer')))),
    h('div', { class: 'me-stats' }, stat('fav', favN, '♥ Favourites'), stat('pins', pinN, '📍 My pins')));

  const tabs = h('div', { class: 'seg me-tabs', role: 'tablist', 'aria-label': 'Me' },
    tabBtn('fav', '♥ Favourites'), tabBtn('pins', '📍 My pins'), tabBtn('account', '⚙️ Account'));

  const body = h('div', { class: 'me-body', role: 'tabpanel' }, tab === 'account' ? accountTab(pr, line) : loading());
  show(head('Me', null, { action: !wide() && close() }), h('div', { class: 'scroll' }, card, tabs, body));
  snap('full');

  // The counters fill in for every tab; the open tab also lists them.
  const favs = rpc('my_favourites').then((f) => {
    const live = f.places.filter((p) => p.status !== 'removed');
    favN.textContent = `${live.length}/${f.max}`;
    return { ...f, live };
  });
  const pins = rpc('my_places').then((ps) => { pinN.textContent = String(ps.length); return ps; });
  favs.catch(() => { favN.textContent = '–'; });
  pins.catch(() => { pinN.textContent = '–'; });

  if (tab === 'fav') {
    try {
      const f = await favs;
      body.replaceChildren(...(f.places.length ? [
        h('div', { class: 'me-meter-row' },
          h('div', { class: 'meter', role: 'img', 'aria-label': `${f.live.length} of ${f.max} saved` }, h('i', { style: { width: `${Math.min(100, (f.live.length / f.max) * 100)}%` } })),
          h('small', null, `${f.live.length} of ${f.max} saved`)),
        ...f.places.map((p) => h('div', { class: 'fav-row' }, item(p),
          h('button', { class: 'mini', type: 'button', 'aria-label': `Remove ${p.name} from favourites`, onclick: async () => {
            try { await rpc('set_favourite', { place_id: p.id, favourite: false }); toast('Removed from your favourites.'); meView(); load(); } catch (e) { toast(e.message); }
          } }, 'Remove'))),
        f.live.length > 0 && h('button', { class: 'btn primary wide', type: 'button', icon: I.pin, style: { 'margin-top': '14px' }, onclick: () => { closeSheet(); showFavourites(true); } }, 'Show them on the map')
      ].filter(Boolean) : [h('div', { class: 'empty empty-card' }, h('div', { class: 'big', 'aria-hidden': 'true' }, '♡'),
        h('b', null, 'No favourites yet'), h('p', null, `Tap ♡ on a place you love. You can keep up to ${f.max}.`))]));
    } catch (e) { body.replaceChildren(h('p', null, e.message)); }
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
function accountTab(pr, line) {
  return [
    h('section', { class: 'me-section' }, h('h2', null, 'Your roles'),
      pr.role === 'admin' && h('a', { class: 'btn soft wide', href: '/admin' }, 'Admin: claims, bloggers, posts'),
      bloggerButton(),
      pr.blogger && pr.blogger.status !== 'rejected' && h('button', { class: 'link', type: 'button', onclick: () => bloggerView() }, 'Your pen name and posts')),
    h('details', { class: 'me-section me-how' }, h('summary', null, 'How HalalPinIt works'),
      h('div', { class: 'how' },
        line('📍', 'Pin places you can sit down and eat at.'),
        line('✅', 'When enough people confirm a badge, the place is confirmed.'),
        line('🔄', 'When enough people say something changed, the map follows.'),
        line('🔒', 'When enough people say a shop closed, it is taken down.'),
        line('👍', 'Tap 👍 or 👍👍 to tell others it is worth the trip.'),
        line('♥', 'Tap ♡ on a place to keep it in your favourites (up to 5).'))),
    h('section', { class: 'me-section' }, h('h2', null, 'Your account'),
      h('a', { class: 'btn soft wide', href: '/privacy' }, 'Privacy'),
      h('button', { class: 'btn soft wide', type: 'button', onclick: async () => { await logout(); closeSheet(); load(); toast('Logged out.'); } }, 'Log out')),
    h('section', { class: 'me-section danger-zone' }, h('h2', null, 'Delete account'),
      h('p', { class: 'muted' }, 'Deleting your account removes your name, favourites, confirmations and blog posts. Places you pinned stay on the map without your name.'),
      h('button', { id: 'delete-account', class: 'btn soft wide danger', type: 'button', onclick: deleteAccount }, 'Delete my account'))
  ];
}

/** Approved bloggers get "Write a blog"; everyone else applies, or checks their application. */
function bloggerButton() {
  const b = account.profile?.blogger;
  if (b?.status === 'rejected') return h('p', { class: 'muted' }, 'Your writing on HalalPinIt has been paused.');
  return h('button', { class: 'btn soft wide', type: 'button', icon: I.pen, onclick: () => needLogin(writeBlogView) }, 'Write a blog');
}

/** Every post is about a place, so first pick one: a favourite, one of your pins, or any place on the map. */
async function writeBlogView() {
  if (!account.profile?.blogger) return bloggerView({ next: writeBlogView });
  const from = state.view;
  state.view = 'write';
  const back = () => (from === 'posts' ? postsView() : meView());
  const box = h('div', null, h('p', { class: 'muted' }, 'Loading…'));
  const other = h('button', { class: 'btn soft wide', type: 'button', style: { 'margin-top': '14px' }, onclick: () => {
    closeSheet();
    $('q').focus();
    toast('Open the place, then tap "Write about this place".');
  } }, 'Another place? Find it on the map');
  show(head('Write a blog', 'Which place is it about?', { back }), h('div', { class: 'scroll' }, box, other));
  snap('full');
  const pick = { pick: postForm };
  const [f, ps] = await Promise.all([rpc('my_favourites').catch(() => ({ places: [] })), rpc('my_places').catch(() => [])]);
  const favs = f.places.filter((p) => p.status !== 'removed');
  const pins = ps.filter((p) => p.status !== 'removed' && !favs.some((x) => x.id === p.id)).slice(0, 10);
  box.replaceChildren(...[
    favs.length && h('h2', { class: 'h2' }, 'Your favourites'), ...favs.map((p) => item(p, pick)),
    pins.length && h('h2', { class: 'h2' }, 'Your pins'), ...pins.map((p) => item(p, pick)),
    !favs.length && !pins.length && h('p', { class: 'muted' }, 'Find the place on the map, open it, and tap "Write about this place".')
  ].filter(Boolean));
}

async function deleteAccount() {
  if (!confirm('Delete your HalalPinIt account for good?\n\nYour name, favourites, confirmations and blog posts will be removed. This cannot be undone.')) return;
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

/** Looks up an address or place name, nearest to `near` first. Returns [{ name, address, lat, lng }]. */
async function findAddresses(q, near) {
  // A long pasted address may find nothing as it is: then try tidier, shorter forms of it, one at a time.
  const tries = addressTries(q);
  for (const [i, t] of tries.entries()) {
    let found;
    try { found = await findAddress(t, near); } catch (e) { if (i === 0) throw e; return []; }
    if (found.length || i === tries.length - 1) return found;
  }
  return [];
}

// Photon finds addresses; when it is down, Nominatim (slower, one lookup a second) stands in for a few minutes.
let photonDownUntil = 0;
let nominatimAt = 0;
const NOT_AVAILABLE = 'Address search is not available right now.';

async function findAddress(q, near) {
  // A bare number is a postal code: keep exact matches only, and only in Singapore and Malaysia (the box), not look-alikes from other countries.
  const code = /^[0-9]+$/.test(q.trim()) ? q.trim() : null;
  let found = null;
  if (Date.now() > photonDownUntil) {
    // A slow or down address service must not hold up the halal spots, so give up after a few seconds.
    try {
      const r = await fetch(`https://photon.komoot.io/api/?limit=6&lang=en&lat=${near.lat.toFixed(4)}&lon=${near.lng.toFixed(4)}${code ? '&bbox=99.5,0.8,119.5,7.5' : ''}&q=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(6000) });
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
  return found.filter((p) => !code || p.name === code || p.postcode === code).map((p) => {
    const street = [p.number, p.street].filter(Boolean).join(' ');
    const parts = [...new Set([p.name, street, p.town, p.postcode, p.country].filter(Boolean))];
    return { name: parts[0] || q, address: parts.join(', '), lat: p.lat, lng: p.lng };
  }).filter((a, i, all) => all.findIndex((b) => b.address === a.address) === i); // same address twice is one choice
}

let searchSeq = 0;
const search = debounce(async () => {
  const q = $('q').value.trim();
  const mine = ++searchSeq;
  if (q.length < 2) return closeResults();
  // A mall or MRT station name finds it: its halal spots share its postal code.
  const malls = state.aiming ? [] : [...new Map(spotCodes(q).map((x) => [`${x.name}|${x.town || ''}`, x])).values()].slice(0, 4);
  // A town or its short form ("AMK", "WDL"): show the area, and search places and addresses by its full name.
  const { towns, exact } = state.aiming ? { towns: [], exact: null } : townsFor(q);
  const words = exact ? exact.name : q;
  const [spots, addr, ...inMalls] = await Promise.allSettled([
    state.aiming ? [] : rpc('search_places', { q: words }),
    findAddresses(words, map.getCenter()),
    ...malls.map((x) => (x.code ? rpc('search_places', { q: x.code }) : [{ lat: x.lat, lng: x.lng }]))
  ]);
  if (mine !== searchSeq) return;
  const places = spots.value || [];
  const found = addr.value || [];
  const result = (icon, title, sub, fn) => h('button', { class: 'result', type: 'button', onclick: fn }, icon, h('span', null, h('b', null, title), h('small', null, sub)));
  const kids = [];
  if (towns.length) kids.push(h('h3', null, 'Areas'), ...towns.slice(0, 3).map((x) => result(h('span', { 'aria-hidden': 'true' }, '📍'), x.name,
    'See the halal spots in this area', () => pickAddress({ lat: x.lat, lng: x.lng }, 15))));
  const mallHits = malls.map((x, i) => ({ ...x, at: (inMalls[i].value || [])[0] })).filter((m) => m.at);
  if (mallHits.length) kids.push(h('h3', null, 'Malls and MRT stations'), ...mallHits.map((m) => result(h('span', { 'aria-hidden': 'true' }, m.icon), m.name,
    m.icon === '🚇' ? 'See the halal spots at this station' : m.town ? `${m.town}, Malaysia` : 'See the halal spots in this mall', () => pickAddress({ lat: m.at.lat, lng: m.at.lng }))));
  const near = map.getCenter();
  const myPray = state.aiming || q.length < 3 ? [] : await myPrayerSpots(q, near).catch(() => []);
  if (mine !== searchSeq) return;
  const d2 = (x) => (x.lat - near.lat) ** 2 + (x.lng - near.lng) ** 2;
  const pray = state.aiming ? [] : [...prayerSpots(q, near), ...myPray].filter((x) => state.filter[x.kind]).sort((x, y) => d2(x) - d2(y)).slice(0, 4);
  if (pray.length) kids.push(h('h3', null, 'Places to pray'), ...pray.map((x) => result(h('span', { 'aria-hidden': 'true', icon: prayIcon(x) === MAT ? MAT : undefined }, x.kind === 'mosque' ? '🕌' : null), x.name, x.address || `${x.kind === 'mosque' ? 'Masjid' : 'Surau'} · ${x.where || 'Malaysia'}`, () => openPrayer(x))));
  if (places.length) kids.push(h('h3', null, 'Halal spots'), ...places.map((p) => result(h('span', null, iconOf(p)), p.name, [spotOf(p)?.name, levelName(p.level), p.address].filter(Boolean).join(' · '), () => { resetSearch(); go(p.id); })));
  // A postcode: offer the 2 km circle around it, first.
  const pc = state.aiming ? null : postcodeIn(q);
  const inCountry = (a) => (pc.country === 'sg' ? /Singapore/ : /Malaysia/).test(a.address);
  const pcAt = pc && found.find((a) => a.address.includes(pc.code) && inCountry(a));
  // A bare postcode: only addresses in that country (80000 is also a postcode in Vietnam, France and more).
  if (pc && /^\d+$/.test(q.trim())) found.splice(0, found.length, ...found.filter(inCountry));
  if (pcAt) kids.unshift(h('h3', null, 'Postcode'), result(h('span', { 'aria-hidden': 'true' }, '📍'), `Halal food within 2 km of ${pc.code}`,
    pcAt.address.replace(new RegExp(`\\b${pc.code}\\b,? ?`), '').replace(/^,\s*|,\s*$/g, '') || (pc.country === 'sg' ? 'Singapore' : 'Malaysia'),
    () => nearSpot({ lat: pcAt.lat, lng: pcAt.lng, label: pc.code })));
  if (found.length) kids.push(h('h3', null, 'Addresses'), ...found.map((a) => result(h('span', { icon: I.pin }), a.name, a.address, () => pickAddress(a))));
  if (!kids.length) kids.push(h('p', null, addr.status === 'rejected' ? 'Address search is not available right now.' : 'Nothing found. Try a street name or postal code.'));
  $('results').replaceChildren(...kids);
  $('results').hidden = false;
}, 350);
function resetSearch() { searchSeq++; $('q').value = ''; $('q-clear').hidden = true; closeResults(); $('q').blur(); }
function pickAddress(a, zoom = 17) {
  resetSearch();
  if (state.aiming) {
    aimAt(a);
  } else {
    state.mode = 'area';
    state.spot = null;
    $('near').setAttribute('aria-pressed', 'false');
    map.setView([a.lat, a.lng], zoom);
    if (state.found) state.found.remove();
    state.found = L.circleMarker([a.lat, a.lng], { radius: 9, color: '#fff', weight: 3, fillColor: '#db2c49', fillOpacity: 1, interactive: false }).addTo(map);
  }
}

/** Halal spots within 2 km of a searched postcode: like Near me, but around that spot instead of the person. */
function nearSpot(a) {
  resetSearch();
  state.spot = { lat: a.lat, lng: a.lng, label: a.label };
  state.mode = 'near';
  state.sort = 'near';
  $('near').setAttribute('aria-pressed', 'false');
  if (state.found) state.found.remove();
  state.found = L.circleMarker([a.lat, a.lng], { radius: 9, color: '#fff', weight: 3, fillColor: '#db2c49', fillOpacity: 1, interactive: false }).addTo(map);
  if (ring) ring.setLatLng(state.spot);
  else ring = L.circle(state.spot, { radius: RADIUS, color: '#0b7f52', weight: 2, dashArray: '6 8', fillColor: '#0b7f52', fillOpacity: 0.05, interactive: false }).addTo(map);
  map.fitBounds(ring.getBounds(), { paddingTopLeft: [10, 120], paddingBottomRight: [10, 90] });
  load().then(() => { if (wide() || state.view === 'list') renderList(); });
  prayerTimesSoon();
}

// ---------- filters, sheet, boot ----------
// What the map shows. Food ticks add up: both on is every spot, one on is just that kind, none on hides food.
const FILTER_DEFAULT = { certified: true, muslim: true, fav: false, mosque: true, musollah: true };
const FUNNEL = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8.5V19l-4 2v-7.5z"/></svg>';
state.filter = { ...FILTER_DEFAULT };
function foodKind() {
  const f = state.filter;
  return f.certified && f.muslim ? 'all' : f.certified ? 'certified' : f.muslim ? 'muslim' : null;
}
const filtersChanged = () => Object.keys(FILTER_DEFAULT).filter((k) => state.filter[k] !== FILTER_DEFAULT[k]).length;
function paintFilters() {
  const n = filtersChanged();
  $('f-all').setAttribute('aria-pressed', String(n === 0));
  $('f-open').setAttribute('aria-pressed', String(n > 0));
  $('f-badge').textContent = n || '';
  $('f-badge').hidden = !n;
  for (const box of $('filter-menu').querySelectorAll('input')) box.checked = !!state.filter[box.name];
  showPrayer();
}
/** Turn one filter on or off. Favourites needs an account, so it asks to sign in first. */
function setFilter(k, on) {
  if (k === 'fav' && on && !(account.user && account.profile)) { paintFilters(); closeFilterMenu(); needLogin(() => setFilter('fav', true)); return; }
  state.filter[k] = on;
  paintFilters();
  if (k === 'mosque' || k === 'musollah') return;
  load().then(() => { if (k === 'fav' && on) fitFavourites(); });
}
function resetFilters() { state.filter = { ...FILTER_DEFAULT }; paintFilters(); load(); }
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
    row('fav', h('i', { class: 'heart' }, '♥'), 'Favourites'),
    h('p', { class: 'f-head' }, 'Places to pray'),
    row('mosque', '🕌', 'Mosques'),
    row('musollah', mat, 'Musollahs'),
    h('div', { class: 'f-foot' },
      h('button', { class: 'btn', type: 'button', onclick: () => { resetFilters(); } }, 'Reset'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => { closeFilterMenu(); $('f-open').focus(); } }, 'Done')));
  const open = h('button', { id: 'f-open', class: 'chip', type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-controls': 'filter-menu',
    onclick: (e) => { e.stopPropagation(); $('filter-menu').hidden ? openFilterMenu() : closeFilterMenu(); } },
  h('span', { icon: FUNNEL }), 'Filter', h('b', { id: 'f-badge', class: 'f-badge', hidden: true }));
  $('filters').append(h('button', { id: 'f-all', class: 'chip', type: 'button', onclick: () => { closeFilterMenu(); resetFilters(); } }, 'All'), open);
  $('filters').after(menu);
  document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !menu.contains(e.target) && !$('f-open').contains(e.target)) closeFilterMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { closeFilterMenu(); $('f-open').focus(); } });
  paintFilters();
}
/** Show only the signed-in person's favourites (on), or everything again (off). Asks them to sign in first if needed. */
function showFavourites(on) { setFilter('fav', on); }
function fitFavourites() {
  const ps = state.filter.fav ? state.places : [];
  if (ps.length === 1) map.setView([ps[0].lat, ps[0].lng], 17);
  else if (ps.length > 1) map.fitBounds(L.latLngBounds(ps.map((p) => [p.lat, p.lng])), { paddingTopLeft: [50, 130], paddingBottomRight: [50, 160], maxZoom: 17 });
}

function buildDock() {
  const btn = (id, label, icon, fn, cls = '') => h('button', { id, class: `dock-btn ${cls}`, type: 'button', onclick: fn }, h('span', { icon }), h('small', null, label));
  $('dock').append(
    btn('near', 'Near me', I.near, () => { if (state.aiming) return; closeResults(); nearMe(); }),
    btn('list-btn', 'List', I.list, () => { if (state.aiming) stopAim(); leaveHash(); renderList(); }),
    btn('pin-btn', 'Pin it', I.pin, () => { if (!state.aiming && state.view !== 'form') startPin(); }, 'big'),
    btn('posts-btn', 'Posts', I.pen, postsView),
    btn('me', 'Log in', I.user, meView));
}
function showAccount() {
  const me = $('me');
  me.querySelector('small').textContent = account.user ? 'Me' : 'Log in';
  me.classList.toggle('in', !!account.user);
}

function dragSheet() {
  const sheet = $('sheet');
  let start = null;
  const heights = () => ({ closed: 0, half: innerHeight * 0.52, full: innerHeight - 150 });
  sheet.addEventListener('pointerdown', (e) => {
    if (wide() || (e.target.closest('button, a') && !e.target.closest('#grip')) || !e.target.closest('#grip, .head')) return;
    start = { y: e.clientY, h: sheet.offsetHeight, moved: false };
  });
  addEventListener('pointermove', (e) => {
    if (!start) return;
    const dy = start.y - e.clientY;
    if (Math.abs(dy) < 6 && !start.moved) return;
    start.moved = true;
    sheet.classList.add('drag');
    sheet.style.height = `${Math.max(40, Math.min(innerHeight - 140, start.h + dy))}px`;
  });
  const end = (e) => {
    if (!start) return;
    const s = start;
    start = null;
    sheet.classList.remove('drag');
    if (!s.moved) return;
    const aimAt = sheet.offsetHeight + (s.y - e.clientY) * 0.25; // lean the way it was flung
    const hs = heights();
    const to = Object.keys(hs).reduce((a, b) => (Math.abs(hs[a] - aimAt) < Math.abs(hs[b] - aimAt) ? a : b));
    if (to === 'closed') closeSheet(); else snap(to);
    sheet.dataset.dragged = '1';
    setTimeout(() => delete sheet.dataset.dragged, 50);
  };
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
  $('grip').addEventListener('click', () => {
    if (sheet.dataset.dragged) return;
    snap(sheet.dataset.snap === 'full' ? 'half' : 'full');
  });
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
  dragSheet();
  snap('closed');
  onAccount(() => {
    showAccount();
    // Signed out while showing favourites: there are none to show, so go back to everything.
    if (!account.user && state.filter.fav) { state.filter.fav = false; paintFilters(); load(); }
    if (state.view === 'place' && state.current) openPlace(state.current.id, { quiet: true }); });
  accountReady = startAccount().catch(() => {});
  rpc('get_settings').then((s) => { state.settings = s; }).catch(() => {});

  $('count').onclick = () => { leaveHash(); renderList(); };
  $('placer-cancel').onclick = () => { stopAim(); if (state.flagDraft) { renderFlagLocation(); return; } state.draft = null; closeSheet(); };
  $('placer-ok').onclick = aimDone;
  $('placer-q').addEventListener('input', placerType);
  $('placer-q').addEventListener('focus', () => setTimeout(() => $('placer').scrollIntoView({ block: 'nearest' }), 300));
  $('placer-find').addEventListener('submit', (e) => { e.preventDefault(); placerSearch(true); });
  $('q').addEventListener('input', () => { $('q-clear').hidden = !$('q').value; search(); });
  $('q').addEventListener('focus', () => { if ($('q').value.trim().length > 1) search(); });
  $('q').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') resetSearch();
    if (e.key === 'Enter') { e.preventDefault(); $('results').querySelector('.result')?.click(); }
  });
  $('q-clear').onclick = () => { resetSearch(); $('q').focus(); };
  addEventListener('hashchange', route);

  if (wide()) renderList();
  // Ask for the location straight away: the map opens on "halal near me".
  await nearMe({ quiet: true });
  if (!state.here) toast('Allow location to see halal food within 2 km of you.');
  if (!deleteRoute() && !reportRoute() && hashId()) openPlace(hashId());
}
boot();

// Lets the phone show a friendly page when there's no internet (also needed for the Play Store app).
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
