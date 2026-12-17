// Singapore prayer times (public/prayer-time.js): MUIS's table first, otherwise worked out from the sun.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PRAYERS, timesFor, nextPrayer, sgNow } from '../public/prayer-time.js';
import { PRAYER_TIMES_SG } from '../public/prayer-times-sg.js';

const toMin = (hm) => +hm.slice(0, 2) * 60 + +hm.slice(3);

test('a day in the MUIS table gives MUIS times', () => {
  const t = timesFor('2026-12-18', PRAYER_TIMES_SG);
  assert.equal(t.estimated, false);
  assert.deepEqual(t.times, { Subuh: '05:37', Syuruk: '07:01', Zohor: '13:03', Asar: '16:27', Maghrib: '19:04', Isyak: '20:19' });
});

test('worked-out times are within 2 minutes of MUIS for every day in the table', () => {
  let worst = 0;
  for (const row of PRAYER_TIMES_SG) {
    const est = timesFor(row[0]);
    assert.equal(est.estimated, true);
    PRAYERS.forEach((p, i) => { worst = Math.max(worst, Math.abs(toMin(est.times[p]) - toMin(row[i + 1]))); });
  }
  assert.ok(worst <= 2, `worst ${worst} min`);
});

test('a day MUIS has not published yet is worked out and marked estimated', () => {
  const t = timesFor('2027-01-01', PRAYER_TIMES_SG);
  assert.equal(t.estimated, true);
  assert.match(t.times.Subuh, /^05:4\d$/);
});

test('next prayer skips Syuruk and rolls to tomorrow after Isyak', () => {
  // 18 Dec 2026, 6:00 in Singapore = 17 Dec 22:00 UTC: Syuruk (7:01) is not a prayer, so next is Zohor.
  assert.equal(nextPrayer(new Date('2026-12-17T22:00:00Z'), PRAYER_TIMES_SG).name, 'Zohor');
  // 18 Dec 2026, 21:00 in Singapore: after Isyak, so tomorrow's Subuh.
  const n = nextPrayer(new Date('2026-12-18T13:00:00Z'), PRAYER_TIMES_SG);
  assert.equal(n.name, 'Subuh');
  assert.equal(n.tomorrow, true);
  assert.equal(n.time, PRAYER_TIMES_SG.find((r) => r[0] === '2026-12-19')[1]);
  assert.equal(n.inMinutes, 3 * 60 + toMin(n.time));
});

test('Singapore time is used whatever the phone time zone', () => {
  // 23:30 in London on 18 Dec is 07:30 on 19 Dec in Singapore.
  assert.deepEqual(sgNow(new Date('2026-12-18T23:30:00Z')), { date: '2026-12-19', minutes: 7 * 60 + 30 });
});
