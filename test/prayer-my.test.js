// Malaysia: masjid and surau by map square (public/prayer-my/), and JAKIM zones and times (public/prayer-times-my/).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { kindOf, cellOf, MALL_SURAU } from '../scripts/prayer-my.mjs';
import { zoneFor, nextPrayer } from '../public/prayer-time.js';

const dir = new URL('../public/prayer-my/', import.meta.url);
const json = (f) => JSON.parse(readFileSync(new URL(f, dir)));

test('masjid, surau and others are told apart by name', () => {
  assert.equal(kindOf('Masjid Jamek Sultan Abdul Samad'), 'mosque');
  assert.equal(kindOf('Surau Al-Hidayah'), 'musollah');
  assert.equal(kindOf('Musolla Aeon Mall'), 'musollah');
  assert.equal(kindOf('Makam Sultan Mahmud'), null);
  assert.equal(kindOf('Kompleks Islam'), null);
  assert.equal(kindOf('Kompleks Islam', { building: 'mosque' }), 'mosque');
});

test('every square file holds places inside that square', () => {
  const cells = json('cells.json');
  assert.ok(cells.length > 50);
  let n = 0;
  for (const c of cells) {
    for (const [kind, name, address, lat, lng] of json(`${c}.json`)) {
      assert.ok(['mosque', 'musollah'].includes(kind) && name && typeof address === 'string', name);
      assert.equal(cellOf(lat, lng), c, name);
      n++;
    }
  }
  assert.equal(json('index.json').length, n);
  assert.ok(readdirSync(dir).length === cells.length + 2);
});

test('search index has Masjid Negara', () => {
  assert.ok(json('index.json').some(([k, name]) => k === 'm' && /masjid negara/i.test(name)));
});

const zones = JSON.parse(readFileSync(new URL('../public/prayer-times-my/zones.json', import.meta.url)));
test('the nearest JAKIM zone is found for big towns', () => {
  const z = (lat, lng) => zoneFor(lat, lng, zones)?.code;
  assert.equal(z(3.1579, 101.7116), 'WLY01'); // KLCC
  assert.equal(z(1.4927, 103.7414), 'JHR02'); // Johor Bahru
  assert.equal(z(5.4141, 100.3288), 'PNG01'); // George Town
  assert.equal(z(3.0733, 101.5185), 'SGR01'); // Shah Alam
  assert.equal(z(5.9804, 116.0735), 'SBH07'); // Kota Kinabalu
  assert.equal(z(1.5535, 110.3593), 'SWK08'); // Kuching
  assert.equal(z(13.75, 100.5), undefined); // Bangkok: no zone
});

test('JAKIM times give the next prayer and roll over to tomorrow', () => {
  const rows = JSON.parse(readFileSync(new URL('../public/prayer-times-my/WLY01.json', import.meta.url)));
  const day = rows.find((r) => r[0] === '2026-12-18');
  assert.ok(day);
  // 18 Dec 2026, 21:30 in Malaysia: after Isyak, so tomorrow's Subuh.
  const n = nextPrayer(new Date('2026-12-18T13:30:00Z'), rows, false);
  assert.equal(n.name, 'Subuh');
  assert.equal(n.time, rows.find((r) => r[0] === '2026-12-19')[1]);
  // A day JAKIM has not published: nothing, not a guess.
  assert.equal(nextPrayer(new Date('2030-01-01T00:00:00Z'), rows, false), null);
});

test('every hand-checked Johor Bahru mall surau is on the map, in its square, with directions', () => {
  const rows = [...json('1_103.5.json'), ...json('1.5_103.5.json')].filter((r) => r[5]);
  assert.equal(rows.length, MALL_SURAU.length);
  for (const [mall, how] of MALL_SURAU) {
    const r = rows.find((x) => x[1] === `Surau @ ${mall}`);
    assert.ok(r, mall);
    assert.equal(r[0], 'musollah');
    assert.equal(r[5], how);
    assert.equal(cellOf(r[3], r[4]), r[3] < 1.5 ? '1_103.5' : '1.5_103.5');
  }
  assert.ok(json('index.json').some((r) => r[1] === 'Surau @ KSL City Mall'));
});
