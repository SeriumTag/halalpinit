// Run once (node scripts/geocode-malls-my.mjs) to refresh public/malls-my.js: finds each Malaysian mall on the map
// with Photon (the address search the app already uses), about one request a second. Prints what it could not find.
// Only mall names, towns and states are sent. Hand-checked fixes go in FIX at the bottom and win over Photon.
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// State > Town > Mall (> formerly called). From the list the owner gave on 2026-12-07 (352 malls).
const LIST = `
Kuala Lumpur > Kuala Lumpur
1 Mont Kiara
AEON Mall Alpha Angle
AEON Mall AU2 Setiawangsa
AEON Mall Metro Prima Shopping Centre
Aurora Place Bukit Jalil
Avenue K Shopping Mall
Bangsar Shopping Centre
Bangsar Village
Bangsar Village II
Berjaya Times Square
Bloomsvale Shopping Gallery
Cheras LeisureMall
Cheras Sentral Mall
Damansara City Mall (DC Mall)
EkoCheras Mall
Endah Parade
Fahrenheit88
Great Eastern Mall
IKON Connaught
Kenanga Wholesale City
KIPMall Setapak
KL East Mall
KL Gateway Mall
Kompleks Kota Raya
Kompleks Mutiara
LaLaport Bukit Bintang City Centre
Lot 10
Melawati Mall
Mid Valley Megamall
MyTOWN Shopping Centre
Nexus Bangsar South
NU Sentral
Pavilion Bukit Jalil
Pavilion Damansara Heights
Pavilion Kuala Lumpur
Pearl Point Shopping Mall
Pearl Shopping Gallery
Pertama Complex
Pinnacle Sri Petaling Mall
Plaza Arkadia
Plaza Batai
Plaza Damas
Plaza GM
Plaza Low Yat
Plaza Mont Kiara
Plaza Salak Park
Pudu Plaza
Quill City Mall Kuala Lumpur
Shoppes at Four Seasons Place
SOGO Kuala Lumpur
Sungai Mas Plaza
Sungei Wang Plaza
Sunway 163 Mall
Sunway Putra Mall
Sunway Velocity Mall
Sunway Wangsa Mall > Wangsa Walk Mall
Suria KLCC
The Exchange TRX
The Gardens Mall
The LINC KL
The Scott Garden
The Starhill
The Waterfront @ ParkCity
United Point
Viva Home Mall
Wangsa 118

Selangor > Petaling Jaya
1 Utama Shopping Centre
3 Damansara
Atria Shopping Gallery
CITTA Mall
Evolve Concept Mall
IOI Mall Damansara > Tropicana Gardens Mall
IPC Shopping Centre
Jaya One
Jaya Shopping Centre
Paradigm Mall
Strand Mall
Sunway Giza Mall
Sunway Nexis
Sunway Pyramid Shopping Mall
Sunway Square Mall
The Curve
The Starling

Selangor > Shah Alam
AEON Mall Shah Alam
Central i-City
Elmina Lakeside Mall
Gamuda Walk
PKNS Complex Shah Alam
Plaza Shah Alam
SACC Mall
SB Mall
Setia City Mall

Selangor > Klang
AEON Mall Bukit Raja
AEON Mall Bukit Tinggi
Centro Mall
GM Klang Wholesale City
Harbour Place Mall
Klang Parade
KSL Esplanade Mall

Selangor > Subang Jaya
Easyhome Mall
Main Place Mall
NU Empire > Empire Shopping Gallery
Sky Park @ One City USJ
Subang Parade
Sunway GEO Avenue

Selangor > Batu Caves
168 Park Mall Selayang
Selayang Capitol Complex
Selayang Mall
TBG Mall @ Terminal Bersepadu Gombak

Selangor > Seri Kembangan
AEON Mall Taman Equine
Amerin Mall
South City Plaza
The Mines Shopping Mall

Selangor > Ampang
Ampang Point Shopping Centre
Galaxy Ampang Mall
Spectrum Shopping Mall

Selangor > Cyberjaya
DPULZE Shopping Centre
Shaftsbury Square Cyberjaya
Tamarind Square

Selangor > Sepang
IOI City Mall
KIPMall Kota Warisan
Mitsui Outlet Park KLIA

Selangor > Bandar Baru Bangi
Bangi Gateway Shopping Complex
KIPMall Bangi

Selangor > Banting
Banting Centro Mall (BCM)
Quayside Mall

Selangor > Cheras
AEON Mall Cheras Selatan
BMC Mall

Selangor > Kajang
De Centrum Mall
Plaza Metro Kajang

Selangor > Puchong
IOI Mall Puchong
SetiaWalk

Selangor > Rawang
AEON Mall Rawang
BB Square

Selangor > Sungai Buloh
Coalfields Retail Park
KIPMall Desa Coalfields

Selangor > Kuala Selangor
1Plaza Kuala Selangor

Selangor > Sabak
Sabak Sentral Mall

Selangor > Semenyih
Setia EcoHill Mall

Putrajaya > Putrajaya
Alamanda Shopping Centre
Destina Putrajaya

Johor > Johor Bahru
AEON Mall Bukit Indah
AEON Mall Dato' Onn Town
AEON Mall Tebrau City
AEON Taman Universiti
Angsana Johor Bahru Mall
Beletime Danga Bay
Galleria@Kotaraya
Holiday Plaza
Johor Bahru City Square
KOMTAR JBCC
KSL City Mall
Larkin Sentral
Paradigm Mall Johor Bahru
Pelangi Leisure Mall
Plaza Larkin
Plaza Pelangi
R&F Mall
Skudai Parade
The Mall, Mid Valley Southkey
Toppen Shopping Centre

Johor > Iskandar Puteri
Eco Galleria
Horizon Mall
Mall of Medini
Sunway Big Box Retail Park
Sunway Citrine Hub

Johor > Kulai
AEON Mall Kulai
IOI Mall Kulai
Johor Premium Outlets
Kulai Centre Point
The Commune Lifestyle Mall

Johor > Kota Tinggi
Heritage Leisure Mall
KIPMall Kota Tinggi
Plaza Kota Tinggi
SKS Mall - Desaru

Johor > Masai
AEON Mall Permas Jaya
Giant Plentong Mall
KIPMall Masai
Mydin Mall Taman Rinting

Johor > Batu Pahat
Batu Pahat Mall (BP Mall)
Square One Shopping Centre
The Summit Batu Pahat

Johor > Skudai
Sutera Mall
Tasek Central
U Mall

Johor > Kluang
Kluang Parade
Sunway Kluang Mall > Kluang Mall

Johor > Muar
NAFAS Mall
Wetex Parade

Johor > Pasir Gudang
Kompleks Pusat Bandar Pasir Gudang
U Sentral Masai

Johor > Segamat
Segamat Central Shopping Mall
U Sentral Segamat

Penang > George Town
1st Avenue Mall
All Seasons Place
City Junction Penang
Gurney Paragon Mall
Gurney Plaza
GurneyWalk
Moulmein Rise Shoppes
Penang Plaza
Prangin Mall
Precinct 10
The Waterfront Shoppes

Penang > Bayan Lepas
Bukit Jambul Complex
D'Piazza Mall
Queensbay Mall
Southbay Plaza
Sunshine Square

Penang > Simpang Ampat
Design Village Outlet Mall
Klippa Shopping Centre
Pearl City Mall

Penang > Perai
Megamal Pinang Shopping Complex
Sunway Carnival Mall

Penang > Bukit Mertajam
AEON Mall Bukit Mertajam

Penang > Kepala Batas
Sunshine Bertam Shopping Mall

Penang > Tanjung Tokong
Straits Quay Retail Marina

Perak > Ipoh
AEON Ipoh Falim
AEON Kinta City Ipoh
AEON Mall Ipoh Station 18
Angsana Ipoh Mall
De Garden Mall
Ipoh Parade
Mydin Mall Meru Raya
Sentra Mall Ipoh (Klebang) > AEON Klebang
Yik Foong Complex

Perak > Taiping
AEON Mall Taiping
Taiping Mall
Taiping Sentral Mall

Perak > Batu Gajah
Silverlakes Village Outlet Mall

Perak > Seri Iskandar
D Mall

Perak > Seri Manjung
AEON Seri Manjung

Kedah > Alor Setar
Alor Star Mall
Aman Central
City Plaza
Mydin Mall Taman Saga
Star Parade Complex

Kedah > Sungai Petani
Amanjaya Mall
Central Square
Petani Parade
Village Mall

Kedah > Langkawi
Cenang Mall
Langkawi Parade Megamall

Kedah > Jitra
Jitra Mall

Kedah > Kulim
Kulim Central Shopping Mall

Perlis > Kangar
Kayangan Square

Perlis > Padang Besar
Arked Niaga Padang Besar

Melaka > Melaka
AEON Mall Bandaraya Melaka
AEON Melaka Shopping Centre
Dataran Pahlawan Melaka Megamall
ElementX Mall
Hatten Square
Mahkota Parade
Melaka Mall
The Shore Shopping Gallery
Vedro Mall Melaka

Melaka > Alor Gajah
Freeport A'Famosa Outlet
Melaka Premier Outlet

Melaka > Ayer Keroh
Mydin Mall MITC Ayer Keroh

Negeri Sembilan > Seremban
AEON Mall Seremban 2
Centerpoint Seremban
KIPMall Senawang
Mydin Mall Senawang
Mydin Mall Seremban 2
Palm Mall
Seremban Gateway
Seremban Prima Mall
Terminal 1 Shopping Centre

Negeri Sembilan > Nilai
AEON Mall Nilai
MesaMall

Negeri Sembilan > Port Dickson
Regina Mall

Negeri Sembilan > Tampin
Tampin Square

Pahang > Kuantan
Berjaya Megamall Kuantan
East Coast Mall
Kuantan City Mall
Kuantan Parade
TMG Mall Bandar Indera Mahkota
TMG Mall Tanjung Lumpur

Pahang > Genting Highlands
AK Antara Signature Mall
First World Plaza
Genting Highlands Premium Outlets
SkyAvenue

Pahang > Cameron Highlands
Cameron Centrum

Pahang > Temerloh
Temerloh Mall

Kelantan > Kota Bharu
AEON Mall Kota Bharu
G-Orange Mall
KB Mall
KSM Mall
Pantai Timor Shopping Center (Pintu Pong)

Kelantan > Gua Musang
G-Orange Mall Gua Musang

Terengganu > Kuala Terengganu
KTCC Mall
Mayang Mall
Mydin Mall Gong Badak
Mydin Mall Kuala Terengganu
Paya Bunga Square

Terengganu > Kemaman
Kemaman Center Point Complex
Mesra Mall

Sabah > Kota Kinabalu
1 Borneo Hypermall
Centre Point Sabah
City Mall Shopping Centre
EG Mall Inanam
EG Mall Penampang
Imago Shopping Mall
Inanam Mall
Kompleks Asia City
Kompleks Karamunsing
Oceanus Waterfront Mall
Suria Sabah

Sabah > Tawau
Eastern Plaza
Garden City
Sabindo Plaza

Sabah > Lahad Datu
Centre Point Shopping Complex Lahad Datu
Darvel Bay Plaza

Sabah > Keningau
Keningau Mall

Sabah > Penampang
ITCC Shopping Mall

Sabah > Sandakan
Harbour Mall Sandakan

Sarawak > Kuching
AEON Mall Kuching Central
Aeroville Mall
Boulevard Shopping Mall Kuching
CityONE Megamall
Eco Mall Petra Jaya
Green Heights Shopping Mall
Kuching City Mall
Matang Mall
Plaza Merdeka
Riverside Shopping Complex
Sarawak Plaza
The Hills (Interhill Place)
The Spring Shopping Mall Kuching
Tun Jugah Shopping Center
Vivacity Megamall

Sarawak > Bintulu
Boulevard Shopping Mall Bintulu
City Point Mall
Medan Mall
NAIM Street Mall
Parkcity Shopping Mall Bintulu
The Spring Shopping Mall Bintulu
Times Square Megamall

Sarawak > Miri
Bintang Megamall
Boulevard Shopping Mall Miri
MDS Mall
Miri Times Square
MYY Mall
Permaisuri Imperial City Mall
Permy Mall

Sarawak > Sibu
Delta Mall
Sing Kwong Shopping Complex
Star Mega Mall

Sarawak > Kota Samarahan
The Summer Shopping Mall

Sarawak > Sri Aman
Plaza Simanggang

Labuan > Labuan
Financial Park Complex (Kompleks Ujana Kewangan)
Labuan Times Square
`;

