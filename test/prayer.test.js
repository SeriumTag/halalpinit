import test from 'node:test';
import assert from 'node:assert/strict';
import { PRAYER, prayerSpots } from '../public/shared.js';

test('every place to pray has a name, a Singapore address and a spot in Singapore', () => {
  assert.ok(PRAYER.length > 100);
  for (const x of PRAYER) {
    assert.ok(['mosque', 'musollah'].includes(x.kind), x.name);
    assert.ok(x.name && /Singapore \d{6}$/.test(x.address), x.name);
    assert.ok(x.lat > 1.15 && x.lat < 1.48 && x.lng > 103.6 && x.lng < 104.1, x.name);
  }
  assert.equal(new Set(PRAYER.map((x) => x.name)).size, PRAYER.length);
});

test('search finds places to pray by name or by kind', () => {
  assert.deepEqual(prayerSpots('sultan').map((x) => x.name), ['Masjid Sultan']);
  assert.ok(prayerSpots('Tampines Mall musollah').some((x) => x.name === 'Tampines Mall musollah'));
  assert.ok(prayerSpots('mosque').every((x) => x.kind === 'mosque'));
  assert.equal(prayerSpots('mosque', { lat: 1.3022, lng: 103.859 })[0].name, 'Masjid Sultan');
  assert.deepEqual(prayerSpots('ab'), []);
});
