// Singapore prayer times: MUIS's published timetable when it has the day, otherwise worked out from the sun.
// No DOM here, so the tests can run it.

export const PRAYERS = ['Subuh', 'Syuruk', 'Zohor', 'Asar', 'Maghrib', 'Isyak'];
const LAT = 1.3521, LNG = 103.8198, TZ = 8; // Singapore
// Minutes added to the sun-based times so they match MUIS's published ones (tuned on 2024–2026, see test/prayer-time.test.js).
export const OFFSET = { Subuh: -0.05, Syuruk: 0, Zohor: 1, Asar: 0.1, Maghrib: 0.05, Isyak: 0 };

const rad = (d) => (d * Math.PI) / 180, deg = (r) => (r * 180) / Math.PI;
const fix = (a, b) => ((a % b) + b) % b;

/** Sun declination (degrees) and equation of time (hours) for a Julian day. */
function sun(jd) {
  const D = jd - 2451545.0;
  const g = fix(357.529 + 0.98560028 * D, 360);
  const q = fix(280.459 + 0.98564736 * D, 360);
  const L = fix(q + 1.915 * Math.sin(rad(g)) + 0.020 * Math.sin(rad(2 * g)), 360);
  const e = 23.439 - 0.00000036 * D;
  const RA = fix(deg(Math.atan2(Math.cos(rad(e)) * Math.sin(rad(L)), Math.cos(rad(L)))) / 15, 24);
  return { decl: deg(Math.asin(Math.sin(rad(e)) * Math.sin(rad(L)))), eqt: q / 15 - RA };
}
const julian = (y, m, d) => {
  if (m <= 2) { y -= 1; m += 12; }
  const A = Math.floor(y / 100), B = 2 - A + Math.floor(A / 4);
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + B - 1524.5;
};

/** Sun-based times for a Singapore date "YYYY-MM-DD", in decimal hours of Singapore time (no offsets, no rounding). */
export function sunTimes(date) {
  const [y, m, d] = date.split('-').map(Number);
  const jd = julian(y, m, d) - LNG / 360;
  const at = (t) => sun(jd + t / 24);
  const noon = (t) => fix(12 - at(t).eqt, 24) + TZ - LNG / 15; // local mid-day
  const T = (angle, t) => { // hours from mid-day until the sun is `angle` degrees below the horizon
    const { decl } = at(t);
    return deg(Math.acos((-Math.sin(rad(angle)) - Math.sin(rad(decl)) * Math.sin(rad(LAT))) / (Math.cos(rad(decl)) * Math.cos(rad(LAT))))) / 15;
  };
  const asrAngle = (t) => { const { decl } = at(t); return -deg(Math.atan(1 / (1 + Math.tan(rad(Math.abs(LAT - decl)))))); };
  const z = noon(12);
  return {
    Subuh: z - T(20, 5), Syuruk: z - T(0.833, 6), Zohor: z,
    Asar: z + T(asrAngle(15), 15), Maghrib: z + T(0.833, 18), Isyak: z + T(18, 18)
  };
}

const pad = (n) => String(n).padStart(2, '0');
const clock = (h) => { const m = Math.ceil(h * 60 - 1e-9); return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };

/**
 * Times for a date: from the table (MUIS or JAKIM rows) when it has the day. Otherwise worked out for Singapore (estimated: true),
 * or null when `estimate` is false (Malaysia: better nothing than the wrong zone's sun).
 */
export function timesFor(date, table = [], estimate = true) {
  const row = table.find((r) => r[0] === date);
  if (row) return { date, estimated: false, times: Object.fromEntries(PRAYERS.map((p, i) => [p, row[i + 1]])) };
  if (!estimate) return null;
  const s = sunTimes(date);
  return { date, estimated: true, times: Object.fromEntries(PRAYERS.map((p) => [p, clock(s[p] + OFFSET[p] / 60)])) };
}

/** Today's date and the minutes since midnight in Singapore, whatever the phone's time zone. */
export function sgNow(now = new Date()) {
  const t = new Date(now.getTime() + TZ * 3600e3);
  return { date: t.toISOString().slice(0, 10), minutes: t.getUTCHours() * 60 + t.getUTCMinutes() };
}
const addDay = (date) => new Date(Date.parse(`${date}T00:00:00Z`) + 86400e3).toISOString().slice(0, 10);
const toMin = (hm) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };

/** The next prayer (Syuruk is not a prayer, so it is skipped): { name, time, inMinutes, today, tomorrow }, or null with no times. */
export function nextPrayer(now = new Date(), table = [], estimate = true) {
  const { date, minutes } = sgNow(now);
  const today = timesFor(date, table, estimate);
  if (!today) return null;
  for (const p of PRAYERS) {
    if (p === 'Syuruk') continue;
    const at = toMin(today.times[p]);
    if (at > minutes) return { name: p, time: today.times[p], inMinutes: at - minutes, today };
  }
  const tomorrow = timesFor(addDay(date), table, estimate);
  if (!tomorrow) return null;
  return { name: 'Subuh', time: tomorrow.times.Subuh, inMinutes: 24 * 60 - minutes + toMin(tomorrow.times.Subuh), today, tomorrow: true };
}

/**
 * The JAKIM zone for a spot: the zone with the nearest town point, within `maxKm`. Special zones (mountain tops) are only picked by hand.
 * `zones`: [{ code, state, areas, points: [[lat, lng]], auto }].
 */
export function zoneFor(lat, lng, zones, maxKm = 60) {
  let best = null, bestKm = Infinity;
  for (const z of zones) {
    if (z.auto === false) continue;
    for (const [a, b] of z.points || []) {
      const km = Math.hypot((a - lat) * 111.2, (b - lng) * 111.2 * Math.cos((lat * Math.PI) / 180));
      if (km < bestKm) { bestKm = km; best = z; }
    }
  }
  return bestKm <= maxKm ? best : null;
}
