// Run once (node scripts/prayer-sg.mjs) to refresh public/prayer-sg.js: Singapore mosques and musollahs (prayer rooms).
// Mosques: OpenStreetMap (place_of_worship + religion=muslim with a Singapore postcode), saved 2026-12-17. ODbL, credited on the map.
// Musollahs: the owner's list (an HHWT round-up, Sep 2024), directions written in our own words. Positions from the postal code (Nominatim).
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// [name, address, lat, lng]
export const MOSQUES = [
  ["Masjid Abdul Aleem Siddique","90 Lorong K Telok Kurau, Singapore 425723",1.31309,103.91274],
  ["Masjid Abdul Gafoor","41 Dunlop Street, Singapore 209369",1.3044,103.85374],
  ["Masjid Abdul Hamid Kampung Pasiran","10 Gentle Road, Singapore 309194",1.31997,103.84106],
  ["Masjid Ahmad","2 Lorong Sarhad, Singapore 119173",1.28087,103.78722],
  ["Masjid Ahmad Ibrahim","15 Jalan Ulu Seletar, Singapore 769227",1.40667,103.82067],
  ["Masjid Al Istiqamah","2 Serangoon North Avenue 2, Singapore 555876",1.36922,103.87563],
  ["Masjid Al-Abdul Razak","30 Jalan Ismail, Singapore 419285",1.32343,103.90731],
  ["Masjid Al-Abrar","192 Telok Ayer Street, Singapore 068635",1.28031,103.84726],
  ["Masjid Al-Amin","50 Telok Blangah Way, Singapore 098801",1.27518,103.81927],
  ["Masjid Al-Ansar","155 Bedok North Avenue 1, Singapore 469751",1.32699,103.92635],
  ["Masjid Al-Burhani","39 Hill Street, Singapore 179364",1.29338,103.85043],
  ["Masjid Al-Falah","22 Bideford Road, Singapore 229923",1.30377,103.83666],
  ["Masjid Al-Firdaus","11 Jalan Ibadat, Singapore 698955",1.37494,103.71643],
  ["Masjid Al-Huda","34 Jalan Haji Alias, Singapore 268534",1.32332,103.79492],
  ["Masjid Al-Iman","10 Bukit Panjang Ring Road, Singapore 679943",1.37812,103.77276],
  ["Masjid Al-Islah","30 Punggol Field, Singapore 828812",1.40127,103.90149],
  ["Masjid Al-Istighfar","2 Pasir Ris Walk, Singapore 518239",1.37106,103.96412],
  ["Masjid Al-Khair","1 Teck Whye Crescent, Singapore 688847",1.38264,103.75],
  ["Masjid Al-Mawaddah","151 Compassvale Bow, Singapore 544997",1.38342,103.89021],
  ["Masjid Al-Mukminin","271 Jurong East Street 21, Singapore 609603",1.33911,103.74152],
  ["Masjid Al-Muttaqin","5140 Ang Mo Kio Avenue 6, Singapore 569844",1.37046,103.84603],
  ["Masjid Al-Taqua","11A Jalan Bilal, Singapore 468862",1.32191,103.95355],
  ["Masjid Alkaff Kampung Melayu","200 Bedok Reservoir Road, Singapore 479221",1.33668,103.91399],
  ["Masjid Alkaff Upper Serangoon","66 Pheng Geck Avenue, Singapore 348261",1.3329,103.87064],
  ["Masjid An-Nahdhah","9A Bishan Street 14, Singapore 579786",1.35354,103.85128],
  ["Masjid An-Nur","6 Admiralty Road, Singapore 739983",1.44072,103.77188],
  ["Masjid Angullia","265 Serangoon Road, Singapore 218099",1.31063,103.85406],
  ["Masjid Ar-Raudhah","30 Bukit Batok East Avenue 2, Singapore 659919",1.35164,103.75601],
  ["Masjid Assyafaah","1 Admiralty Lane, Singapore 757620",1.45574,103.81938],
  ["Masjid Assyakirin","550 Yung An Road, Singapore 618617",1.33537,103.71949],
  ["Masjid Ba'alwie","2 Lewis Road, Singapore 258590",1.32069,103.82255],
  ["Masjid Bencoolen","59 Bencoolen Street, Singapore 189630",1.29934,103.85035],
  ["Masjid Darul Aman","1 Jalan Eunos, Singapore 419493",1.31798,103.90462],
  ["Masjid Darul Ghufran","503 Tampines Avenue 5, Singapore 529651",1.3554,103.93991],
  ["Masjid Darul Makmur","950 Yishun Avenue 2, Singapore 769099",1.43686,103.83433],
  ["Masjid Darussalam","3002 Commonwealth Avenue West, Singapore 129579",1.31248,103.77111],
  ["Masjid En-Naeem","120 Tampines Road, Singapore 535136",1.36098,103.89253],
  ["Masjid Haji Mohd Salleh","245 Geylang Road, Singapore 389304",1.31239,103.87693],
  ["Masjid Haji Muhammad Salleh","37 Palmer Road, Singapore 079424",1.27277,103.84746],
  ["Masjid Haji Yusoff","2 Hillside Drive, Singapore 548920",1.3558,103.87971],
  ["Masjid Hajjah Fatimah","4001 Beach Road, Singapore 199584",1.30283,103.86295],
  ["Masjid Hajjah Rahimabi Kebun Limau","76 Kim Keat Road, Singapore 328835",1.32616,103.85484],
  ["Masjid Hang Jebat","100 Jalan Hang Jebat, Singapore 139533",1.28956,103.79863],
  ["Masjid Hasanah","492 Teban Gardens, Singapore 608878",1.32169,103.7382],
  ["Masjid Hussain Sulaiman","394 Pasir Panjang Road, Singapore 118730",1.29138,103.77172],
  ["Masjid Jamae (Chulia)","218 South Bridge Road, Singapore 058767",1.28318,103.84543],
  ["Masjid Jamek Queenstown","946 Margaret Drive, Singapore 149309",1.29298,103.81545],
  ["Masjid Jamiyah Ar-Rabitah","601 Tiong Bahru Road, Singapore 158787",1.28833,103.82017],
  ["Masjid Kampong Delta","10 Delta Avenue, Singapore 169831",1.29165,103.82837],
  ["Masjid Kampung Siglap","451 Marine Parade Road, Singapore 449283",1.30996,103.92754],
  ["Masjid Kassim","450 Changi Road, Singapore 419877",1.3187,103.91225],
  ["Masjid Khadijah","583 Geylang Road, Singapore 389522",1.31414,103.88611],
  ["Masjid Khalid","130 Joo Chiat Road, Singapore 427727",1.31355,103.8991],
  ["Masjid Maarof","20 Jurong West Street 26, Singapore 648125",1.34851,103.70498],
  ["Masjid Malabar","471 Victoria Street, Singapore 198370",1.30512,103.85978],
  ["Masjid Moulana Mohd Ali","80 Raffles Place, Singapore 048624",1.28533,103.85002],
  ["Masjid Muhajirin","275 Braddell Road, Singapore 579704",1.34299,103.85206],
  ["Masjid Mujahidin","590 Stirling Road, Singapore 148952",1.29813,103.80096],
  ["Masjid Mydin","67 Jalan Lapang, Singapore 419007",1.32252,103.91527],
  ["Masjid Omar Kampung Melaka","10 Keng Cheow Street, Singapore 059607",1.28783,103.84434],
  ["Masjid Omar Salmah","441-B Jalan Mashhor, Singapore 299173",1.33468,103.8319],
  ["Masjid Petempatan Melayu Sembawang","27-B Jalan Mempurong, Singapore 759055",1.45906,103.84175],
  ["Masjid Pusara Aman","11 Lim Chu Kang Road, Singapore 719452",1.37285,103.69442],
  ["Masjid Sallim Mattar","1 Mattar Road, Singapore 387725",1.32575,103.88123],
  ["Masjid Sultan","3 Muscat Street, Singapore 198833",1.30222,103.85899],
  ["Masjid Taha","118 Onan Road, Singapore 424530",1.31364,103.89805],
  ["Masjid Tasek Utara","46 Bristol Road, Singapore 219852",1.31313,103.84872],
  ["Masjid Temenggong Daeng Ibrahim","30 Telok Blangah Road, Singapore 098827",1.26663,103.82451],
  ["Masjid Tentera Di Raja","81 Clementi Road, Singapore 129797",1.29875,103.76917],
  ["Masjid Wak Tanjong","25 Paya Lebar Road, Singapore 409004",1.31748,103.8919],
  ["Masjid Yusof Ishak","10 Woodlands Drive 17, Singapore 737740",1.4265,103.79616]
];

