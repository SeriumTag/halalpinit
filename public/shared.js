// Shared by the app (browser) and the page functions (Netlify). No browser- or Node-only code here.

export const TYPES = {
  restaurant: { label: 'Restaurant', icon: '🍛' },
  stall: { label: 'Hawker / food court', icon: '🍜' },
  cafe: { label: 'Café', icon: '☕' },
  fastfood: { label: 'Fast food', icon: '🍔' },
  grill: { label: 'Grill & BBQ', icon: '🍢' },
  seafood: { label: 'Seafood', icon: '🦐' },
  dessert: { label: 'Dessert', icon: '🍨' },
  bakery: { label: 'Bakery café', icon: '🥐' }
};
export const CERT_BODIES = ['MUIS', 'JAKIM', 'Other'];

export const levelName = (n) => (n < 0 ? `Basement ${-n}` : n === 0 ? 'Ground' : `Level ${n}`);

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

/** Short words for what is known about a place's halal status. */
export function badgeText(p) {
  const out = [];
  if (p.certified) {
    const by = p.certBody && p.certBody !== 'Other' ? ` by ${p.certBody}` : '';
    out.push({ kind: 'certified', text: `Halal certified${by}`, sure: p.certifiedConfirmed, count: p.votes?.certified || 0 });
  }
  if (p.muslimOwned) out.push({ kind: 'muslim', text: 'Muslim-owned', sure: p.muslimConfirmed, count: p.votes?.muslim_owned || 0 });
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

/** The mall or MRT station a place is in, from the postal code in its address: { icon, name }, or null. */
export function spotOf(address) {
  const c = postal(address);
  if (MALLS[c]) return { icon: '🛍️', name: MALLS[c] };
  if (STATIONS[c]) return { icon: '🚇', name: STATIONS[c] };
  return null;
}

/** Just the mall name, or ''. */
export const mallOf = (address) => MALLS[postal(address)] || '';

/** Malls and MRT stations whose name contains the search words: [{ code, icon, name }]. */
export function spotCodes(q) {
  const t = String(q || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (t.length < 3) return [];
  return [...Object.entries(MALLS).map(([code, name]) => ({ code, icon: '🛍️', name })),
    ...Object.entries(STATIONS).map(([code, name]) => ({ code, icon: '🚇', name }))]
    .filter((x) => x.name.toLowerCase().includes(t));
}

/** Postal codes of the malls whose name contains the search words, e.g. "causeway" → ['738099']. */
export function mallCodes(q) {
  return spotCodes(q).filter((x) => x.icon === '🛍️').map((x) => x.code);
}