/** The malls as [{ state, town, name, formerly }]. */
export function malls() {
  const out = [];
  let state = '', town = '';
  for (const raw of LIST.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const [a, b] = line.split(' > ').map((s) => s.trim());
    if (!out.length && !state) { [state, town] = [a, b]; continue; }
    // A header line is "State > Town" where the state is one we know; anything else is a mall (maybe "> formerly").
    if (b && STATES.includes(a)) { [state, town] = [a, b]; continue; }
    out.push({ state, town, name: a, formerly: b || '' });
  }
  return out;
}
const STATES = ['Kuala Lumpur', 'Selangor', 'Putrajaya', 'Johor', 'Penang', 'Perak', 'Kedah', 'Perlis', 'Melaka',
  'Negeri Sembilan', 'Pahang', 'Kelantan', 'Terengganu', 'Sabah', 'Sarawak', 'Labuan'];

// Rough middle of each state, to throw away results that land in the wrong part of Malaysia.
const STATE_AT = {
  'Kuala Lumpur': [3.14, 101.69], Selangor: [3.07, 101.52], Putrajaya: [2.93, 101.69], Johor: [1.95, 103.4], Penang: [5.35, 100.4],
  Perak: [4.6, 101.0], Kedah: [5.9, 100.5], Perlis: [6.5, 100.25], Melaka: [2.25, 102.25], 'Negeri Sembilan': [2.75, 102.0],
  Pahang: [3.75, 102.6], Kelantan: [5.5, 102.0], Terengganu: [5.0, 103.0], Sabah: [5.5, 117.0], Sarawak: [2.5, 112.5], Labuan: [5.3, 115.22]
};
const MAX_KM = { Sabah: 300, Sarawak: 450, Pahang: 200, Johor: 170, Perak: 170, Selangor: 90, Kelantan: 130, Terengganu: 130, Kedah: 110 };