// [name, address, how to find it]. Left out as gone or temporary: Noah Travel (739 North Bridge Rd), Bishan Stadium,
// Clifford Centre, AXA Tower, Singapore Zoo first-aid room.
export const MUSOLLAHS = [
  ['Marina Square musollah', '6 Raffles Boulevard, Singapore 039594', 'Basement 1 carpark, Green Zone, near lot 67 (escalator between Coffee Bean and 4Fingers). Men and women separate.'],
  ['Millennia Walk musollah', '9 Raffles Boulevard, Singapore 039596', 'B1 carpark, yellow zone, from lift lobby C. Men and women separate.'],
  ['Suntec City Tower 3 musollah', '3 Temasek Boulevard, Singapore 038983', 'Level 3 lift lobby of Tower 3, near Teo Heng KTV. Men and women separate.'],
  ['Raffles City musollah', '252 North Bridge Road, Singapore 179103', 'Level 2, down the hallway towards Fairmont hotel. Small; men and women separate.'],
  ['The Adelphi musollah', '1 Coleman Street, Singapore 179803', 'Level 3, through the Staircase 2 door beside #03-09. One shared room.'],
  ['Peninsula Shopping Centre musollah', '3 Coleman Street, Singapore 179804', 'Staircase landing outside #B1-08. Small; one shared space.'],
  ['LASALLE College of the Arts musollah', '1 McNally Street, Singapore 187940', 'B2 carpark, from the Block E lift. Men and women separate.'],
  ['DUO Galleria musollah', '7 Fraser Street, Singapore 189356', 'Level 1, follow the prayer signs (Bugis MRT exit E). Men and women separate.'],
  ['Royal Plaza on Scotts musollah', '25 Scotts Road, Singapore 228220', 'Hotel level 2, along the corridor. Men and women separate; open 24 hours.'],
  ['Wisma Atria musollah', '435 Orchard Road, Singapore 238877', 'Level 7 carpark, behind the Staircase 2 door (service lift 9 near Isetan). One shared room.'],
  ['Lucky Plaza musollah', '304 Orchard Road, Singapore 238863', 'Level 8 carpark near lots 433 to 435 (cargo lift). One shared space.'],
  ['Hong Leong Building musollah', '16 Raffles Quay, Singapore 048581', 'Carpark levels 5 and 7, in the corner. One shared space each.'],
  ['Republic Plaza musollah', '9 Raffles Place, Singapore 048619', 'Level 2 carpark, by the reserved parking. Men and women separate.'],
  ['Marina One East Tower musollah', '7 Straits View, Singapore 018936', 'B2, past Nail Bliss. Men and women separate.'],
  ['International Plaza musollah', '10 Anson Road, Singapore 079903', 'Level 7 carpark near lifts 19 and 20 (lobby G). One shared space.'],
  ['Furama City Centre musollah', '60 Eu Tong Sen Street, Singapore 059804', 'Lobby level beside the toilets; ask reception if it is locked. Men and women separate.'],
  ['Furama RiverFront musollah', '405 Havelock Road, Singapore 169633', 'Level 3, end of the corridor past Kintamani restaurant. Small.'],
  ['Asia Square Tower 1 musollah', '8 Marina View, Singapore 018960', 'Carpark level 4, yellow zone. One shared space.'],
  ['Plaza Singapura musollah', '68 Orchard Road, Singapore 238839', 'Level 5 beside #05-04/05, by the exit door. Spaces for men and women.'],
  ['Universal Studios Singapore musollah', '8 Sentosa Gateway, Singapore 098269', 'Inside the park, next to Battlestar Galactica. Men and women separate.'],
  ['Beach Station musollah (Sentosa)', '50 Beach View, Singapore 098604', 'Basement 1 carpark next to lot 198. Men and women separate.'],
  ['Resorts World Sentosa musollah (The Forum)', '26 Sentosa Gateway, Singapore 098138', 'The Forum, along the restaurants, near Streats. Men and women separate.'],
  ['Century Square musollah', '2 Tampines Central 5, Singapore 529509', 'Men: Basement 1. Women: Level 2.'],
  ['Kallang Wave Mall musollah', '1 Stadium Place, Singapore 397628', 'Corridor beside FairPrice Xtra, by the toilets. One shared space.'],
  ['PLQ Mall musollah', '10 Paya Lebar Road, Singapore 409057', 'B1 carpark, past the trolley return. Men and women separate.'],
  ['Tampines Mall musollah', '4 Tampines Central 5, Singapore 529510', 'Level 3, past the toilets near H&M. Small; men and women separate.'],
  ['IKEA Tampines musollah', '60 Tampines North Drive 2, Singapore 528764', 'Near the toilets. Men and women separate.'],
  ['Downtown East musollah', '1 Pasir Ris Close, Singapore 519599', 'Men and women separate.'],
  ['Elias Mall musollah', '625 Elias Road, Singapore 510625', 'Block 624A carpark level 1, up the small stairs (from the Sheng Siong exit). No ablution area.'],
  ['Singapore EXPO musollah', '1 Expo Drive, Singapore 486150', 'Level 2 at the end of Hall 6. Men and women separate.'],
  ['Queensway Shopping Centre musollah', '1 Queensway, Singapore 149053', 'Level 2, through the Staircase D door. One shared space.'],
  ['IKEA Alexandra musollah', '317 Alexandra Road, Singapore 159965', 'Basement 1, down the escalator from the main entrance. Men and women separate.'],
  ['Al-Azhar Restaurant musollah', '11 Cheong Chin Nam Road, Singapore 599736', 'Upstairs; ask the staff. For diners.'],
  ['IMM musollah', '2 Jurong East Street 21, Singapore 609601', 'Level 4 from lobby A, by the staff cafeteria. Men and women separate.'],
  ['Jurong Point musollah', '1 Jurong West Central 2, Singapore 648886', 'B2 carpark, near Eu Yan Sang. Men and women separate.'],
  ['Waterway Point musollah', '83 Punggol Central, Singapore 828761', 'B2 carpark entrance, near the lift lobby by FairPrice Finest. Informal; one shared space.']
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function where(address) {
  const code = address.match(/(\d{6})$/)[1];
  const r = await fetch(`https://nominatim.openstreetmap.org/search?postalcode=${code}&country=sg&format=json&limit=1`, { headers: { 'User-Agent': 'halalpinit-data-script' } });
  const [hit] = await r.json();
  return hit ? [+(+hit.lat).toFixed(5), +(+hit.lon).toFixed(5)] : null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const rows = MOSQUES.map(([name, address, lat, lng]) => ['mosque', name, address, lat, lng, '']);
  for (const [name, address, how] of MUSOLLAHS) {
    const at = await where(address);
    await sleep(1100);
    if (!at) { console.log('NOT FOUND', name, address); continue; }
    rows.push(['musollah', name, address, ...at, how]);
  }
  writeFileSync(join(root, 'public/prayer-sg.js'),
    '// Singapore mosques and musollahs: [kind, name, address, lat, lng, how to find it].\n' +
    '// Made by scripts/prayer-sg.mjs (mosques from OpenStreetMap; musollahs last checked Sep 2024). Edit there, then run it again.\n' +
    `export const PRAYER_SG = [\n  ${rows.map((r) => JSON.stringify(r)).join(',\n  ')}\n];\n`);
  console.log(rows.length, 'spots');
}
