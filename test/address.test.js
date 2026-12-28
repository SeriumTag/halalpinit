// Tidying long pasted addresses so the address search can find them (public/shared.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addressTries, addressLike, bestAddress, spellOut, postcodeIn, knownKinds, kindShown, kindsShown, kindText, foodTerms, deviceKind, LOC_HELP, pickScore, walkText, walkMins, walkingLink, agoText, trustLine, dishText, levelOf, badgesOf, foodMatch, FOODS, AVATARS, eatingText, shareHalal, shareLinks } from '../public/shared.js';

test('a long Malaysian company address loses the company, unit, level and repeats', () => {
  const q = 'Al\u00ADMaidah Global SDN. BHD UNIT C\u00AD12\u00AD4, LEVEL 12, BLOCK C, MEGAN AVENUE II, NO. 12, JALAN YAP KWAN SENG, 50450 KUALA LUMPUR W.P. KUALA LUMPUR MALAYSIA, 50450, KUALA LUMPUR, Wilayah Persekutuan';
  const tries = addressTries(q);
  assert.ok(!tries[0].includes('\u00AD'), 'hidden soft hyphens are gone');
  assert.deepEqual(tries.slice(1), ['MEGAN AVENUE II, 12 JALAN YAP KWAN SENG, 50450 KUALA LUMPUR', 'MEGAN AVENUE II 50450', '12 JALAN YAP KWAN SENG, 50450 KUALA LUMPUR', '50450']);
});

test('a Singapore HDB address keeps the block number', () => {
  assert.deepEqual(addressTries('Blk 123 #01-45, Ang Mo Kio Ave 3, Singapore 560123').slice(1, 2), ['123 Ang Mo Kio Ave 3, 560123']);
});

test('a short search is tried as typed only', () => {
  assert.deepEqual(addressTries('Jalan Yap Kwan Seng'), ['Jalan Yap Kwan Seng']);
  assert.deepEqual(addressTries('  nasi\u200B lemak '), ['nasi lemak']);
});

test('a postcode in the search: 6 digits is Singapore, 5 is Malaysia, phone and unit numbers are not', () => {
  assert.deepEqual(postcodeIn('529510'), { code: '529510', country: 'sg' });
  assert.deepEqual(postcodeIn('Singapore 529510'), { code: '529510', country: 'sg' });
  assert.deepEqual(postcodeIn('81100 Johor Bahru'), { code: '81100', country: 'my' });
  for (const q of ['+65 91234567', '91234567', '#01-23', 'blk 123', 'nasi lemak', '']) assert.equal(postcodeIn(q), null, q);
});

test('what a place already tells us about its kind', () => {
  const mallCafe = { type: 'cafe', address: '1 Northpoint Drive, Singapore 768019' };
  assert.deepEqual(knownKinds(mallCafe), ['mall', 'cafe']);
  assert.deepEqual(knownKinds({ type: 'stall', address: '200 Victoria Street, Singapore 188476' }), ['mrt', 'hawker']);
  assert.deepEqual(knownKinds({ type: 'seafood', address: '1 Road' }), ['seafood']);
  assert.equal(kindShown(mallCafe), 'mall');
  assert.equal(kindShown({ ...mallCafe, kindTop: 'hawker' }), 'hawker', 'the community wins');
  assert.equal(kindShown({ type: 'grill' }), 'grill');
  assert.equal(kindShown({}), null);
});

test('the map icon of a new pin comes from the kinds picked', async () => {
  const { typeFromKinds, TYPES } = await import('../public/shared.js');
  const say = (...k) => typeFromKinds(k);
  assert.deepEqual([say('mall', 'cafe'), say('bakery', 'cafe'), say('hawker'), say('kopitiam'), say('fastfood', 'mall')], ['cafe', 'bakery', 'stall', 'stall', 'fastfood']);
  assert.deepEqual([say('food_truck', 'park'), say('home'), say('mall'), say()], ['stall', 'stall', 'restaurant', '']);
  for (const [t] of Object.entries(TYPES)) assert.equal(typeFromKinds(knownKinds({ type: t })), t);
});