const km = (a, b) => {
  const r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(s));
};
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const plain = (name) => name.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();

async function photon(q, near) {
  const url = `https://photon.komoot.io/api/?limit=8&lang=en&lat=${near[0]}&lon=${near[1]}&q=${encodeURIComponent(q)}`;
  const r = await fetch(url, { headers: { 'User-Agent': 'HalalPinIt mall list builder' }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`Photon ${r.status}`);
  return (await r.json()).features || [];
}

async function locate(m) {
  const near = STATE_AT[m.state];
  const limit = MAX_KM[m.state] || 60;
  for (const q of [`${plain(m.name)}, ${m.town}`, plain(m.name), m.formerly && `${m.formerly}, ${m.town}`].filter(Boolean)) {
    let found;
    try { found = await photon(q, near); } catch (e) { await wait(3000); found = await photon(q, near).catch(() => []); }
    await wait(1100);
    const ok = found.filter((f) => f.properties.countrycode === 'MY')
      .map((f) => ({ f, at: [f.geometry.coordinates[1], f.geometry.coordinates[0]] }))
      .filter((x) => km(x.at, near) <= limit);
    // Prefer something that is a mall or shop, then whatever is first.
    const best = ok.find((x) => ['mall', 'retail', 'department_store', 'commercial'].includes(x.f.properties.osm_value)) || ok[0];
    if (best) return { at: best.at, how: `${q} → ${best.f.properties.name || '?'} (${best.f.properties.osm_value})` };
  }
  return null;
}

// Hand-checked positions (from OpenStreetMap) for malls Photon misses or misplaces: "Name": [lat, lng].
export const FIX = {
  'Cheras LeisureMall': [3.09087, 101.74231],
  'Fahrenheit88': [3.14705, 101.71291],
  'TBG Mall @ Terminal Bersepadu Gombak': [3.23049, 101.72507],
  'GM Klang Wholesale City': [2.99075, 101.44928],
  'KIPMall Kota Warisan': [2.82298, 101.69542],
  'KIPMall Desa Coalfields': [3.23641, 101.48989],
  'Larkin Sentral': [1.49571, 103.74256],
  'U Sentral Masai': [1.48609, 103.88952],
  'GurneyWalk': [5.43029, 100.31902],
  'Megamal Pinang Shopping Complex': [5.37676, 100.39939],
  'Petani Parade': [5.61281, 100.48483],
  'The Shore Shopping Gallery': [2.20248, 102.2501],
  'Pantai Timor Shopping Center (Pintu Pong)': [6.13063, 102.24074],
  'Mydin Mall Gong Badak': [5.3551, 103.0962],
  'Kemaman Center Point Complex': [4.23287, 103.42218],
  'City Mall Shopping Centre': [5.96172, 116.09653],
  'EG Mall Penampang': [5.9283, 116.09112],
  'Sing Kwong Shopping Complex': [2.26547, 111.85956],
  // Looked up by hand on 2026-12-07 (not in Photon/OpenStreetMap under these names).
  'KIPMall Setapak': [3.20433, 101.72109],
  'Banting Centro Mall (BCM)': [2.81477, 101.50302],
  '1Plaza Kuala Selangor': [3.32137, 101.27208],
  'Sabak Sentral Mall': [3.77025, 100.98347],
  'U Sentral Segamat': [2.51282, 102.82144],
  'Melaka Premier Outlet': [2.44361, 102.20584],
  'TMG Mall Tanjung Lumpur': [3.77676, 103.32002],
  'KSM Mall': [6.1132, 102.2499],
  'EG Mall Inanam': [6.00614, 116.14487],
  'Centre Point Shopping Complex Lahad Datu': [5.02224, 118.3294],
  'Tun Jugah Shopping Center': [1.55705, 110.35323],
  'NAIM Street Mall': [3.17048, 113.04816],
};

// Malls to leave out rather than show in the wrong spot (none right now).
export const SKIP = new Set([]);

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const list = malls();
  console.log(`${list.length} malls`);
  const rows = [], missing = [], log = [];
  for (const [i, m] of list.entries()) {
    if (SKIP.has(m.name)) { missing.push(`${m.name} (${m.town}, ${m.state}), left out on purpose`); continue; }
    const hit = FIX[m.name] ? { at: FIX[m.name], how: 'hand-checked' } : await locate(m);
    if (!hit) { missing.push(`${m.name} (${m.town}, ${m.state})`); continue; }
    rows.push([m.name, m.town, m.state, +hit.at[0].toFixed(5), +hit.at[1].toFixed(5), m.formerly]);
    log.push(`${i + 1}. ${m.name} = ${hit.at[0].toFixed(5)},${hit.at[1].toFixed(5)} ← ${hit.how}`);
    if ((i + 1) % 25 === 0) console.log(`  ${i + 1} done`);
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  writeFileSync(join(root, 'public/malls-my.js'),
    `// Malaysian malls with their map position: [name, town, state, lat, lng, formerly called].\n` +
    `// Made by scripts/geocode-malls-my.mjs from the owner's list of 352 malls (2026-12-07). Edit FIX there, then run it again.\n` +
    `export const MALLS_MY = ${JSON.stringify(rows).replace(/\],\[/g, '],\n  [').replace(/^\[\[/, '[\n  [').replace(/\]\]$/, ']\n]')};\n`);
  writeFileSync(process.env.GEOCODE_LOG || join(root, 'geocode-malls-my.log'), log.join('\n') + '\n\nNOT FOUND:\n' + missing.join('\n') + '\n');
  console.log(`found ${rows.length}, not found ${missing.length}`);
  for (const m of missing) console.log(`  not found: ${m}`);
}
