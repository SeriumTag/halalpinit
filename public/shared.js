// Shared by the app (browser) and the page functions (Netlify). No browser- or Node-only code here.
import { MALLS_MY } from './malls-my.js';
import { PRAYER_SG } from './prayer-sg.js';

export const TYPES = {
  restaurant: { label: 'Restaurant', icon: '🍛' },
  stall: { label: 'Hawker / Food Court', icon: '🍜' },
  cafe: { label: 'Cafe', icon: '☕' },
  fastfood: { label: 'Fast Food', icon: '🍔' },
  grill: { label: 'Grill & BBQ', icon: '🍢' },
  seafood: { label: 'Seafood', icon: '🦐' },
  dessert: { label: 'Dessert', icon: '🍨' },
  bakery: { label: 'Bakery', icon: '🥐' }
};
export const CERT_BODIES = ['MUIS', 'JAKIM', 'Other'];

/** "What kind of place is this?": what it sells and where it is, as the community answers it (up to 3 each, once).
 *  Same keys and order as _kind_list() in supabase/migrations/20270102000001_tidy_kinds.sql (new ones go at the end): a tie goes to the earlier one. */
export const PLACE_KINDS = [
  ['mall', 'Shopping Mall / Centre', '🛍️'], ['hawker', 'Hawker / Food Court', '🍜'], ['restaurant', 'Restaurant', '🍽️'],
  ['cafe', 'Cafe', '☕'], ['kopitiam', 'Coffee Shop / Kopitiam', '🍵'], ['kiosk', 'Kiosk / Container Stall', '🥡'],
  ['market', 'Market', '🧺'], ['mrt', 'MRT / Bus Interchange', '🚇'], ['airport', 'Airport', '✈️'],
  ['hotel', 'Hotel', '🏨'], ['petrol', 'Petrol Station / Rest Stop (R&R)', '⛽'], ['hospital', 'Hospital', '🏥'],
  ['school', 'School', '🏫'], ['office', 'Office / Industrial Building', '🏢'], ['street', 'Street Stall / Warung / Gerai', '⛺'],
  ['drive_through', 'Drive-through', '🚦'], ['cloud_kitchen', 'Cloud Kitchen (delivery only)', '🛵'], ['popup_store', 'Pop-up Store / Event Booth', '🎪'],
  ['push_cart', 'Push-cart / Bike Cart', '🛒'], ['night_market', 'Night Market / Bazaar', '🌙'], ['vending', 'Vending Machine', '🤖'],
  ['food_truck', 'Food Truck / Van / Car', '🚚'], ['boat', 'Boat', '⛵'], ['hdb', 'HDB / Apartment / Condo', '🏠'],
  ['home', 'Home-based', '🏡'], ['mosque', 'Mosque', '🕌'], ['supermarket', 'Supermarket', '🏪'],
  ['park', 'Park / Beach', '🏖️'], ['fastfood', 'Fast Food', '🍔'], ['grill', 'Grill & BBQ', '🍢'],
  ['seafood', 'Seafood', '🦐'], ['dessert', 'Dessert', '🍨'], ['bakery', 'Bakery', '🥐']
];
/** The same kinds under headings, for the pin form and the filter. The first group shows straight away in the form. */
export const KIND_GROUPS = [
  ['Places to eat', ['restaurant', 'hawker', 'kopitiam', 'cafe', 'fastfood', 'grill', 'seafood', 'dessert', 'bakery']],
  ['Stalls and sellers', ['kiosk', 'street', 'market', 'night_market', 'popup_store', 'push_cart', 'food_truck', 'boat', 'vending', 'drive_through', 'cloud_kitchen', 'home']],
  ['Where it is', ['mall', 'hdb', 'mrt', 'airport', 'petrol', 'hotel', 'hospital', 'school', 'office', 'mosque', 'supermarket', 'park']]
];
/** Kinds that move around, so the pin is only their usual spot. */
export const MOVING_KINDS = ['push_cart', 'food_truck', 'boat'];
export const PLACE_KIND_MAX = 3;
export const kindOf = (key) => PLACE_KINDS.find(([k]) => k === key) || null;
export const kindLabel = (key) => kindOf(key)?.[1] || '';
/** What the place already tells us, before anyone answers: its mall or MRT station, then its type. At most 3. */
const TYPE_KIND = { restaurant: 'restaurant', stall: 'hawker', cafe: 'cafe', fastfood: 'fastfood', grill: 'grill', seafood: 'seafood', dessert: 'dessert', bakery: 'bakery' };
/** The type (and so the map icon) of a new pin, from the kinds picked: the first place to eat, else a stall, else a restaurant. '' with none. */
export function typeFromKinds(kinds) {
  if (!kinds?.length) return '';
  const type = Object.keys(TYPE_KIND);
  const eat = kinds.find((k) => KIND_GROUPS[0][1].includes(k));
  if (eat) return type.find((t) => TYPE_KIND[t] === eat) || 'stall'; // a kopitiam is stalls too
  return kinds.some((k) => KIND_GROUPS[1][1].includes(k)) ? 'stall' : 'restaurant';
}
export function knownKinds(p) {
  const s = spotOf(p);
  return [s?.icon === '🛍️' && 'mall', s?.icon === '🚇' && 'mrt', TYPE_KIND[p?.type]].filter(Boolean).slice(0, PLACE_KIND_MAX);
}
/** The kind a place shows: the community's top pick, or else what the place already tells us. */
export const kindShown = (p) => (kindOf(p?.kindTop) ? p.kindTop : knownKinds(p)[0] || null);
/** Up to 3 kinds to show: the community's most picked (ties in list order), or else what the place already tells us. */
export function kindsShown(p) {
  const voted = kindTotals(p?.kinds).map(([k]) => k);
  return (voted.length ? voted : knownKinds(p)).slice(0, PLACE_KIND_MAX);
}
/** "🛍️ Shopping Mall · ☕ Cafe", or '' when nothing is known. */
export const kindText = (p) => kindsShown(p).map((k) => `${kindOf(k)[2]} ${kindOf(k)[1]}`).join(' · ');
/** The most picked first (ties in list order), as [key, count]. */
export const kindTotals = (counts) => Object.entries(counts || {}).filter(([k, n]) => kindOf(k) && n > 0)
  .sort((a, b) => b[1] - a[1] || PLACE_KINDS.findIndex(([k]) => k === a[0]) - PLACE_KINDS.findIndex(([k]) => k === b[0]));

/** Food words for search: a category's name or any of its words finds places with any of its words (in the name,
 *  note, type or Food Moments). Local names included. Lower case; phrases are fine ("kway teow"). */
