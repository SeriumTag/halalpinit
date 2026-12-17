// Run (node scripts/prayer-times-sg.mjs) to refresh public/prayer-times-sg.js from MUIS's Muslim Prayer Timetable on data.gov.sg.
// Run it again once MUIS publishes a new year; until then the app works out the missing days itself (public/prayer-time.js).
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// The "consolidated" dataset holds every published year; a new yearly one is added here when MUIS publishes it.
const DATASETS = ['d_a6a206cba471fe04b62dd886ef5eaf22'];
const COLS = ['Subuh', 'Syuruk', 'Zohor', 'Asar', 'Maghrib', 'Isyak'];

/** "5:39" or "05:39" or "1:04 pm" style → "05:39" / "13:04". Older years use 12-hour times without am/pm. */
function hhmm(v, col) {
  const m = String(v).trim().match(/^(\d{1,2})[:.](\d{2})/);
  if (!m) throw new Error(`bad time ${v}`);
  let h = +m[1];
  if (h < 12 && ['Zohor', 'Asar', 'Maghrib', 'Isyak'].includes(col) && !(col === 'Zohor' && h >= 11)) h += 12;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

export async function fetchTable() {
  const rows = new Map();
  for (const id of DATASETS) {
    let url = `https://data.gov.sg/api/action/datastore_search?resource_id=${id}&limit=1000`;
    while (url) {
      const r = await fetch(url);
      const j = await r.json();
      if (!j.success) throw new Error(JSON.stringify(j.error));
      for (const x of j.result.records) {
        const d = new Date(x.Date);
        const date = /^\d{4}-\d{2}-\d{2}$/.test(x.Date) ? x.Date : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        rows.set(date, [date, ...COLS.map((c) => hhmm(x[c], c))]);
      }
      url = j.result.records.length === 1000 ? `https://data.gov.sg${j.result._links.next}` : null;
      await new Promise((res) => setTimeout(res, 1500));
    }
  }
  return [...rows.values()].sort((a, b) => a[0].localeCompare(b[0]));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const all = await fetchTable();
  const from = `${new Date().getFullYear()}-01-01`;
  const rows = all.filter((r) => r[0] >= from);
  writeFileSync(join(root, 'public/prayer-times-sg.js'),
    '// MUIS Muslim Prayer Timetable (data.gov.sg, Singapore Open Data Licence): [date, Subuh, Syuruk, Zohor, Asar, Maghrib, Isyak].\n' +
    `// Made by scripts/prayer-times-sg.mjs on ${new Date().toISOString().slice(0, 10)}. Run it again when MUIS publishes a new year.\n` +
    `export const PRAYER_TIMES_SG = [\n  ${rows.map((r) => JSON.stringify(r)).join(',\n  ')}\n];\n`);
  console.log(rows.length, 'days from', rows[0]?.[0], 'to', rows.at(-1)?.[0], '| all years', all.length);
}
