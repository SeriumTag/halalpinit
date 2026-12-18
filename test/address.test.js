// Tidying long pasted addresses so the address search can find them (public/shared.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addressTries, postcodeIn, knownKinds, kindShown, kindsShown, kindText, foodTerms } from '../public/shared.js';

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