export const FOOD_WORDS = [
  ['rice', 'Rice', '🍚', ['rice', 'nasi', 'briyani', 'biryani', 'claypot', 'lemak', 'padang', 'kandar']],
  ['noodles', 'Noodles', '🍜', ['noodle', 'mee', 'laksa', 'ramen', 'udon', 'soba', 'kway teow', 'kuey teow', 'bee hoon', 'meehoon', 'mee hoon', 'hor fun', 'pho', 'bakmi', 'lamian', 'la mian']],
  ['western', 'Western', '🍔', ['western', 'burger', 'steak', 'pasta', 'chop', 'fish and chips', 'fish & chips', 'spaghetti', 'carbonara', 'sandwich']],
  ['indian', 'Indian', '🍛', ['indian', 'prata', 'paratha', 'briyani', 'biryani', 'tandoori', 'naan', 'thosai', 'dosa', 'masala', 'murtabak', 'tikka', 'mamak']],
  ['malay', 'Malay', '🍛', ['malay', 'nasi', 'rendang', 'lemak', 'padang', 'penyet', 'mee rebus', 'lontong', 'soto', 'sambal']],
  ['chinese', 'Chinese', '🥟', ['chinese', 'dim sum', 'dumpling', 'zi char', 'tze char', 'chicken rice', 'wonton', 'bao', 'hotpot', 'hot pot', 'mala', 'xiao long']],
  ['japanese', 'Japanese', '🍣', ['japanese', 'sushi', 'ramen', 'udon', 'donburi', 'katsu', 'bento', 'teriyaki', 'tempura', 'takoyaki', 'yakitori']],
  ['korean', 'Korean', '🥘', ['korean', 'kimchi', 'bibimbap', 'tteok', 'bulgogi', 'kbbq', 'jjigae', 'ramyeon']],
  ['thai', 'Thai', '🍲', ['thai', 'tom yum', 'tomyam', 'tom yam', 'pad thai', 'mookata', 'green curry']],
  ['middle_eastern', 'Middle Eastern', '🥙', ['middle eastern', 'arab', 'turkish', 'kebab', 'shawarma', 'mandi', 'kabsa', 'falafel', 'hummus', 'lebanese', 'yemen', 'persian']],
  ['indonesian', 'Indonesian', '🍢', ['indonesian', 'penyet', 'bakso', 'rawon', 'gado', 'nasi goreng', 'mie goreng', 'ayam bakar']],
  ['seafood', 'Seafood', '🦐', ['seafood', 'fish', 'prawn', 'crab', 'sotong', 'squid', 'lala', 'ikan', 'udang', 'ketam', 'oyster']],
  ['chicken', 'Chicken', '🍗', ['chicken', 'ayam', 'wings', 'drumstick']],
  ['satay', 'Satay & BBQ', '🍢', ['satay', 'sate', 'bbq', 'barbecue', 'grill', 'skewer', 'ikan bakar', 'mookata']],
  ['pizza', 'Pizza', '🍕', ['pizza', 'calzone']],
  ['dessert', 'Dessert', '🍨', ['dessert', 'ice cream', 'gelato', 'cendol', 'chendol', 'ais kacang', 'bingsu', 'waffle', 'cake', 'pudding', 'kueh', 'kuih', 'tart']],
  ['bakery', 'Bakery', '🥐', ['bakery', 'bread', 'bun', 'croissant', 'pastry', 'donut', 'doughnut']],
  ['coffee', 'Coffee & tea', '☕', ['coffee', 'kopi', 'latte', 'tea', 'teh', 'cafe', 'café', 'espresso', 'matcha']],
  ['breakfast', 'Breakfast', '🍳', ['breakfast', 'brunch', 'toast', 'kaya', 'pancake']]
];
/** Words that name a kind of place, as kind keys: people's answers count too. */
const KIND_WORDS = {
  mall: ['mall', 'shopping mall', 'shopping centre', 'shopping center'], hawker: ['hawker', 'hawker centre', 'hawker center', 'food court', 'foodcourt'],
  restaurant: ['restaurant'], cafe: ['cafe', 'café'], kopitiam: ['kopitiam', 'coffee shop', 'coffeeshop'], fastfood: ['fast food'], grill: ['grill', 'bbq'],
  seafood: ['seafood'], dessert: ['dessert'], bakery: ['bakery'], kiosk: ['kiosk', 'container'], street: ['street food', 'roadside', 'warung', 'gerai'],
  market: ['market', 'pasar'], night_market: ['night market', 'pasar malam', 'pasar', 'market', 'bazaar', 'bazar'],
  popup_store: ['pop-up', 'pop up', 'popup', 'pop-up store', 'pop up store', 'booth', 'event booth'],
  push_cart: ['push-cart', 'push cart', 'pushcart', 'bicycle cart', 'bike cart', 'motorbike cart'],
  food_truck: ['food truck', 'foodtruck', 'van', 'food van', 'car boot', 'carboot', 'pop-up vehicle', 'pop up vehicle'], boat: ['boat', 'floating market'],
  vending: ['vending', 'vending machine'], drive_through: ['drive-through', 'drive through', 'drive thru', 'drive-thru'], cloud_kitchen: ['cloud kitchen'],
  home: ['home-based', 'home based', 'homebased', 'home cook', 'home baker'], hdb: ['hdb', 'void deck', 'apartment', 'condo'], mrt: ['mrt', 'bus interchange'],
  airport: ['airport'], petrol: ['petrol', 'rest stop', 'r&r', 'rnr', 'rest area'], hotel: ['hotel'], hospital: ['hospital'], school: ['school'],
  office: ['office', 'industrial'], mosque: ['mosque', 'masjid'], supermarket: ['supermarket'], park: ['park', 'beach'] };
/** Words that mean one of our pin types, so its type key is searched too. */
const TYPE_WORDS = { stall: ['hawker', 'food court', 'stall'], fastfood: ['fast food'], grill: ['grill', 'bbq'], dessert: ['dessert'], bakery: ['bakery'], seafood: ['seafood'], cafe: ['cafe', 'café'] };
/** What search box text means as food: { cat, terms, kinds }. A category's name or one of its words gives the
 *  category and all its words; otherwise just the text itself. */
export function foodTerms(q) {
  const t = String(q || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const one = t.replace(/s$/, '');
  const cat = t.length >= 2 ? FOOD_WORDS.find(([k, label, , words]) => [k.replace('_', ' '), label.toLowerCase(), ...words].some((w) => w === t || w === one || w.replace(/s$/, '') === one)) : null;
  const terms = new Set([t]);
  if (cat) for (const w of cat[3]) terms.add(w);
  const kinds = Object.entries(KIND_WORDS).filter(([, ws]) => ws.includes(t) || ws.includes(one)).map(([k]) => k);
  for (const [type, ws] of Object.entries(TYPE_WORDS)) if (ws.includes(t) || ws.includes(one)) terms.add(type);
  return { cat: cat ? { key: cat[0], label: cat[1], icon: cat[2] } : null, terms: [...terms].filter((w) => w.length >= 2), kinds };
}

/** '' when the level is not given: a home-based seller's is never shown. */
export const levelName = (n) => (n == null ? '' : n < 0 ? `Basement ${-n}` : n === 0 ? 'Ground' : `Level ${n}`);

/** Links that open a place in each navigation app. */
export function navLinks(p) {
  const at = `${p.lat},${p.lng}`;
  return {
    google: `https://www.google.com/maps/dir/?api=1&destination=${at}`,
    waze: `https://waze.com/ul?ll=${at}&navigate=yes`,
    apple: `https://maps.apple.com/?daddr=${at}&q=${encodeURIComponent(p.name)}`,
    other: `geo:${at}?q=${at}(${encodeURIComponent(p.name)})`
  };
}

/** Shown wherever a Muslim-friendly place that sells alcohol is: the form, its card, its web page and shared pictures. */
export const WASWAS = 'Halal meat, but alcohol is sold here. If you are waswas (in doubt), do not eat here.';

/** The note where the food is Muslim-friendly and no alcohol is sold. */
export const FRIENDLY_NOTE = 'Muslim-friendly food. Not halal certified and not Muslim-owned, so ask the shop if unsure.';
/** Whether a Muslim-friendly place sells alcohol. Not known counts as yes, so the warning is never missed. */
export const sellsAlcohol = (p) => Boolean(p.muslimFriendly) && p.sellsAlcohol !== false;
/** The note for a Muslim-friendly place: the alcohol warning, or the softer one. '' for other places. */
export const friendlyNote = (p) => (!p.muslimFriendly ? '' : sellsAlcohol(p) ? `🍷 ${WASWAS}` : FRIENDLY_NOTE);

/** Short words for what is known about a place's halal status. */
export function badgeText(p) {
  const out = [];
  if (p.certified) {
    const by = p.certBody && p.certBody !== 'Other' ? ` by ${p.certBody}` : '';
    out.push({ kind: 'certified', text: `Halal certified${by}`, sure: p.certifiedConfirmed, count: p.votes?.certified || 0 });
  }
  if (p.muslimOwned) out.push({ kind: 'muslim', text: 'Muslim-owned', sure: p.muslimConfirmed, count: p.votes?.muslim_owned || 0 });
  if (p.muslimFriendly) out.push({ kind: 'friendly', text: sellsAlcohol(p) ? 'Muslim-friendly (alcohol sold)' : 'Muslim-friendly', sure: p.friendlyConfirmed, count: p.votes?.muslim_friendly || 0 });
  return out.map((b) => ({ ...b, note: p.ownerConfirmed && b.sure ? 'Owner confirmed' : b.sure ? 'Confirmed' : 'Not confirmed yet' }));
}

/** Singapore shopping malls by postal code. A place whose address ends in one of these is inside that mall. */
export const MALLS = {
  // North
  '738099': 'Causeway Point', '737737': 'Woods Square', '738623': 'Marsiling Mall', '769098': 'Northpoint City', '768019': 'Northpoint City South Wing',
  '750133': 'Canberra Plaza', '757713': 'Sun Plaza', '758459': 'Sembawang Shopping Centre',
  // Orchard & Central
  '238801': 'ION Orchard', '238872': 'Ngee Ann City / Takashimaya', '238873': 'Ngee Ann City / Takashimaya',
  '238859': 'Paragon', '238895': '313@somerset', '238896': 'Orchard Central', '238839': 'Plaza Singapura',
  '179105': 'Funan', '188021': 'Bugis Junction', '188067': 'Bugis+', '038983': 'Suntec City', '039594': 'Marina Square',
  '018956': 'The Shoppes at Marina Bay Sands', '098585': 'VivoCity', '208539': 'City Square Mall', '237994': 'Great World',
  '059413': 'Chinatown Point',
  // West
  '608549': 'Jem', '608532': 'Westgate', '609601': 'IMM Building', '648886': 'Jurong Point', '648331': 'Jurong Point',
  '689812': "Lot One Shoppers' Mall", '678278': 'Hillion Mall', '658713': 'West Mall',
  // East
  '819666': 'Jewel Changi Airport', '529510': 'Tampines Mall', '529536': 'Tampines 1', '529509': 'Century Square',
  '467360': 'Bedok Mall', '449269': 'Parkway Parade', '486038': 'Changi City Point', '519612': 'Pasir Ris Mall',
  '519599': 'Downtown East',
  // North-East
  '556083': 'NEX', '828761': 'Waterway Point', '545078': 'Compass One', '569933': 'AMK Hub', '797653': 'The Seletar Mall'
};

/** MRT stations by postal code: the ones with halal food on the map (from the places' own addresses). */
export const STATIONS = {
  '048618': 'Raffles Place MRT', '138647': 'one-north MRT', '139345': 'Buona Vista MRT', '149729': 'Queenstown MRT',
  '158792': 'Redhill MRT', '188476': 'Bugis MRT', '189562': 'Esplanade MRT', '208699': 'Lavender MRT', '238878': 'Orchard MRT',
  '278995': 'Holland Village MRT', '347694': 'Potong Pasir MRT', '387405': 'Kallang MRT', '388310': 'Aljunied MRT',
  '409006': 'Paya Lebar MRT', '409423': 'Eunos MRT', '416551': 'Kembangan MRT', '519634': 'Pasir Ris MRT',
  '529538': 'Tampines MRT', '529544': 'Tampines MRT', '529888': 'Simei MRT', '545062': 'Sengkang MRT', '579827': 'Bishan MRT',
  '609959': 'Chinese Garden MRT', '648310': 'Pioneer MRT', '649845': 'Lakeside MRT', '649846': 'Boon Lay MRT',
  '659083': 'Bukit Gombak MRT', '659958': 'Bukit Batok MRT', '689715': 'Yew Tee MRT', '689810': 'Choa Chu Kang MRT',
  '737736': 'Woodlands MRT', '738343': 'Woodlands MRT', '738344': 'Admiralty MRT', '738702': 'Kranji MRT',
  '739044': 'Marsiling MRT', '759775': 'Sembawang MRT', '769092': 'Khatib MRT', '769093': 'Yishun MRT'
};

const postal = (address) => { const c = String(address || '').match(/\b\d{6}\b/g); return c ? c[c.length - 1] : ''; };

/** Metres between two points. */
export function metresApart(a, b) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(s));
}

