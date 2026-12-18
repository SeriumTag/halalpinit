// Tidying long pasted addresses so the address search can find them (public/shared.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addressTries, postcodeIn, knownKinds, kindShown, kindsShown, kindText, foodTerms, deviceKind, LOC_HELP } from '../public/shared.js';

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
  assert.deepEqual(knownKinds({ type: 'seafood', address: '1 Road' }), []);
  assert.equal(kindShown(mallCafe), 'mall');
  assert.equal(kindShown({ ...mallCafe, kindTop: 'food_court' }), 'food_court', 'the community wins');
  assert.equal(kindShown({ type: 'grill' }), null);
});

test('one line with the top 3 kinds', () => {
  const mallCafe = { type: 'cafe', address: '1 Northpoint Drive, Singapore 768019' };
  assert.equal(kindText(mallCafe), '🛍️ Shopping Mall · ☕ Cafe');
  assert.deepEqual(kindsShown({ ...mallCafe, kinds: { hawker: 1, food_court: 4, mall: 4, mrt: 2 } }), ['mall', 'food_court', 'mrt'], 'votes win, ties in list order');
  assert.equal(kindText({ type: 'seafood' }), '');
});

test('food words: a category or one of its words gives the whole category', () => {
  const n = foodTerms('Noodles');
  assert.equal(n.cat.key, 'noodles');
  assert.ok(n.terms.includes('mee') && n.terms.includes('laksa'));
  assert.equal(foodTerms('mee').cat.key, 'noodles');
  assert.equal(foodTerms('Indian').cat.label, 'Indian');
  assert.deepEqual(foodTerms('hawker').kinds, ['hawker']);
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
