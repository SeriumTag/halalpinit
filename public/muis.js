// Turns the MUIS halal list (github.com/msocietyhq/muis-datasets-unofficial, MIT) into places for the map.
// No DOM here, so the tests can run it in Node.

export const MUIS_URL = 'https://raw.githubusercontent.com/msocietyhq/muis-datasets-unofficial/main/halal-directory/data.json';
// A second copy of the same MUIS list, refreshed daily (no coordinates). It catches certificates newer than the first.
export const MUIS_DAILY_URL = 'https://raw.githubusercontent.com/zootato/singapore-halal-establishments/main/halal_establishments.json';

/** An entry of the daily list, in the shape of the first list. */
export function fromDaily(e) {
  if (!e) return null;
  return {
    certificate_number: e.number, name: e.name, address: e.address, postal_code: e.postal, coordinates: null,
    scheme: { name: e.scheme }, sub_scheme: { name: e.type }, type: { name: 'Default' }
  };
}

/**
 * Both lists as one, each certificate once (the first list wins: it has coordinates). Entries with no coordinates
 * borrow them from another entry at the same postal code, which in Singapore is the same building.
 */
export function mergeLists(main, daily) {
  const byCert = new Map();
  for (const e of [...(main || []), ...(daily || []).map(fromDaily)]) {
    const p = fromMuis(e);
    if (p && !byCert.has(p.cert)) byCert.set(p.cert, p);
  }
  const places = [...byCert.values()];
  const at = new Map();
  for (const e of main || []) if (e?.coordinates?.lat && /^\d{6}$/.test(e.postal_code || '')) at.set(e.postal_code, e.coordinates);
  for (const p of places) if (p.lat === null && at.has(p.postal)) Object.assign(p, { lat: at.get(p.postal).lat, lng: at.get(p.postal).lng });
  return places;
}

// Kinds of eating places on the list, and the map type each becomes. Anything else is left out:
// catering companies and central kitchens (no dine-in), and staff canteens (closed to the public).
const KINDS = {
  'Restaurant': 'restaurant', 'Hawker': 'stall', 'Snack Bar / Bakery': 'cafe', 'Food Kiosk': 'stall',
  'Canteen': 'stall', 'Food Station': 'stall', 'Halal Section': 'restaurant'
};
const FASTFOOD = /\b(kfc|mcdonald'?s|burger king|a&w|4 ?fingers|texas chicken|popeyes|jollibee|subway|pizza hut|domino'?s|long john|mos burger|wingstop|shake shack|carl'?s jr|arnold'?s|nene chicken|chicken up|marry brown)\b/i;
const BAKERY = /bak(e|er|ery|ing)|bread|\bbuns?\b|cake|dough|pastr|patisserie|boulang|donut|croissant|tart\b|puff/i;
const DESSERT = /ice ?cream|gelato|dessert|waffle|bingsu|chendol|cendol|mr bean|frozen|yogh?urt|boba|bubble tea|chatime|koi\b|liho|gong cha|each a cup/i;
const NOT_DINE_IN = /\b(catering|caterers?|central kitchen|cloud kitchen|factory|wholesale)\b/i;

/** "DOUGH CULTURE PTE. LTD." → "Dough Culture"; names already in mixed case are kept. */
export function tidyName(raw) {
  let s = String(raw || '').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 2; i++) s = s.replace(/[\s,.]*(pte\.?\s*ltd\.?|private limited|sdn\.?\s*bhd\.?|l\.?l\.?p\.?|limited|\(s\))\s*$/i, '').trim();
  return (/[a-z]/.test(s) ? s : titleCase(s)).slice(0, 80).trim();
}

/** "930 YISHUN AVENUE 2 #B1-10" → "930 Yishun Avenue 2 #B1-10". Short words with no vowels (KFC, BBQ, NTU) stay in capitals. */
export function titleCase(s) {
  return String(s || '').split(' ').map((w) => {
    if (/\d/.test(w) && !/^\d+[a-z]{3,}/i.test(w)) return w; // units, postal codes, "S8"
    if (/^(mr|mrs|ms|dr|st|jln|blk|ave)\.?$/i.test(w)) return w[0].toUpperCase() + w.slice(1).toLowerCase();
    if (w.length <= 4 && !/[aeiouy]/i.test(w)) return w.toUpperCase();
    return w.toLowerCase().replace(/(^|[^a-z'’])([a-z])/g, (m, a, b) => a + b.toUpperCase());
  }).join(' ');
}

/** The unit ("#B1-10") and level (-1) in an address. No unit means the ground floor. */
export function unitAndLevel(address) {
  const a = String(address || '');
  const m = /#\s*(B?)(\d{1,3})(?:\s*-\s*([A-Z0-9/]+))?/i.exec(a);
  if (m) {
    const n = parseInt(m[2], 10);
    const level = m[1] ? -Math.max(1, n) : Math.max(1, n);
    const unit = `#${m[1].toUpperCase()}${m[2]}${m[3] ? `-${m[3].toUpperCase()}` : ''}`.slice(0, 16);
    return { unit, level: level > 120 ? 1 : level < -9 ? -1 : level };
  }
  const b = /\bBASEMENT\s*(\d)/i.exec(a);
  return { unit: '', level: b ? -parseInt(b[1], 10) : 1 };
}

function typeOf(kind, name) {
  if (FASTFOOD.test(name)) return 'fastfood';
  if (kind === 'Snack Bar / Bakery') return BAKERY.test(name) ? 'bakery' : DESSERT.test(name) ? 'dessert' : 'cafe';
  return KINDS[kind];
}

/** One list entry as a place for admin_muis_import, or null when it does not belong on the map. */
export function fromMuis(e) {
  if (!e || e.scheme?.name !== 'Eating Establishment' || e.type?.name === 'Virtual Brand') return null;
  const kind = e.sub_scheme?.name;
  if (!KINDS[kind]) return null;
  const name = tidyName(e.name);
  if (name.length < 2 || NOT_DINE_IN.test(name) || !e.certificate_number) return null;
  const { unit, level } = unitAndLevel(e.address);
  const c = e.coordinates || {};
  return {
    cert: String(e.certificate_number),
    name,
    address: titleCase(String(e.address || '').replace(/\s+/g, ' ').trim()).slice(0, 200),
    postal: /^\d{6}$/.test(e.postal_code || '') ? e.postal_code : '',
    unit, level,
    type: typeOf(kind, name),
    lat: typeof c.lat === 'number' ? c.lat : null,
    lng: typeof c.lng === 'number' ? c.lng : null
  };
}