const plainName = (n) => n.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
const MY = MALLS_MY.map(([name, town, state, lat, lng, formerly]) => ({ name: plainName(name), town, state, lat, lng, formerly: formerly || '' }));

/**
 * The mall or MRT station a place is in: { icon, name }, or null. Takes the place (or just its address).
 * Singapore: by postal code (one code is one building). Malaysia: a postcode is a whole district, so a place is in a mall
 * when it is within 120 m of it, or its address names the mall and it is within 5 km (same-name malls in other towns).
 */
export function spotOf(place) {
  const p = typeof place === 'string' ? { address: place } : place || {};
  const c = postal(p.address);
  if (MALLS[c]) return { icon: '🛍️', name: MALLS[c] };
  if (STATIONS[c]) return { icon: '🚇', name: STATIONS[c] };
  if (c || !Number.isFinite(p.lat) || !Number.isFinite(p.lng) || inSingapore(p)) return null;
  const where = squash(p.address);
  let best = null, bestM = Infinity;
  for (const m of MY) {
    const d = metresApart(p, m);
    const named = d < 5000 && squash(m.name).length >= 5 && (where.includes(squash(m.name)) || (m.formerly && where.includes(squash(m.formerly))));
    if ((d <= 120 || named) && d < bestM) { best = m; bestM = d; }
  }
  return best && { icon: '🛍️', name: best.name };
}

/** Just the mall name, or ''. */
export const mallOf = (address) => MALLS[postal(address)] || '';

/** Other names people type for a mall or station. */
const ALSO = {
  'AMK Hub': 'Ang Mo Kio Hub', VivoCity: 'Vivo City', 'Northpoint City': 'North Point', 'Northpoint City South Wing': 'North Point',
  'Tampines 1': 'Tampines One', 'Bugis+': 'Bugis Plus', '313@somerset': '313 Somerset', "Lot One Shoppers' Mall": 'Lot 1',
  'The Shoppes at Marina Bay Sands': 'MBS', 'Jewel Changi Airport': 'Changi Airport', 'IMM Building': 'IMM Jurong',
  'Ngee Ann City / Takashimaya': 'Taka', NEX: 'Serangoon NEX', Jem: 'Jurong East Mall', 'one-north MRT': 'One North MRT'
};
/** Lower case, letters and digits only: "Ang Mo Kio Hub" and "angmokio hub" both become "angmokiohub". */
const squash = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Malls and MRT stations whose name (or other name) contains the search words.
 * Singapore ones come with a postal `code` (the app looks up where its places are); Malaysian ones with `lat`/`lng` and `town`.
 */
export function spotCodes(q) {
  const t = squash(q);
  if (t.length < 3) return [];
  const has = (...names) => names.some((n) => n && squash(n).includes(t));
  return [...Object.entries(MALLS).map(([code, name]) => ({ code, icon: '🛍️', name })),
    ...Object.entries(STATIONS).map(([code, name]) => ({ code, icon: '🚇', name }))]
    .filter((x) => has(x.name, ALSO[x.name]))
    .concat(MY.filter((m) => has(m.name, m.formerly)).map((m) => ({ icon: '🛍️', name: m.name, town: m.town, lat: m.lat, lng: m.lng })));
}

/** Singapore mosques and musollahs, for the 🕌 map layer and search. */
export const PRAYER = PRAYER_SG.map(([kind, name, address, lat, lng, how]) => ({ kind, name, address, lat, lng, how }));
const PRAY_WORDS = { mosque: 'mosque', mosques: 'mosque', masjid: 'mosque', musollah: 'musollah', musolla: 'musollah', musalla: 'musollah', surau: 'musollah', prayerroom: 'musollah', prayer: '', pray: '', solat: '' };

/** Places to pray whose name has the search words ("sultan", "wisma"), or all of a kind ("mosque", "prayer"); nearest to `near` first. */
export function prayerSpots(q, near, list = PRAYER) {
  const t = squash(q);
  if (t.length < 3) return [];
  const kind = PRAY_WORDS[t];
  const hits = list.filter((x) => (kind === undefined ? squash(x.name).includes(t) : !kind || x.kind === kind));
  const d = (x) => (near ? (x.lat - near.lat) ** 2 + (x.lng - near.lng) ** 2 : 0);
  return hits.sort((a, b) => d(a) - d(b));
}

/**
 * A postcode in the search words: 6 digits is Singapore ("529510", "Singapore 529510"), 5 digits is Malaysia ("81100 Johor Bahru").
 * Longer runs of digits (phone numbers) and unit numbers ("#01-23") are not postcodes.
 */