test('one line with the top 3 kinds', () => {
  const mallCafe = { type: 'cafe', address: '1 Northpoint Drive, Singapore 768019' };
  assert.equal(kindText(mallCafe), '🛍️ Shopping Mall / Centre · ☕ Cafe');
  assert.deepEqual(kindsShown({ ...mallCafe, kinds: { cafe: 1, hawker: 4, mall: 4, mrt: 2 } }), ['mall', 'hawker', 'mrt'], 'votes win, ties in list order');
  assert.equal(kindText({ type: 'seafood' }), '🦐 Seafood');
  assert.equal(kindText({}), '');
});

test('food words: a category or one of its words gives the whole category', () => {
  const n = foodTerms('Noodles');
  assert.equal(n.cat.key, 'noodles');
  assert.ok(n.terms.includes('mee') && n.terms.includes('laksa'));
  assert.equal(foodTerms('mee').cat.key, 'noodles');
  assert.equal(foodTerms('Indian').cat.label, 'Indian');
  assert.deepEqual(foodTerms('hawker').kinds, ['hawker']);
  // Names that were joined into another one are still understood.
  for (const [q, k] of [['food court', 'hawker'], ['condo', 'hdb'], ['r&r', 'petrol'], ['bus interchange', 'mrt'], ['shopping centre', 'mall'], ['van', 'food_truck'], ['warung', 'street'], ['bazaar', 'night_market']]) assert.deepEqual(foodTerms(q).kinds, [k], q);
  assert.deepEqual(foodTerms('xyz'), { cat: null, terms: ['xyz'], kinds: [] });
});

test('location help: the right steps for each phone and browser', () => {
  const UA = {
    iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1',
    ipad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
    android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
    samsung: 'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0 Mobile Safari/537.36',
    windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
  };
  assert.equal(deviceKind(UA.iphone), 'ios-safari');
  assert.equal(deviceKind(UA.iphone, true), 'ios-brave', 'Brave on iPhone looks like Safari, but navigator.brave gives it away');
  assert.equal(deviceKind(UA.iphoneChrome), 'ios-chrome');
  assert.equal(deviceKind(UA.ipad, false, 5), 'ios-safari', 'an iPad says Macintosh but has touch');
  assert.equal(deviceKind(UA.ipad, false, 0), 'mac');
  assert.equal(deviceKind(UA.android), 'android-chrome');
  assert.equal(deviceKind(UA.samsung), 'android-samsung');
  assert.equal(deviceKind(UA.windows), 'windows');
  assert.equal(deviceKind(''), 'other');
  for (const kind of ['ios-safari', 'ios-brave', 'ios-chrome', 'ios-firefox', 'ios-edge', 'android-chrome', 'android-samsung', 'android-brave', 'windows', 'mac', 'other']) {
    assert.ok(LOC_HELP[kind]?.length >= 3, kind);
  }
  assert.match(LOC_HELP['ios-brave'].join(' '), /Brave/);
  assert.match(LOC_HELP.windows.join(' '), /desktop apps/);
});

