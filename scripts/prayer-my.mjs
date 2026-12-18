// Run (node scripts/prayer-my.mjs) to refresh public/prayer-my/: Malaysian masjid and surau from OpenStreetMap (ODbL, credited on the map).
// One file per 0.5° square, loaded by the app only for the part of the map being looked at, plus a small name index for search.
import { writeFileSync, mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public/prayer-my');
const cache = process.env.PRAYER_MY_CACHE; // a folder to keep Overpass answers between runs (optional)
const STATES = {
  'MY-01': 'Johor', 'MY-02': 'Kedah', 'MY-03': 'Kelantan', 'MY-04': 'Melaka', 'MY-05': 'Negeri Sembilan', 'MY-06': 'Pahang',
  'MY-07': 'Pulau Pinang', 'MY-08': 'Perak', 'MY-09': 'Perlis', 'MY-10': 'Selangor', 'MY-11': 'Terengganu', 'MY-12': 'Sabah',
  'MY-13': 'Sarawak', 'MY-14': 'Kuala Lumpur', 'MY-15': 'Labuan', 'MY-16': 'Putrajaya'
};
export const CELL = 0.5;

/** [mall name as in malls-my.js, where the surau is]. Checked Dec 2026; malls do move them. */
export const MALL_SURAU = [
  ['AEON Mall Tebrau City', 'Two prayer rooms: Level 1 next to the Xixili shop, and Level 2 near the toilets by the TGV cinema. Bring your own telekung and prayer mat.'],
  ['AEON Taman Universiti', 'Lower Ground floor. The ladies\' room has telekung, changed daily.'],
  ['AEON Mall Bukit Indah', 'Level 1, next to the AEON management office: take the corridor between the shoe shops and keep going. Separate rooms for men and women, wudhu inside.'],
  ['KSL City Mall', 'Basement level, near pillar B7.'],
  ['The Mall, Mid Valley Southkey', 'Level 2, North Court, near the Popular bookstore.'],
  ['Paradigm Mall Johor Bahru', 'Levels 1 and 3, near the lifts on the Jalan Skudai side.'],
  ['Johor Bahru City Square', 'Level 6: go up from Level 5 past the cinema entrance and take the first door. Separate for men and women, wudhu inside.'],
];
export const cellOf = (lat, lng) => `${Math.floor(lat / CELL) * CELL}_${Math.floor(lng / CELL) * CELL}`;

/** 'mosque' for a masjid, 'musollah' for a surau or prayer room, null for anything else (shrines, graves, unnamed). */
export function kindOf(name, tags = {}) {
  const n = name.toLowerCase();
  if (/\b(makam|kubur|tanah perkuburan|keramat|maqam)\b/.test(n)) return null;
  if (/\b(surau|musolla|musollah|musalla|musholla|mushola|prayer room|bilik solat|ruang solat)\b/.test(n)) return 'musollah';
  if (/\b(masjid|mosque|mesjid)\b/.test(n)) return 'mosque';
  if (tags.building === 'mosque') return 'mosque';
  return null;
}
const tidy = (s) => String(s || '').replace(/\s+/g, ' ').trim();

async function overpass(code) {
  const file = cache && join(cache, `${code}.json`);
  if (file && existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  const q = `[out:json][timeout:180];area["ISO3166-2"="${code}"]->.a;nwr["amenity"="place_of_worship"]["religion"="muslim"](area.a);out center tags;`;
  for (let tries = 0; tries < 4; tries++) {
    const r = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: new URLSearchParams({ data: q }), headers: { 'User-Agent': 'halalpinit-data-script' } });
    const t = await r.text();
    if (r.ok && t.startsWith('{')) {
      const j = JSON.parse(t);
      if (file) writeFileSync(file, t);
      return j;
    }
    console.log(code, 'retry', r.status);
    await new Promise((res) => setTimeout(res, 20000));
  }
  throw new Error(`Overpass failed for ${code}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const rows = [];
  for (const [code, state] of Object.entries(STATES)) {
    const j = await overpass(code);
    let n = 0;
    for (const e of j.elements) {
      const t = e.tags || {};
      const name = tidy(t['name:ms'] || t.name || t['name:en']);
      if (!name) continue;
      const kind = kindOf(name, t);
      if (!kind) continue;
      const lat = +(e.lat ?? e.center?.lat).toFixed(5), lng = +(e.lon ?? e.center?.lon).toFixed(5);
      const street = tidy([t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' '));
      const town = tidy(t['addr:city'] || t['addr:district'] || t['addr:suburb'] || '');
      const place = [t['addr:postcode'], town].filter(Boolean).join(' ');
      const address = [street, place, town.toLowerCase() === state.toLowerCase() ? '' : state].filter(Boolean).join(', ');
      rows.push([kind, name, address, lat, lng]);
      n++;
    }
    console.log(code, state, n);
    await new Promise((res) => setTimeout(res, 3000));
  }
  // Surau inside Johor Bahru malls, checked by hand (Dec 2026) from the malls' own pages and prayer-room listings;
  // OpenStreetMap rarely maps them. Placed at the mall's position from malls-my.js. Directions in our own words.
  const malls = readFileSync(join(root, 'public', 'malls-my.js'), 'utf8');
  for (const [mall, how] of MALL_SURAU) {
    const at = malls.indexOf(`[${JSON.stringify(mall)},`);
    const m = at >= 0 && malls.slice(at).match(/^\["[^"]+","([^"]+)","([^"]+)",([\d.]+),([\d.]+)/);
    if (!m) throw new Error(`mall not found: ${mall}`);
    rows.push(['musollah', `Surau @ ${mall}`, `${mall}, ${m[1]}, ${m[2]}`, +m[3], +m[4], how]);
  }
  // Same name within ~30 m is one place (a building and its point are both mapped).
  const kept = [];
  for (const r of rows.sort((a, b) => a[3] - b[3])) {
    const dup = kept.slice(-60).some((k) => k[1].toLowerCase() === r[1].toLowerCase() && Math.abs(k[3] - r[3]) < 0.0003 && Math.abs(k[4] - r[4]) < 0.0003);
    if (!dup) kept.push(r);
  }
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const cells = {};
  for (const r of kept) (cells[cellOf(r[3], r[4])] ||= []).push(r);
  for (const [c, list] of Object.entries(cells)) writeFileSync(join(out, `${c}.json`), JSON.stringify(list));
  // Search index: [kind (m/s), name, lat, lng, where (town and state, without the street)]
  const where = (address) => address.split(', ').slice(-2).join(', ').replace(/^\d{5} /, '');
  writeFileSync(join(out, 'index.json'), JSON.stringify(kept.map((r) => [r[0] === 'mosque' ? 'm' : 's', r[1], r[3], r[4], where(r[2])])));
  writeFileSync(join(out, 'cells.json'), JSON.stringify(Object.keys(cells).sort()));
  console.log(kept.length, 'places in', Object.keys(cells).length, 'squares;', kept.filter((r) => r[0] === 'mosque').length, 'masjid');
}