export function postcodeIn(q) {
  const m = String(q || '').match(/(?:^|[^\d#+-])(\d{5,6})(?![\d-])/) || String(q || '').match(/^(\d{5,6})$/);
  if (!m) return null;
  return { code: m[1], country: m[1].length === 6 ? 'sg' : 'my' };
}

/** Postal codes of the malls whose name contains the search words, e.g. "causeway" → ['738099']. */
export function mallCodes(q) {
  return spotCodes(q).filter((x) => x.icon === '🛍️').map((x) => x.code);
}

/**
 * Towns and areas: the middle of the halal places whose address names them (live data, 2026-12-07),
 * plus short forms people type. Bukit Timah uses Beauty World, since Bukit Timah Road runs into town.
 */
export const TOWNS = [
  ['Woodlands', ['WDL'], 1.4360, 103.7866], ['Ang Mo Kio', ['AMK'], 1.3692, 103.8485], ['Yishun', ['YS'], 1.4282, 103.8369],
  ['Tampines', ['TPN', 'TAMP'], 1.3532, 103.9438], ['Toa Payoh', ['TPY'], 1.3329, 103.8490], ['Choa Chu Kang', ['CCK'], 1.3850, 103.7450],
  ['Bukit Batok', ['BB'], 1.3501, 103.7492], ['Bukit Panjang', ['BP'], 1.3802, 103.7642], ['Jurong East', ['JE'], 1.3349, 103.7452],
  ['Jurong West', ['JW'], 1.3396, 103.7067], ['Pasir Ris', ['PR'], 1.3738, 103.9498], ['Punggol', ['PG'], 1.4065, 103.9061],
  ['Sengkang', ['SK'], 1.3920, 103.8937], ['Sembawang', ['SBW'], 1.4482, 103.8196], ['Serangoon', ['SGN'], 1.3507, 103.8719],
  ['Hougang', ['HG'], 1.3725, 103.8886], ['Bedok', ['BDK'], 1.3269, 103.9304], ['Bishan', ['BSH'], 1.3503, 103.8486],
  ['Clementi', ['CTI'], 1.3152, 103.7649], ['Queenstown', ['QT'], 1.2944, 103.8061], ['Bukit Merah', ['BM'], 1.2839, 103.8175],
  ['Geylang', ['GL'], 1.3167, 103.8925], ['Marine Parade', ['MP'], 1.3012, 103.9052], ['Kallang', [], 1.3097, 103.8709],
  ['Whampoa', [], 1.3218, 103.8592], ['Bukit Timah', ['BT'], 1.3417, 103.7758], ['Novena', [], 1.3202, 103.8438],
  ['Changi', [], 1.3407, 103.9836], ['Boon Lay', [], 1.3393, 103.7125], ['Admiralty', [], 1.4404, 103.8016],
  ['Khatib', [], 1.4168, 103.8338], ['Simei', [], 1.3417, 103.9530], ['Marsiling', [], 1.4366, 103.7786],
  ['Yew Tee', [], 1.3974, 103.7474], ['Tiong Bahru', [], 1.2864, 103.8273], ['Bugis', [], 1.2991, 103.8554],
  ['Orchard', [], 1.3015, 103.8369], ['Kembangan', [], 1.3210, 103.9130], ['Eunos', [], 1.3190, 103.8948],
  ['Paya Lebar', [], 1.3188, 103.8926], ['Aljunied', [], 1.3196, 103.8846], ['Potong Pasir', [], 1.3325, 103.8678],
  ['Bendemeer', [], 1.3192, 103.8630], ['Holland Village', [], 1.3109, 103.7953], ['Pioneer', [], 1.3386, 103.6973],
  ['Seletar', [], 1.3914, 103.8762], ['Tuas', [], 1.3216, 103.6567]
].map(([name, short, lat, lng]) => ({ name, short, lat, lng }));

/**
 * Towns matching the search words: the full name by part ("ang mo", "angmokio"), or a short form exactly ("AMK", "wdl").
 * `exact` is the town whose short form was typed, so the rest of the search can use its full name.
 */
export function townsFor(q) {
  const t = squash(q);
  if (t.length < 2) return { towns: [], exact: null };
  const exact = TOWNS.find((x) => x.short.some((s) => squash(s) === t)) || null;
  const towns = TOWNS.filter((x) => x === exact || (t.length >= 3 && squash(x.name).includes(t)));
  return { towns, exact };
}

/** Web address form of a name: "AMK Hub" → "amk-hub", "Lot One Shoppers' Mall" → "lot-one-shoppers-mall". */
export const slugOf = (name) => String(name).toLowerCase().replace(/&/g, ' and ').replace(/['’]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/**
 * Every area with its own page at /halal/<slug>: Singapore towns, malls and MRT stations, and Malaysian malls.
 * Singapore malls and stations are found by postal code (one mall can have several); the rest by map position.
 */
export const AREAS = (() => {
  const list = [], taken = new Set();
  const add = (a, also) => {
    let slug = slugOf(a.name);
    if (taken.has(slug) && also) slug = `${slug}-${slugOf(also)}`;
    if (taken.has(slug)) return;
    taken.add(slug);
    list.push({ ...a, slug });
  };
  for (const t of TOWNS) add({ kind: 'town', icon: '📍', name: t.name, lat: t.lat, lng: t.lng });
  const byName = (codes, kind, icon) => {
    const groups = new Map();
    for (const [code, name] of Object.entries(codes)) groups.set(name, [...(groups.get(name) || []), code]);
    for (const [name, list] of groups) add({ kind, icon, name, codes: list });
  };
  byName(MALLS, 'mall', '🛍️');
  byName(STATIONS, 'station', '🚇');
  const twice = new Set(MY.map((m) => m.name).filter((n, i, all) => all.indexOf(n) !== i));
  for (const m of MY) add({ kind: 'my', icon: '🛍️', name: twice.has(m.name) ? `${m.name} ${m.town}` : m.name, mall: m.name, town: m.town, state: m.state, lat: m.lat, lng: m.lng }, m.town);
  return list;
})();
export const areaBySlug = (slug) => AREAS.find((a) => a.slug === slug) || null;

/** The Singapore town a place is in: the nearest town centre within 2.5 km. */
export function townOf(p) {
  if (!inSingapore(p) || !Number.isFinite(p?.lat)) return null;
  let best = null, bestM = 2500;
  for (const t of TOWNS) { const d = metresApart(p, t); if (d < bestM) { best = t; bestM = d; } }
  return best && AREAS.find((a) => a.kind === 'town' && a.name === best.name);
}

/** The area page for the mall or station a place is in, if any. */
export function spotAreaOf(p) {
  const s = spotOf(p);
  if (!s) return null;
  const c = postal(p.address);
  return AREAS.find((a) => (a.codes ? a.codes.includes(c) : a.kind === 'my' && a.mall === s.name && metresApart(p, a) < 5000)) || null;
}

/** Does this place belong on that area's page? */
export function inArea(p, a) {
  if (a.kind === 'town') return townOf(p)?.slug === a.slug;
  if (a.codes) return a.codes.includes(postal(p.address));
  return spotAreaOf(p)?.slug === a.slug;
}

/** MUIS's own list of halal-certified places in Singapore, for people who want to check for themselves. */
export const MUIS_URL = 'https://halal.muis.gov.sg/halal/establishments';

/** A Singapore place: a 6-digit postal code at the end of the address, or a spot inside Singapore. */
// The middle of the Johor Strait, west to east ([lng, lat]): Singapore is south of it, Johor north.
const STRAIT = [[103.55, 1.25], [103.6, 1.32], [103.635, 1.355], [103.66, 1.385], [103.68, 1.42], [103.7, 1.44], [103.72, 1.45], [103.75, 1.455], [103.77, 1.456],
  [103.8, 1.465], [103.82, 1.47], [103.85, 1.455], [103.88, 1.425], [103.92, 1.425], [103.96, 1.42], [104, 1.415], [104.05, 1.39], [104.1, 1.37]];
function straitLat(lng) {
  for (let i = 1; i < STRAIT.length; i++) {
    const [[x0, y0], [x1, y1]] = [STRAIT[i - 1], STRAIT[i]];
    if (lng <= x1) return y0 + ((y1 - y0) * (lng - x0)) / (x1 - x0);
  }
  return STRAIT.at(-1)[1];
}
export function inSingapore(p) {
  if (/\b\d{6}\s*$/.test(String(p?.address || '').trim())) return true;
  return p?.lat >= 1.15 && p?.lat <= 1.48 && p?.lng >= 103.59 && p?.lng <= 104.1 && p.lat < straitLat(p.lng);
}

// Short forms people type in addresses, spelled out: the address service does not know most of them.
const SHORT_WORDS = {
  jln: 'Jalan', jl: 'Jalan', lor: 'Lorong', lrg: 'Lorong', ave: 'Avenue', av: 'Avenue', rd: 'Road', cres: 'Crescent', cresc: 'Crescent', ctrl: 'Central',
  nth: 'North', sth: 'South', upp: 'Upper', bt: 'Bukit', pl: 'Place', tmn: 'Taman', kg: 'Kampung', kpg: 'Kampung', hwy: 'Highway', cct: 'Circuit',
  jb: 'Johor Bahru', kl: 'Kuala Lumpur', pj: 'Petaling Jaya'
};
for (const t of TOWNS) for (const x of t.short) if (x.length >= 3) SHORT_WORDS[x.toLowerCase()] = t.name;
const SHORT_LATER = { st: 'Street', dr: 'Drive', cl: 'Close', ln: 'Lane' }; // not as the first word: St Andrew's, Dr Mahathir
export const spellOut = (t) => String(t).split(' ').map((w, i) => {
  const [, word, end] = w.match(/^([a-z]+)\.?(,?)$/i) || [];
  const full = word && (Object.hasOwn(SHORT_WORDS, word.toLowerCase()) ? SHORT_WORDS[word.toLowerCase()] : i && SHORT_LATER[word.toLowerCase()]);
  return full ? full + end : w;
}).join(' ');
/** A short address without its unit, level, "Blk" and "No", and with its short forms spelled out. */
function tidyAddress(t) {
  const out = spellOut(t
    .replace(/#\s*[a-z]?\d+-\d+[a-z]?/gi, '')
    .replace(/(^|\s)[a-z]?\d{1,2}-\d{2,4}[a-z]?(?=[\s,]|$)/gi, '$1')
    .replace(/\b(unit|level|lvl|floor|flr|tingkat|aras|suite)\s*\d[\d-]*[a-z]?\b\.?/gi, '')
    .replace(/\b(block|blok|blk|no)\b\.?\s*(?=\d)/gi, '')
    .replace(/\s+,/g, ',').replace(/,(\s*,)+/g, ',').replace(/\s+/g, ' ').replace(/^[\s,]+|[\s,]+$/g, ''));
  return out.length > 1 ? out : t;
}

const ADDRESS_NOISE = new Set(['singapore', 'malaysia', 'blk', 'block', 'no']);
const addressWords = (t) => spellOut(String(t || '').replace(/[,.]/g, ' ').replace(/\s+/g, ' ').trim()).toLowerCase().replace(/[^\p{L}\p{N}/ ]/gu, ' ').split(/\s+/).filter((w) => w && !ADDRESS_NOISE.has(w));
const STREET_WORD = /\b(street|avenue|road|drive|lane|crescent|close|place|walk|link|way|rise|view|terrace|grove|central|circuit|highway|jalan|lorong|persiaran|lebuh|lebuhraya|lengkok|taman|kampung|boulevard)\b/i;
/** Does it read like an address: a street word ('street'), and a house number too ('full')? */
export function addressLike(q) {
  const t = tidyAddress(String(q).trim());
  if (!STREET_WORD.test(t)) return '';
  return /^\d+[a-z]?\b/i.test(t) || /\b(blk|block|no\.?)\s*\d/i.test(q) ? 'full' : 'street';
}
/**
 * The found address that fits the typed words best: { at, label, exact, number, score }, or null when none really fits.
 * number: true when only the house number was not found, so `at` is just somewhere on that street.
 */
export function bestAddress(q, found) {
  const code = postcodeIn(q)?.code || '';
  const bare = String(q).replace(code, ' ').replace(/\s+/g, ' ').trim();
  const number = (bare.match(/\b(?:blk|block|blok|no)\b\.?\s*(\d+[a-z]?)\b/i)?.[1] || tidyAddress(bare).match(/^(\d+[a-z]?)\b/i)?.[1] || '').toLowerCase();
  const want = addressWords(tidyAddress(bare));
  if (number && want.includes(number)) want.splice(want.indexOf(number), 1);
  // "road" alone says nothing about which road: at least one telling word must match.
  const telling = want.filter((w) => !STREET_WORD.test(w));
  let best = null;
  for (const a of found) {
    const all = new Set(addressWords([a.name, a.street, a.address].filter(Boolean).join(' ')));
    const named = new Set(addressWords(a.name));
    const street = new Set(addressWords(a.street));
    const share = (set) => (want.length ? want.filter((w) => set.has(w)).length / want.length : 0);
    const hit = want.length ? share(all) : code ? 1 : 0;
    const sameCode = !!code && (a.postcode === code || a.name === code);
    const sameNumber = !!number && String(a.number || '').toLowerCase().replace(/^(blk|block|no\.?|lot)\s*/, '') === number;
    if (!sameCode && (hit < 0.5 || (telling.length && !telling.some((w) => all.has(w))))) continue;
    // Jalan Loyang Besar is not Jalan Besar: a street with words nobody typed is another street.
    const other = number && [...street].some((w) => !want.includes(w));
    const score = (sameCode ? 100 : 0) + (sameNumber ? 30 : 0) + hit * 40 + share(named) * 5 - (other ? 35 : 0);
    if (best && best.score >= score) continue;
    const label = number && a.street && share(street) > 0 ? [sameNumber && a.number, a.street].filter(Boolean).join(' ')
      : a.street && share(street) > share(named) ? a.street : a.name;
    best = { at: a, label, score, exact: sameCode || (hit === 1 && !other && (!number || sameNumber)), number: !!number && !sameNumber && hit === 1 && !other };
  }
  return best;
}

/**
 * The searches to try for a typed or pasted address, best first. A long formal address
 * ("Abc Sdn. Bhd. Unit C-12-4, Level 12, Block C, Megan Avenue II, No. 12, Jalan ..., 50450 Kuala Lumpur W.P. ...")
 * finds nothing as it is, so also try it without the company, unit, level and repeated words, then shorter forms.
 */
export function addressTries(q) {
  const clean = String(q).replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').replace(/[\u00AD\u2010-\u2013]/g, '-').replace(/\s+/g, ' ').trim();
  const tries = [clean];
  if (clean.split(' ').length <= 6) {
    // A short one: without the unit and with short forms spelled out ("blk 123 amk ave 3"), then without the house number.
    const tidy = tidyAddress(clean);
    const street = STREET_WORD.test(tidy) ? tidy.replace(/^\d+[a-z]?\s+/i, '') : tidy;
    return [...new Map([tidy, clean, street].map((t) => [t.toLowerCase(), t])).values()];
  }
  let parts = clean.split(',').map((part) => part
    .replace(/^.*?\b(sdn\.?\s*bhd|pte\.?\s*ltd|bhd|ltd|plc|enterprise|trading|restaurant sdn)\b\.?/i, '')
    .replace(/#\s*[a-z]?\d+-\d+[a-z]?/gi, '')
    .replace(/\b(unit|level|lvl|floor|flr|tingkat|aras|suite|lot|shop)\s*[a-z]?[\d-]*[a-z]?\b\.?/gi, '')
    .replace(/\b(block|blok|blk)\s*([a-z]?\d*[a-z]?)\b\.?/gi, (m, w, v) => (/^\d+[a-z]?$/i.test(v) ? v : ''))
    .replace(/\bno\.?\s*(?=\d)/gi, '')
    .replace(/\b(w\.\s*p\.?|wilayah persekutuan|federal territory|malaysia|singapore)(?=\s|$)/gi, '')
    .replace(/\s+/g, ' ').trim());
  // A part that is only a house number belongs to the street after it.
  parts = parts.reduce((out, part, i, all) => {
    if (/^\d+[a-z]?$/i.test(part) && all[i + 1]) all[i + 1] = `${part} ${all[i + 1]}`;
    else if (part) out.push(part);
    return out;
  }, []);
  // The same word twice ("Kuala Lumpur ... Kuala Lumpur", "50450 ... 50450") is said once.
  const seen = new Set();
  parts = parts.map((part) => part.split(' ').filter((w) => { const k = w.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).join(' ')).filter(Boolean);
  const code = clean.match(/\b\d{5,6}\b/)?.[0];
  tries.push(parts.join(', '));
  if (parts.length > 1 && code) tries.push(`${parts[0]}${parts[0].includes(code) ? '' : ` ${code}`}`); // building and postcode
  if (parts.length > 2) tries.push(parts.slice(1).join(', '));                     // without the building name
  if (code) tries.push(code);
  return [...new Set(tries.filter((t) => t.length > 1))];
}

// ---------- blog post formatting ----------
const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** **bold**, *italic* and [text](https://…) inside a line. The text is escaped first, so typed HTML stays text. */
function inline(s) {
  return escHtml(s)
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener nofollow ugc">$1</a>')
    .replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');
}

const LINE_KIND = [
  ['h3', /^\s*###\s+(.*)$/], ['h2', /^\s*#{1,2}\s+(.*)$/], ['quote', /^\s*>\s?(.*)$/],
  ['ul', /^\s*[-*]\s+(.*)$/], ['ol', /^\s*[0-9]{1,3}[.)]\s+(.*)$/]
];

/**
 * A blog post as HTML. Blank lines start paragraphs and single newlines are line breaks (as plain posts always were),
 * plus: "## Heading", "### Smaller heading", "- item", "1. item", "> quote", **bold**, *italic*, [text](https://…).
 */
export function formatPost(body) {
  const out = [];
  for (const block of String(body ?? '').replace(/\r/g, '').split(/\n{2,}/)) {
    const groups = [];
    for (const line of block.split('\n')) {
      if (!line.trim()) continue;
      const hit = LINE_KIND.find(([, re]) => re.test(line));
      const kind = hit ? hit[0] : 'p';
      const text = hit ? line.match(hit[1])[1] : line.trim();
      const last = groups.at(-1);
      if (last && last.kind === kind && kind !== 'h2' && kind !== 'h3') last.lines.push(text); else groups.push({ kind, lines: [text] });
    }
    for (const g of groups) {
      if (g.kind === 'p') out.push(`<p>${g.lines.map(inline).join('<br>')}</p>`);
      else if (g.kind === 'quote') out.push(`<blockquote><p>${g.lines.map(inline).join('<br>')}</p></blockquote>`);
      else if (g.kind === 'ul' || g.kind === 'ol') out.push(`<${g.kind}>${g.lines.map((l) => `<li>${inline(l)}</li>`).join('')}</${g.kind}>`);
      else out.push(`<${g.kind}>${inline(g.lines[0])}</${g.kind}>`);
    }
  }
  return out.join('\n');
}

/** The post without formatting marks, for excerpts and descriptions (the database does the same for excerpts). */
export function plainPost(body) {
  return String(body ?? '')
    .replace(/\[([^\]\n]*)\]\([^)\s]*\)/g, '$1')
    .replace(/(^|\n)[ \t]*(#{1,3}|>|[-*]|[0-9]{1,3}[.)])[ \t]+/g, '$1')
    .replace(/\*{1,2}([^*\n]+)\*{1,2}/g, '$1')
    .replace(/\s+/g, ' ').trim();
}

/**
 * Which phone or computer and browser this is, for the "turn on location" steps.
 * ua: navigator.userAgent; brave: whether navigator.brave exists; touch: navigator.maxTouchPoints
 * (an iPad says "Macintosh" but has touch).
 */
export function deviceKind(ua = '', brave = false, touch = 0) {
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1);
  if (ios) return brave ? 'ios-brave' : /CriOS/.test(ua) ? 'ios-chrome' : /FxiOS/.test(ua) ? 'ios-firefox' : /EdgiOS/.test(ua) ? 'ios-edge' : 'ios-safari';
  if (/Android/.test(ua)) return brave ? 'android-brave' : /SamsungBrowser/.test(ua) ? 'android-samsung' : 'android-chrome';
  if (/Windows/.test(ua)) return 'windows';
  if (/Macintosh/.test(ua)) return 'mac';
  return 'other';
}

/** Short steps to turn location on, for each deviceKind(). Kept plain: people follow them on a small screen. */
const IOS_ON = 'Open the Settings app → Privacy & Security → Location Services, and turn it on.';
const iosApp = (app) => [IOS_ON, `In the same list, tap ${app} → choose "While Using the App" and turn on Precise Location.`,
  `Come back to ${app}, reload this page and tap Try again. When asked, tap Allow.`];
const ANDROID_ON = 'Swipe down from the top of the screen and turn on Location.';
const androidApp = (app) => [ANDROID_ON, `In ${app}, tap the icon left of the web address → Permissions → Location → Allow.`, 'Tap Try again. When asked, tap Allow.'];
export const LOC_HELP = {
  'ios-safari': [IOS_ON, 'In the same list, tap Safari Websites → choose "While Using the App".',
    'Back in Safari, tap aA left of the web address → Website Settings → Location → Allow.', 'Tap Try again.'],
  'ios-brave': [...iosApp('Brave'), 'Still blocked? Close this tab and open halalpinit.com in a new tab.'],
  'ios-chrome': iosApp('Chrome'),
  'ios-firefox': iosApp('Firefox'),
  'ios-edge': iosApp('Edge'),
  'android-chrome': androidApp('Chrome'),
  'android-samsung': androidApp('Samsung Internet'),
  'android-brave': androidApp('Brave'),
  windows: ['Press the Windows key, type "Location privacy settings" and open it.',
    'Turn on Location, "Let apps access your location" and "Let desktop apps access your location".',
    'In your browser, click the 🔒 left of the web address → Location → Allow.', 'Tap Try again.'],
  mac: ['Apple menu → System Settings → Privacy & Security → Location Services: turn it on, and turn it on for your browser.',
    'In your browser, click the 🔒 or ⓘ left of the web address → Location → Allow.', 'Tap Try again.'],
  other: ["Turn on location in your device's settings.", 'Allow location for halalpinit.com in your browser (often under the 🔒 left of the web address).', 'Tap Try again.']
};

// ---------- deciding where to eat ----------
/**
 * How good a pick a place is, for "Top picks". Higher is better; null means never a pick (flagged, being checked,
 * closed, removed, or selling alcohol). p: a place from places_near; info: its pick_info (or {}); m: metres away.
 *  Halal certainty first, then what people say (soft: 100 votes do not drown out 10), proof (moments, a photo),
 *  minus distance (2 km costs about as much as a strong "Must try" lead).
 */
export function pickScore(p, info = {}, m = 0) {
  if (!p || p.status === 'removed' || p.flagged || p.muslimFriendly) return null;
  let s = p.certified && p.certifiedConfirmed ? 40 : p.muslimOwned && p.muslimConfirmed ? 34 : p.certified ? 20 : p.muslimOwned ? 16 : 0;
  if (p.muis) s += 6;
  const love = 2 * (p.worth?.two || 0) + (p.worth?.one || 0);
  s += 14 * Math.log2(1 + love);
  s -= 10 * Math.log2(1 + (info.nope || 0));
  if (p.posts > 0) s += 4;
  if (info.topDish) s += 3;
  if (info.photo) s += 3;
  s -= (Math.max(0, m) / 100) * 1.2;
  return s;
}

/** "4 min walk" up to 20 minutes on foot (about 80 m a minute), else "1.8 km". */
export function walkText(m) {
  const mins = Math.max(1, Math.round(m / 80));
  return mins <= 20 ? `${mins} min walk` : `${(m / 1000).toFixed(1)} km`;
}

/** Walking time at about 5 km/h ("1 min", "6 min", "1 h 10 min"), or null when it is over 2 hours on foot. */
export function walkMins(m) {
  const mins = Math.max(1, Math.round(m / 80));
  if (mins > 120) return null;
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ''}`;
}
/** Walking directions to a place: Apple Maps on Apple devices, Google Maps elsewhere. */
export function walkingLink(p, apple = false) {
  const at = `${p.lat},${p.lng}`;
  return apple ? `https://maps.apple.com/?daddr=${at}&dirflg=w&q=${encodeURIComponent(p.name)}` : `https://www.google.com/maps/dir/?api=1&destination=${at}&travelmode=walking`;
}

/** "today", "yesterday", "3 days ago", "2 weeks ago", "5 months ago", "over a year ago". */
export function agoText(when, now = Date.now()) {
  const days = Math.floor((now - new Date(when).getTime()) / 86400000);
  if (!(days >= 0)) return '';
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  if (days < 365) return `${Math.floor(days / 30)} months ago`;
  return 'over a year ago';
}

/** One plain line: how sure we are it is halal, and how fresh that is. */
export function trustLine(p, info = {}, now = Date.now()) {
  if (p.flagged) return '⚠️ Someone flagged this: being checked';
  const cert = p.certified ? `${p.certBody && p.certBody !== 'Other' ? p.certBody : 'Halal'} certified` : null;
  const badge = [cert, p.muslimOwned && 'Muslim-owned', p.muslimFriendly && (sellsAlcohol(p) ? 'Muslim-friendly: halal meat, alcohol sold' : 'Muslim-friendly food, not certified')].filter(Boolean).join(', ') || 'Halal';
  const sure = badgeText(p).some((b) => b.sure);
  if (!sure) return `⚠️ ${badge} · not confirmed yet, be the first to check`;
  const by = p.ownerConfirmed ? 'owner confirmed' : info.confirmers ? `confirmed by ${info.confirmers}` : p.muis && p.certified ? 'on the MUIS list' : 'confirmed';
  const when = info.checkedAt ? agoText(info.checkedAt, now) : '';
  return [`${sellsAlcohol(p) ? '🍷' : '✅'} ${badge}`, by, when && `last checked ${when}`].filter(Boolean).join(' · ');
}

/** "People order: Nasi lemak (4)", or "Tried here: Nasi lemak" for one Food Moment. */
export function dishText(info = {}) {
  const d = info.topDish;
  if (!d?.name) return '';
  return d.n > 1 ? `People order: ${d.name} (${d.n})` : `Tried here: ${d.name}`;
}

// ---------- the Me page: avatar, food profile, levels ----------
/** Emoji avatars and colours to choose from (the server allows only these). */
export const AVATARS = ['🍜', '🍛', '🍔', '🍕', '🌮', '🥙', '🍣', '🍱', '🥟', '🍤', '🍗', '🥘', '🍰', '🍩', '🍦', '☕', '🥤', '🍉', '🐱', '🐼', '🦊', '🌙', '⭐', '🌴'];
export const COLOURS = { leaf: '#0a7a4f', mango: '#e09200', melon: '#e0384f', sky: '#2b7de0', grape: '#7b4bd6', rose: '#d6528f', sand: '#b08a5a', ink: '#24342d' };
/** Favourite foods: [key, label, words that match a place's name, kind or dish]. */
export const FOODS = [
  ['nasi_lemak', '🥥 Nasi lemak', ['nasi lemak']],
  ['nasi_padang', '🍲 Nasi padang', ['padang', 'nasi padang']],
  ['biryani', '🍚 Biryani', ['biryani', 'briyani', 'nasi briyani']],
  ['satay', '🍢 Satay', ['satay', 'sate']],
  ['mee', '🍝 Mee and noodles', ['mee', 'noodle', 'noodles', 'laksa', 'mee goreng', 'mee rebus', 'mee soto']],
  ['ramen', '🍜 Ramen', ['ramen', 'udon', 'soba']],
  ['korean', '🥢 Korean', ['korean', 'kimchi', 'bibimbap', 'tteokbokki', 'bbq']],
  ['japanese', '🍣 Japanese', ['japanese', 'sushi', 'bento', 'katsu', 'donburi']],
  ['chinese', '🥟 Chinese', ['chinese', 'dim sum', 'dumpling', 'xiao long bao', 'wonton']],
  ['western', '🥩 Western', ['western', 'steak', 'grill', 'chops']],
  ['burgers', '🍔 Burgers', ['burger', 'burgers']],
  ['pizza', '🍕 Pizza', ['pizza', 'pasta', 'italian']],
  ['seafood', '🦐 Seafood', ['seafood', 'fish', 'prawn', 'crab', 'sotong']],
  ['middle_eastern', '🥙 Middle Eastern', ['kebab', 'shawarma', 'arab', 'turkish', 'lebanese', 'mandi', 'middle eastern']],
  ['indian', '🍛 Indian', ['indian', 'prata', 'roti', 'thosai', 'curry', 'murtabak']],
  ['thai', '🌶️ Thai', ['thai', 'tom yum', 'tomyam']],
  ['dessert', '🍰 Desserts', ['dessert', 'cake', 'ice cream', 'waffle', 'chendol', 'bingsu']],
  ['coffee', '☕ Coffee', ['coffee', 'kopi', 'cafe', 'latte']],
  ['bubble_tea', '🥤 Bubble tea', ['bubble tea', 'boba', 'milk tea', 'teh']],
  ['bakery', '🥐 Bakery', ['bakery', 'bread', 'bun', 'croissant', 'pastry']]
];
/** Levels by points: [points needed, icon, name]. */
export const LEVELS = [[0, '🌱', 'Newcomer'], [20, '🧭', 'Explorer'], [60, '🏅', 'Halal Hunter'], [150, '🌟', 'Food Guide'], [400, '👑', 'Local Legend']];

/** { icon, name, points, next: { icon, name, at } | null, toNext, pct } for a points total. */
export function levelOf(points = 0) {
  let i = 0;
  while (i + 1 < LEVELS.length && points >= LEVELS[i + 1][0]) i++;
  const [at, icon, name] = LEVELS[i];
  const nx = LEVELS[i + 1];
  return { icon, name, points, next: nx ? { at: nx[0], icon: nx[1], name: nx[2] } : null,
    toNext: nx ? nx[0] - points : 0, pct: nx ? Math.round(((points - at) / (nx[0] - at)) * 100) : 100 };
}

/** Badges from the counts the server gives: [icon, name, how to get it, earned]. */
export function badgesOf(s = {}) {
  return [
    ['📍', 'First pin', 'Pin a halal place', (s.pins || 0) >= 1],
    ['🗺️', 'Map maker', 'Pin 10 places', (s.pins || 0) >= 10],
    ['🍽️', 'First Food Moment', 'Share a dish you ate', (s.moments || 0) >= 1],
    ['📸', 'First photo', 'Add a photo of a place', (s.photos || 0) >= 1],
    ['✅', 'Checker', 'Confirm 10 halal badges', (s.confirms || 0) >= 10],
    ['💬', 'Describer', 'Say what kind of place 10 spots are', (s.kinds || 0) >= 10],
    ['🤝', 'Helper', 'Get 25 people to vote for your pins or photos', (s.helped || 0) >= 25],
    ['🕌', 'Mosque guide', 'Add a photo of a mosque or musollah', (s.mosquePhotos || 0) >= 1]
  ];
}

/** The first favourite food a place matches (by its name, kinds or what people order), as [key, label], or null. */
export function foodMatch(p, info = {}, foods = []) {
  if (!foods?.length) return null;
  const text = ` ${[p.name, p.note, info.topDish?.name, ...(p.kindTop || [])].filter(Boolean).join(' ').toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  for (const f of FOODS) {
    if (foods.includes(f[0]) && f[2].some((w) => text.includes(` ${w} `))) return [f[0], f[1]];
  }
  return null;
}

/**
 * The community's rating out of 5, from every "How was it?" answer: 👎 2, 👍 4, 👍👍 5.
 * Shown (on the page and to search engines) once at least 3 people answered; one 👎 on its own is never shown.
 */
export function ratingOf(p, info = {}) {
  const one = p.worth?.one || 0, two = p.worth?.two || 0, nope = info.nope || 0;
  const n = one + two + nope;
  if (n < 3) return null;
  return { value: Math.round(((2 * nope + 4 * one + 5 * two) / n) * 10) / 10, n };
}

/**
 * The List's 📸 Photos: only 4 or 5 star photos (the writer's own 👍 / 👍👍, or, if the writer did not answer,
 * a place rated 4 or more), shuffled, at most 2 from one place, up to 30.
 */
export function pickPhotos(rows, placesById, { max = 30, perPlace = 2, random = Math.random } = {}) {
  const good = rows.filter((x) => placesById.has(x.placeId) && (x.stars ? x.stars >= 4 : Number(x.placeRating) >= 4));
  for (let i = good.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [good[i], good[j]] = [good[j], good[i]]; }
  const per = new Map();
  return good.filter((x) => { const n = per.get(x.placeId) || 0; if (n >= perPlace) return false; per.set(x.placeId, n + 1); return true; }).slice(0, max);
}

// Words that say what kind of place it is, not which one: left out of a name-logo ("Old Chang Kee" → OCK).
const LOGO_SKIP = new Set(['the', 'and', 'of', 'at', 'by', 'a', 'an', 'restaurant', 'restoran', 'cafe', 'café', 'kopitiam', 'stall', 'kitchen',
  'house', 'food', 'foods', 'eatery', 'shop', 'corner', 'sdn', 'bhd', 'pte', 'ltd', 'enterprise', 'enterprises', 'trading', 'demo']);
const LOGO_COLOURS = ['#0b7f52', '#c2410c', '#1d4ed8', '#7c3aed', '#be123c', '#0f766e', '#a16207', '#4338ca', '#15803d', '#9d174d'];
/** A shop-sign logo from a name: up to 3 letters, and a colour that is always the same for the same name. */
export function logoOf(name) {
  const main = String(name || '').split(/\s+@\s+|\s+\(|\s+-\s+|\s+\|\s+/)[0];
  const words = main.replace(/[^\p{L}\p{N}\s']/gu, ' ').split(/\s+/).filter(Boolean);
  const keep = words.filter((w) => !LOGO_SKIP.has(w.toLowerCase()));
  const use = keep.length ? keep : words;
  let text = use.length === 1 ? use[0].slice(0, 2) : use.slice(0, 3).map((w) => [...w][0]).join('');
  text = text.toUpperCase() || '?';
  let hash = 0;
  for (const ch of String(name || '').toLowerCase()) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return { text, colour: LOGO_COLOURS[hash % LOGO_COLOURS.length] };
}

/**
 * A place name in parts, for signs and cards: "Shami Banana Leaf Delights (MR1) @ Kopitiam Northpoint" →
 * main "Shami Banana Leaf Delights", stall "MR1", where "@ Kopitiam Northpoint".
 */
export function nameParts(name) {
  const full = String(name || '').trim();
  const at = full.search(/@/);
  const where = at >= 0 ? `@ ${full.slice(at + 1).trim()}`.replace(/^@ $/, '') : '';
  const before = (at >= 0 ? full.slice(0, at) : full).trim();
  const inBrackets = before.match(/\(([^)]{1,40})\)/)?.[1]?.trim() || '';
  // A stall number looks like S8, MR1, 01-23 or #B1-05; other words in brackets say where it is: "(Bras Basah)".
  const isStall = /^#?[A-Z]{0,3}\d{1,4}[A-Z]?(-\d{1,4})?$/i.test(inBrackets);
  const stall = isStall ? inBrackets : '';
  const main = before.split(/\s*\(|\s+-\s+|\s+\|\s+/)[0].trim() || before || full;
  return { main, stall, where: where || (!isStall && inBrackets ? inBrackets : '') };
}

/** Which branch it is, in a word or two, for the tag on a shared photo or Food Moment: the mall, else the town, else what the name or address says. */
export function branchLabel(p) {
  return spotOf(p)?.name || townOf(p)?.name || nameParts(p?.name).where.replace(/^@\s*/, '')
    || String(p?.address || '').split(',')[0].trim() || 'Another branch';
}
export const COUNTRY_NAME = { SG: 'Singapore', MY: 'Malaysia' };

// Words that say what kind of company it is, not which chain: left out of the chain name.
const BRAND_SKIP = /\b(pte|ltd|sdn|bhd|management|singapore|malaysia|restaurant|restoran|outlet)\b/g;
/**
 * The chain a place belongs to, from its name: "Kentucky Fried Chicken Management Pte Ltd" → "kentucky fried chicken",
 * "Subway @ Northpoint" → "subway". The database has the same rule (_brand_key).
 */
export function brandKey(name) {
  const main = String(name || '').replace(/(\s*@|\s+\(|\s+-\s+|\s+\|\s+)[\s\S]*$/, '');
  const k = main.toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').replace(BRAND_SKIP, ' ').replace(/\s+/g, ' ').trim();
  return k || null;
}

// ---------- opening hours ----------
// { mon: [['10:00', '22:00']], ... }: a day left out is not known, [] is closed, ['00:00', '24:00'] is all day.
// Up to 2 times a day; a closing time at or before the opening time is the next morning. The database checks the same.
export const DAYS = [['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']];
const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
/** "10 am", "9:30 pm", "midnight", "12 noon". */
export function timeText(t) {
  const m = mins(t) % 1440;
  if (m === 0) return 'midnight';
  if (m === 720) return '12 noon';
  const hr = Math.floor(m / 60);
  return `${hr % 12 || 12}${m % 60 ? `:${String(m % 60).padStart(2, '0')}` : ''} ${hr < 12 ? 'am' : 'pm'}`;
}
const allDay = ([o, c]) => o === '00:00' && c === '24:00';
/** One day in words: "10 am to 10 pm", "Closed", "Open 24 hours", "Not known". */
export const dayText = (slots) => (!slots ? 'Not known' : !slots.length ? 'Closed' : allDay(slots[0]) ? 'Open 24 hours'
  : slots.map(([o, c]) => `${timeText(o)} to ${timeText(c)}`).join(', '));
/** The week with equal days in a row joined: [['Monday to Friday', '10 am to 10 pm'], ['Saturday', 'Closed'], ...]. */
export function hoursLines(hours) {
  const out = [];
  for (const [k, name] of DAYS) {
    const text = dayText(hours?.[k]);
    const last = out[out.length - 1];
    if (last && last.text === text) last.to = name; else out.push({ from: name, to: null, text });
  }
  if (out.length === 1) return [['Every day', out[0].text]];
  return out.map((x) => [x.to ? `${x.from} to ${x.to}` : x.from, x.text]);
}
/** Open right now, in Singapore and Malaysia time (UTC+8)? { open, text }, or null when today's hours are not known. */
export function openNow(hours, now = Date.now()) {
  if (!hours) return null;
  const local = new Date(now + 8 * 3600000);
  const today = (local.getUTCDay() + 6) % 7;
  const at = local.getUTCHours() * 60 + local.getUTCMinutes();
  const key = (d) => DAYS[(today + d + 14) % 7][0];
  const slots = []; // [start, end] in minutes from today's midnight, yesterday to a week ahead, joined where they touch
  for (let d = -1; d <= 7; d++) {
    for (const [o, c] of hours[key(d)] || []) {
      const s = d * 1440 + mins(o), e = d * 1440 + mins(c) + (mins(c) <= mins(o) ? 1440 : 0);
      const last = slots[slots.length - 1];
      if (last && s <= last[1]) last[1] = Math.max(last[1], e); else slots.push([s, e]);
    }
  }
  const clock = (m) => { const x = ((m % 1440) + 1440) % 1440; return timeText(`${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`); };
  const cur = slots.find(([s, e]) => s <= at && at < e);
  if (cur) return { open: true, text: cur[1] - at >= 1440 ? 'Open now' : `Open now · closes ${clock(cur[1])}` };
  if (!hours[key(0)]) return null;
  const next = slots.find(([s]) => s > at);
  if (!next) return { open: false, text: 'Closed' };
  const d = Math.floor(next[0] / 1440);
  return { open: false, text: `Closed · opens ${clock(next[0])}${d === 0 ? '' : d === 1 ? ' tomorrow' : ` on ${DAYS[(today + d) % 7][1]}`}` };
}
/** Opening hours for search engines (schema.org). */
export const hoursLd = (hours) => DAYS.flatMap(([k, name]) => (hours?.[k] || []).map(([o, c]) => (
  { '@type': 'OpeningHoursSpecification', dayOfWeek: `https://schema.org/${name}`, opens: o, closes: c === '24:00' ? '23:59' : c })));

// ---------- sharing ----------
export const SHARE_APP = 'Looking for halal food? HalalPinIt shows halal places near you in Singapore and Malaysia.';
/** The message sent with "I'm eating here". The link goes after it. */
export const eatingText = (p) => `🍽️ I'm eating at ${[p.name, p.address].filter(Boolean).join(', ').replace(/\.$/, '')}. Join me!`;
/** The halal line on a shared picture: only what is confirmed and not flagged, since a saved picture never updates. */
export function shareHalal(p) {
  if (sellsAlcohol(p)) return friendlyNote(p); // a warning is shown even before others confirm it
  if (p.flagged || p.status === 'removed') return '';
  if (p.muslimFriendly) return p.friendlyConfirmed ? FRIENDLY_NOTE : '';
  const sure = badgeText(p).filter((b) => b.sure).map((b) => b.text);
  return sure.length ? `✅ ${sure.join(' · ')}` : '';
}
/** Links that open a chat app with the message ready, for browsers without their own share list. */
export const shareLinks = (text, url) => ({
  whatsapp: `https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`,
  telegram: `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`
});

/**
 * Which chain each logo file is for, by its file name ("old-chang-kee.png" is Old Chang Kee): [{ file, chain }], chain null when none.
 * Whole names only, never a part of one; two files for one chain: the first counts.
 */
export function matchLogos(fileNames, chains) {
  const by = new Map();
  for (const c of chains) for (const n of [c.name, c.key]) if (slugOf(n) && !by.has(slugOf(n))) by.set(slugOf(n), c);
  const taken = new Set();
  return fileNames.map((file) => {
    const chain = by.get(slugOf(String(file).replace(/\.[a-z0-9]+$/i, ''))) || null;
    if (!chain || taken.has(chain.key)) return { file, chain: null };
    taken.add(chain.key);
    return { file, chain };
  });
}