test('picks: ranking, walking time, trust line and dish line', () => {
  const base = { status: 'confirmed', certified: true, certifiedConfirmed: true, certBody: 'MUIS', muis: true, worth: { one: 0, two: 0 }, posts: 0 };
  assert.equal(pickScore({ ...base, flagged: true }), null, 'a flagged place is never a pick');
  assert.equal(pickScore({ ...base, status: 'removed' }), null);
  const near = pickScore(base, {}, 300);
  const farUnsure = pickScore({ ...base, certifiedConfirmed: false, muis: false }, {}, 1900);
  assert.ok(near > farUnsure, 'certified and close beats unconfirmed and far');
  // 2 km costs about as much as a strong "Must try" lead (10 votes against 3).
  const loved = pickScore({ ...base, worth: { one: 0, two: 5 } }, {}, 2000);
  const meh = pickScore({ ...base, worth: { one: 1, two: 1 } }, {}, 0);
  assert.ok(Math.abs(loved - meh) < 12, `${loved} vs ${meh}`);
  assert.ok(pickScore(base, { nope: 3 }) < pickScore(base), '"Not for me" lowers it');
  assert.ok(pickScore(base, { topDish: { name: 'Mee', n: 2 }, photo: '/img/photo/1.jpg' }) > pickScore(base), 'proof helps');

  assert.equal(walkText(320), '4 min walk');
  assert.equal(walkText(10), '1 min walk');
  assert.equal(walkText(1800), '1.8 km');

  const now = new Date('2026-12-20T12:00:00Z').getTime();
  assert.equal(agoText('2026-12-20T08:00:00Z', now), 'today');
  assert.equal(agoText('2026-12-17T12:00:00Z', now), '3 days ago');
  assert.equal(agoText('2026-10-01T12:00:00Z', now), '2 months ago');
  assert.equal(trustLine({ ...base }, { confirmers: 6, checkedAt: '2026-12-17T12:00:00Z' }, now), '✅ MUIS certified · confirmed by 6 · last checked 3 days ago');
  assert.equal(trustLine({ ...base, certified: false, muslimOwned: true, muslimConfirmed: true, muis: false }, { confirmers: 3 }, now), '✅ Muslim-owned · confirmed by 3');
  assert.match(trustLine({ ...base, certifiedConfirmed: false }), /^⚠️ MUIS certified · not confirmed yet/);
  assert.equal(trustLine({ ...base, flagged: true }), '⚠️ Someone flagged this: being checked');

  assert.equal(dishText({ topDish: { name: 'Nasi lemak', n: 4 } }), 'People order: Nasi lemak (4)');
  assert.equal(dishText({ topDish: { name: 'Nasi lemak', n: 1 } }), 'Tried here: Nasi lemak');
  assert.equal(dishText({}), '');
});

test('Me page: levels, badges and favourite food matches', () => {
  assert.deepEqual([levelOf(0).name, levelOf(0).toNext, levelOf(0).next.name], ['Newcomer', 20, 'Explorer']);
  assert.deepEqual([levelOf(84).name, levelOf(84).toNext, levelOf(84).next.name], ['Halal Hunter', 66, 'Food Guide']);
  assert.equal(levelOf(70).pct, 11);
  assert.deepEqual([levelOf(999).name, levelOf(999).next, levelOf(999).pct], ['Local Legend', null, 100]);
  const b = badgesOf({ pins: 1, confirms: 12 });
  assert.equal(b.length, 8);
  assert.deepEqual(b.filter((x) => x[3]).map((x) => x[1]), ['First pin', 'Checker']);
  assert.equal(FOODS.length, 20);
  assert.equal(AVATARS.length, 24);
  assert.deepEqual(foodMatch({ name: 'Ramen Kaisen' }, {}, ['ramen']), ['ramen', '🍜 Ramen']);
  assert.deepEqual(foodMatch({ name: 'Kopi Corner' }, { topDish: { name: 'Mee Goreng' } }, ['mee']), ['mee', '🍝 Mee and noodles']);
  assert.equal(foodMatch({ name: 'Scampi House' }, {}, ['satay']), null);
  assert.equal(foodMatch({ name: 'Ramen Kaisen' }, {}, []), null);
});

