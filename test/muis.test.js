// The MUIS list converter (public/muis.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromMuis, tidyName, unitAndLevel, titleCase } from '../public/muis.js';

const entry = (o = {}) => ({
  certificate_number: 'EEBN1', name: 'DOUGH CULTURE PTE. LTD.', address: '930 YISHUN AVENUE 2 #B1-10 NORTHPOINT 769098',
  postal_code: '769098', coordinates: { lat: 1.4296, lng: 103.836 },
  scheme: { name: 'Eating Establishment' }, sub_scheme: { name: 'Snack Bar / Bakery' }, type: { name: 'Default' }, ...o
});

test('names lose company suffixes and shouting, but keep brands', () => {
  assert.deepEqual(['DOUGH CULTURE PTE. LTD.', '4FINGERS CRISPY CHICKEN', 'A&W', 'KFC', 'MR BEAN', 'Jom! Chicken Rice (S8)', 'BBQ SDN BHD'].map(tidyName),
    ['Dough Culture', '4Fingers Crispy Chicken', 'A&W', 'KFC', 'Mr Bean', 'Jom! Chicken Rice (S8)', 'BBQ']);
  assert.equal(titleCase('930 YISHUN AVENUE 2 #B1-10 NORTHPOINT 769098'), '930 Yishun Avenue 2 #B1-10 Northpoint 769098');
});

test('unit and level come from the address', () => {
  assert.deepEqual(unitAndLevel('930 YISHUN AVENUE 2 #B1-10 NORTHPOINT 769098'), { unit: '#B1-10', level: -1 });
  assert.deepEqual(unitAndLevel('1 VISTA EXCHANGE GREEN #02-12/13/14/15 THE STAR VISTA 138617'), { unit: '#02-12/13/14/15', level: 2 });
  assert.deepEqual(unitAndLevel('749/751 NORTH BRIDGE ROAD #01 NIL 198717'), { unit: '#01', level: 1 });
  assert.deepEqual(unitAndLevel('97 HOUGANG AVENUE 8 538792'), { unit: '', level: 1 });
  assert.deepEqual(unitAndLevel('60 NANYANG DRIVE BASEMENT 1, Stall 3 637551'), { unit: '', level: -1 });
});

test('only places to eat at go on the map, typed sensibly', () => {
  const p = fromMuis(entry());
  assert.deepEqual(p, { cert: 'EEBN1', name: 'Dough Culture', address: '930 Yishun Avenue 2 #B1-10 Northpoint 769098', postal: '769098',
    unit: '#B1-10', level: -1, type: 'bakery', lat: 1.4296, lng: 103.836 });
  assert.equal(fromMuis(entry({ scheme: { name: 'Food Preparation Area' }, sub_scheme: { name: 'Catering Company' } })), null);
  assert.equal(fromMuis(entry({ sub_scheme: { name: 'Staff Canteen' } })), null);
  assert.equal(fromMuis(entry({ type: { name: 'Virtual Brand' } })), null);
  assert.equal(fromMuis(entry({ name: 'ALI CATERING' })), null);
  assert.equal(fromMuis(entry({ name: 'KFC', sub_scheme: { name: 'Restaurant' } })).type, 'fastfood');
  assert.equal(fromMuis(entry({ sub_scheme: { name: 'Hawker' }, name: 'NASI PADANG' })).type, 'stall');
  assert.equal(fromMuis(entry({ coordinates: null })).lat, null);
});

test('both lists merge by certificate, and borrow locations by postal code', async () => {
  const { mergeLists } = await import('../public/muis.js');
  const main = [entry(), entry({ certificate_number: 'EEBN2', name: 'KFC', sub_scheme: { name: 'Restaurant' } })];
  const daily = [
    { number: 'EEBN1', name: 'DOUGH CULTURE', address: 'x', type: 'Snack Bar / Bakery', scheme: 'Eating Establishment', postal: '769098' },
    { number: 'EERT3', name: "Anna's", address: '930 YISHUN AVENUE 2 #01-10 769098', type: 'Restaurant', scheme: 'Eating Establishment', postal: '769098' },
    { number: 'EERT4', name: 'NEW PLACE', address: '83 NEIL ROAD #01-10 089813', type: 'Restaurant', scheme: 'Eating Establishment', postal: '089813' },
    { number: 'FPCK5', name: 'KITCHEN', address: 'y', type: 'Central Kitchen', scheme: 'Food Preparation Area', postal: '238879' }
  ];
  const got = mergeLists(main, daily);
  assert.deepEqual(got.map((p) => p.cert), ['EEBN1', 'EEBN2', 'EERT3', 'EERT4']);
  assert.equal(got[0].name, 'Dough Culture', 'the main list wins');
  assert.deepEqual([got[2].name, got[2].lat, got[2].level], ["Anna's", 1.4296, 1]);
  assert.equal(got[3].lat, null, 'no neighbour to borrow from: looked up by postal code later');
});
