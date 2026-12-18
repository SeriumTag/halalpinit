// Run (node scripts/prayer-times-my.mjs) to refresh public/prayer-times-my/: JAKIM e-Solat prayer times for every Malaysian zone,
// from this month to the end of next year, plus zones.json (each zone's districts and a few map points to find the nearest zone).
// Run it again every year (JAKIM publishes the next year ahead).
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public/prayer-times-my');
const cacheFile = process.env.GEOCODE_CACHE; // optional JSON file keeping place lookups between runs
const ESOLAT = 'https://www.e-solat.gov.my/index.php';
const STATE_OF = { '01': 'Johor', '02': 'Kedah', '03': 'Kelantan', '04': 'Melaka', '05': 'Negeri Sembilan', '06': 'Pahang', '07': 'Pulau Pinang',
  '08': 'Perak', '09': 'Perlis', '10': 'Selangor', '11': 'Terengganu', '12': 'Sabah', '13': 'Sarawak', '14': 'Wilayah Persekutuan' };
// Mountain tops and other special zones: listed for picking by hand, never chosen automatically.
export const MANUAL_ONLY = ['KDH07', 'PRK07', 'SBH06', 'SWK09'];
// Towns to look up for a zone, when JAKIM's description is not a list of towns, or to cover a big zone better.
const EXTRA = {
  MLK01: ['Melaka', 'Alor Gajah', 'Jasin', 'Masjid Tanah', 'Merlimau'],
  PNG01: ['George Town', 'Butterworth', 'Bukit Mertajam', 'Balik Pulau', 'Nibong Tebal', 'Bayan Lepas', 'Kepala Batas'],
  WLY01: ['Kuala Lumpur', 'Putrajaya', 'Cheras, Kuala Lumpur', 'Kepong', 'Setapak', 'Bangsar'],
  WLY02: ['Labuan'],
  SGR01: ['Shah Alam', 'Petaling Jaya', 'Subang Jaya', 'Puchong', 'Kajang', 'Rawang', 'Cyberjaya', 'Selayang', 'Ampang', 'Bangi', 'Kuala Kubu Bharu', 'Sepang'],
  SGR03: ['Klang', 'Banting', 'Port Klang'],
  JHR02: ['Johor Bahru', 'Pasir Gudang', 'Iskandar Puteri', 'Skudai', 'Kota Tinggi', 'Mersing', 'Kulai'],
  JHR01: ['Pulau Aur', 'Pulau Pemanggil'],
  KDH07: ['Gunung Jerai'], PRK07: ['Bukit Larut'], SBH06: ['Kinabalu Park'], SWK09: ['Kampung Patarikan'],
  PHG01: ['Tioman'], PRK04: ['Temenggor', 'Belum'], PHG06: ['Tanah Rata', 'Genting Highlands', 'Fraser\'s Hill'],
  PHG07: ['Rompin', 'Endau'], KTN02: ['Gua Musang', 'Jeli', 'Lojing']
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function zoneList() {
  const html = await (await fetch(`${ESOLAT}?siteId=24&pageId=24`)).text();
  const zones = [];
  for (const m of html.matchAll(/value='([A-Z]{3}\d{2})' data-parent='(\d+)' class='hs'>([^<]*)/g)) {
    if (zones.some((z) => z.code === m[1])) continue;
    zones.push({ code: m[1], state: STATE_OF[m[2]] || '', areas: m[3].replace(/^[A-Z]{3}\d{2}\s*-\s*/, '').replace(/\s+/g, ' ').trim() });
  }
  return zones;
}

const geoCache = cacheFile && existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, 'utf8')) : {};
async function lookup(place, state) {
  const key = `${place}|${state}`;
  if (key in geoCache) return geoCache[key];
  const q = `${place}, ${state === 'Wilayah Persekutuan' ? '' : `${state}, `}Malaysia`;
  const r = await fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&countrycodes=my&format=json&limit=1`, { headers: { 'User-Agent': 'halalpinit-data-script' } });
  const [hit] = await r.json();
  await sleep(1100);
  geoCache[key] = hit ? [+(+hit.lat).toFixed(4), +(+hit.lon).toFixed(4)] : null;
  if (cacheFile) writeFileSync(cacheFile, JSON.stringify(geoCache));
  return geoCache[key];
}

const MONTHS = { jan: 1, feb: 2, mac: 3, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, ogo: 8, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, dis: 12, dec: 12 };
const hm = (t) => String(t).slice(0, 5);
async function timetable(zone, from, to, tries = 4) {
  for (let i = 1; ; i++) {
    try { return await timetableOnce(zone, from, to); } catch (e) { if (i >= tries) throw e; console.log('  retry', zone, e.message); await sleep(10000 * i); }
  }
}
async function timetableOnce(zone, from, to) {
  const r = await fetch(`${ESOLAT}?r=esolatApi/takwimsolat&period=duration&zone=${zone}`, { method: 'POST', body: new URLSearchParams({ datestart: from, dateend: to }) });
  const j = JSON.parse(await r.text());
  if (!Array.isArray(j.prayerTime)) throw new Error(`no times (${JSON.stringify(j).slice(0, 80)})`);
  return j.prayerTime.map((d) => {
    const [dd, mon, yy] = d.date.split('-');
    const date = `${yy}-${String(MONTHS[mon.slice(0, 3).toLowerCase()]).padStart(2, '0')}-${dd}`;
    return [date, hm(d.fajr), hm(d.syuruk), hm(d.dhuhr), hm(d.asr), hm(d.maghrib), hm(d.isha)];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(out, { recursive: true });
  const now = new Date(Date.now() + 8 * 3600e3);
  const y = now.getUTCFullYear(), m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const zones = await zoneList();
  console.log(zones.length, 'zones');
  for (const z of zones) {
    const names = (EXTRA[z.code] || []).concat(EXTRA[z.code] && ['MLK01', 'PNG01', 'WLY02', 'KDH07', 'PRK07', 'SBH06', 'SWK09', 'JHR01', 'PHG01'].includes(z.code) ? []
      : z.areas.split(',').map((s) => s.replace(/\(.*?\)/g, '').replace(/^(Daerah|Bandar|Mukim)\s+/i, '').trim()).filter((s) => s && !/bahagian|zon khas|seluruh/i.test(s)));
    const points = [];
    for (const n of [...new Set(names)]) {
      const p = await lookup(n, z.state);
      if (p && p[0] > 0.8 && p[0] < 7.5 && p[1] > 99.5 && p[1] < 119.5) points.push(p);
      else console.log('  no point for', z.code, n);
    }
    z.points = points;
    z.auto = !MANUAL_ONLY.includes(z.code);
    const file = join(out, `${z.code}.json`);
    if (process.env.RESUME && existsSync(file)) { console.log(z.code, points.length, 'points (kept)'); continue; }
    const rows = [...await timetable(z.code, `${y}-${m}-01`, `${y}-12-31`)];
    await sleep(1500);
    // JAKIM publishes next year zone by zone; a zone without it yet keeps this year only (the app then hides the pill after 31 Dec).
    rows.push(...await timetable(z.code, `${y + 1}-01-01`, `${y + 1}-12-31`, 1).catch(() => { console.log('  no next year yet for', z.code); return []; }));
    await sleep(1500);
    writeFileSync(join(out, `${z.code}.json`), JSON.stringify(rows));
    console.log(z.code, points.length, 'points', rows.length, 'days', rows[0]?.[0], '→', rows.at(-1)?.[0]);
  }
  writeFileSync(join(out, 'zones.json'), JSON.stringify(zones));
}