test('walking time to a place to pray', () => {
  assert.equal(walkMins(10), '1 min');
  assert.equal(walkMins(450), '6 min');
  assert.equal(walkMins(4800), '1 h');
  assert.equal(walkMins(5600), '1 h 10 min');
  assert.equal(walkMins(12000), null);
  assert.match(walkingLink({ lat: 1.3, lng: 103.8, name: 'Masjid Sultan' }), /destination=1\.3,103\.8&travelmode=walking$/);
  assert.match(walkingLink({ lat: 1.3, lng: 103.8, name: 'Masjid Sultan' }, true), /dirflg=w&q=Masjid%20Sultan$/);
});

test('Singapore stops at the Johor Strait', async () => {
  const { inSingapore, PRAYER } = await import('../public/shared.js');
  const fs = await import('node:fs');
  assert.equal(inSingapore({ lat: 1.436, lng: 103.786 }), true); // Woodlands
  assert.equal(inSingapore({ lat: 1.3, lng: 103.64 }), true); // Tuas
  assert.equal(inSingapore({ lat: 1.462, lng: 103.764 }), false); // Johor Bahru City Square
  assert.equal(inSingapore({ lat: 1.47, lng: 103.9 }), false); // Pasir Gudang
  assert.deepEqual(PRAYER.filter((x) => !inSingapore({ lat: x.lat, lng: x.lng })).map((x) => x.name), []);
  const my = JSON.parse(fs.readFileSync(new URL('../public/prayer-my/index.json', import.meta.url)));
  assert.deepEqual(my.filter(([, , lat, lng]) => inSingapore({ lat, lng })).map((r) => r[1]), []);
});

test('List photos: 4 or 5 stars only, at most 2 a place, up to 30, shuffled', async () => {
  const { pickPhotos } = await import('../public/shared.js');
  const places = new Map([[1, { id: 1 }], [2, { id: 2 }], [3, { id: 3 }]]);
  const rows = [
    { postId: 1, placeId: 1, stars: 5 }, { postId: 2, placeId: 1, stars: 4 }, { postId: 3, placeId: 1, stars: 5 },
    { postId: 4, placeId: 2, stars: null, placeRating: 4.8 }, { postId: 5, placeId: 3, stars: null, placeRating: 2 }, { postId: 6, placeId: 9, stars: 5 }];
  const got = pickPhotos(rows, places, { random: () => 0 });
  assert.equal(got.filter((x) => x.placeId === 1).length, 2, 'at most 2 from one place');
  assert.ok(got.some((x) => x.postId === 4), 'no answer, but the place is rated 4.8');
  assert.ok(!got.some((x) => x.postId === 5), 'no answer and a place rated 2');
  assert.ok(!got.some((x) => x.postId === 6), 'not a place in the list');
  const many = Array.from({ length: 50 }, (_, i) => ({ postId: i, placeId: 100 + i, stars: 5 }));
  assert.equal(pickPhotos(many, new Map(many.map((x) => [x.placeId, { id: x.placeId }]))).length, 30);
});

test('name-logos: a few letters from the main words, the same colour every time', async () => {
  const { logoOf } = await import('../public/shared.js');
  assert.equal(logoOf('Old Chang Kee').text, 'OCK');
  assert.equal(logoOf('Crave').text, 'CR');
  assert.equal(logoOf('Shami Banana Leaf Delights (MR1) @ Kopitiam Northpoint').text, 'SBL');
  assert.equal(logoOf('Telur Thai (S8) @ Kopitiam Northpoint').text, 'TT');
  assert.equal(logoOf('The Coffee Bean & Tea Leaf').text, 'CBT');
  assert.equal(logoOf('Restoran Al-Azhar').text, 'AA');
  assert.equal(logoOf('Kopitiam').text, 'KO');
  assert.equal(logoOf('').text, '?');
  assert.equal(logoOf('Crave').colour, logoOf('Crave').colour);
  assert.match(logoOf('Crave').colour, /^#[0-9a-f]{6}$/);
});

test('name parts: the shop name, its stall number and where it is', async () => {
  const { nameParts } = await import('../public/shared.js');
  assert.deepEqual(nameParts('Shami Banana Leaf Delights (MR1) @ Kopitiam Northpoint'), { main: 'Shami Banana Leaf Delights', stall: 'MR1', where: '@ Kopitiam Northpoint' });
  assert.deepEqual(nameParts('A-Po Hokkien Mee (S6)@Kopitiam Northpoint City'), { main: 'A-Po Hokkien Mee', stall: 'S6', where: '@ Kopitiam Northpoint City' });
  assert.deepEqual(nameParts('Telur Thai (S8) @ Kopitiam Northpoint'), { main: 'Telur Thai', stall: 'S8', where: '@ Kopitiam Northpoint' });
  assert.deepEqual(nameParts('Old Chang Kee'), { main: 'Old Chang Kee', stall: '', where: '' });
  assert.deepEqual(nameParts('Padang Lezat Indonesian Nasi Padang'), { main: 'Padang Lezat Indonesian Nasi Padang', stall: '', where: '' });
  assert.equal(nameParts('Ya Kun - Northpoint').main, 'Ya Kun');
  assert.deepEqual(nameParts('Subway (Bras Basah)'), { main: 'Subway', stall: '', where: 'Bras Basah' });
  assert.equal(nameParts('Kopi Stall (#01-23)').stall, '#01-23');
});

test('chain names: branches of one chain share a name, different shops do not', async () => {
  const { brandKey } = await import('../public/shared.js');
  assert.equal(brandKey('Kentucky Fried Chicken Management Pte Ltd'), 'kentucky fried chicken');
  assert.equal(brandKey('Subway @ Northpoint City'), 'subway');
  assert.equal(brandKey('Subway'), 'subway');
  assert.equal(brandKey("Domino's Pizza Singapore"), 'dominos pizza');
  assert.equal(brandKey('Old Chang Kee (Yishun)'), 'old chang kee');
  assert.equal(brandKey('Maki-San'), 'maki san');
  assert.equal(brandKey('Restoran Al-Azhar Sdn Bhd'), 'al azhar');
  assert.notEqual(brandKey('Super Sushi'), brandKey('Sushi Express'));
  assert.equal(brandKey('Pte Ltd'), null);
});

test('branchLabel: the mall, else the town, else the name or the street', async () => {
  const { branchLabel } = await import('../public/shared.js');
  assert.equal(branchLabel({ name: 'KFC', address: '1 Jurong West Central 2, Singapore 648886', lat: 1.3397, lng: 103.7067 }), 'Jurong Point');
  assert.equal(branchLabel({ name: 'KFC', address: '1 Some Road', lat: 1.4360, lng: 103.7866 }), 'Woodlands');
  assert.equal(branchLabel({ name: 'KFC @ Kota Tinggi', address: 'Jalan Lombong, 81900', lat: 1.73, lng: 103.9 }), 'Kota Tinggi');
  assert.equal(branchLabel({ name: 'KFC', address: 'Jalan Lombong, 81900 Kota Tinggi', lat: 1.73, lng: 103.9 }), 'Jalan Lombong');
});

test('sharing: the "I\'m eating here" message, halal line and chat links', () => {
  const my = { name: 'Restoran ZZ', address: 'Jalan Trus, 80000 Johor Bahru, Johor', muslimOwned: true, muslimConfirmed: true };
  assert.equal(eatingText(my), "🍽️ I'm eating at Restoran ZZ, Jalan Trus, 80000 Johor Bahru, Johor. Join me!");
  assert.equal(eatingText({ name: 'Kopi' }), "🍽️ I'm eating at Kopi. Join me!");
  assert.equal(shareHalal(my), '✅ Muslim-owned');
  assert.equal(shareHalal({ ...my, certified: true, certBody: 'JAKIM', certifiedConfirmed: false }), '✅ Muslim-owned', 'an unconfirmed badge is left out');
  assert.equal(shareHalal({ ...my, muslimConfirmed: false }), '', 'nothing confirmed, nothing claimed');
  assert.equal(shareHalal({ ...my, flagged: true }), '', 'flagged: nothing claimed');
  const to = shareLinks('A & B', 'https://halalpinit.com/food/a-b');
  assert.equal(new URL(to.whatsapp).searchParams.get('text'), 'A & B\nhttps://halalpinit.com/food/a-b');
  assert.equal(new URL(to.telegram).searchParams.get('url'), 'https://halalpinit.com/food/a-b');
  assert.equal(new URL(to.telegram).searchParams.get('text'), 'A & B');
});

test('a short address loses its unit and gets its short forms spelled out', () => {
  assert.equal(addressTries('31 woodlands ave 6 #05-12')[0], '31 woodlands Avenue 6');
  assert.equal(addressTries('blk 123 amk ave 3')[0], '123 Ang Mo Kio Avenue 3');
  assert.equal(addressTries('No 5 Jln Trus JB')[0], '5 Jalan Trus Johor Bahru');
  assert.equal(addressTries('level 3, 5 Sims Ave')[0], '5 Sims Avenue');
  assert.equal(addressTries('456 Tampines St 42').at(-1), 'Tampines Street 42', 'last, the street without the number');
  assert.equal(spellOut("St Andrew's Rd"), "St Andrew's Road", 'St first is a saint');
  for (const q of ['Lot 10', 'Level 33', 'coffee shop']) assert.deepEqual(addressTries(q), [q], q);
});

test('what reads like an address', () => {
  for (const q of ['31 woodlands ave 6', 'Blk 456 Tampines St 42', 'Lorong 5 Toa Payoh blk 75', 'No 5 Jln Trus']) assert.equal(addressLike(q), 'full', q);
  for (const q of ['Jalan Kayu', 'Yishun Ring Rd']) assert.equal(addressLike(q), 'street', q);
  for (const q of ['nasi lemak', 'KFC', 'Tampines', '730123', 'Causeway Point']) assert.equal(addressLike(q), '', q);
});

test('the found address that fits best, and whether it is exact', () => {
  const at = (name, number, street, postcode, town = 'Singapore') => ({ name, number, street, postcode, town, country: 'Singapore', address: [name, street, town, postcode].filter(Boolean).join(', ') });
  const amk = [at('Ang Mo Kio', undefined, 'Ang Mo Kio Avenue 3', '560343'), at('123 Ang Mo Kio Avenue 3', 'Blk 123', 'Ang Mo Kio Avenue 3', '560123')];
  const b = bestAddress('blk 123 amk ave 3', amk);
  assert.equal(b.at, amk[1]);
  assert.equal(b.exact, true);
  assert.equal(b.label, 'Blk 123 Ang Mo Kio Avenue 3');
  const near = bestAddress('999 amk ave 3', amk);
  assert.deepEqual([near.exact, near.number, near.label], [false, true, 'Ang Mo Kio Avenue 3']);
  assert.equal(bestAddress('blk 1 amk ave 9 singapore 560123', amk).at, amk[1], 'the postal code wins');
  assert.equal(bestAddress('qwerty road', amk), null, 'nothing fits');
  assert.equal(bestAddress('99 qwerty road', [at('99 Rowell Road', '99', 'Rowell Road', '207662')]), null, 'only "road" fits');
  const besar = [at('12 Jalan Loyang Besar', '12', 'Jalan Loyang Besar', '509394'), at('Jalan Besar', undefined, 'Jalan Besar', '208787')];
  const jb = bestAddress('12 jln besar', besar);
  assert.deepEqual([jb.at, jb.number, jb.label], [besar[1], true, 'Jalan Besar'], 'Jalan Loyang Besar is another street');
  assert.equal(bestAddress('tampinse street 42', [at('Tampines Street 42', undefined, undefined, '520447')]).exact, false, 'a typo is only the closest');
});
