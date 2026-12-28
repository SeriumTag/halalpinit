// Opening hours, and Muslim-friendly places (halal meat, and some sell alcohol).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createLocalSupabase } from '../scripts/local-supabase.mjs';
import { openNow, hoursLines, timeText, pickScore, badgeText, trustLine, shareHalal } from '../public/shared.js';

let sb, admin, n = 0;
const U = [];
before(async () => {
  sb = await createLocalSupabase({ log: () => {} });
  for (let i = 0; i < 8; i++) U.push(await sb.createUser(`h${i}@example.test`, 'test-password', `Person ${i}`));
  admin = await sb.createUser('admin@example.test', 'test-password', 'Admin');
  await sb.db.query("update profiles set role = 'admin' where id = $1", [admin]);
  await sb.db.query('update settings set pins_per_day = 1000, flags_per_day = 1000');
});
const ok = async (fn, args, uid) => {
  const r = await sb.rpc(fn, args, uid);
  assert.equal(r.error, undefined, `${fn}: ${r.error?.message}`);
  return r.data;
};
const bad = async (fn, args, uid) => { const r = await sb.rpc(fn, args, uid); assert.ok(r.error, `${fn} should have failed`); return r.error; };
const pin = (o = {}, by = U[0]) => ok('create_place', { place: { name: `Zone${++n} Diner`, type: 'restaurant', lat: 1.3 + n * 0.01, lng: 103.85, address: `${n} Test Road`, level: 1, unit: '',
  certified: true, certBody: 'MUIS', muslimOwned: false, note: '', dineIn: true, confident: true, ...o } }, by);
const friendly = (o, by) => pin({ certified: false, certBody: '', muslimFriendly: true, ...o }, by);
const detail = (p, uid) => ok('place_detail', { place_id: p.id }, uid);
const vote = async (p, claim, users) => { let r; for (const u of users) r = await ok('cast_vote', { place_id: p.id, claim }, u); return r; };
const near = async (p, kind) => (await ok('places_near', { lat: p.lat, lng: p.lng, radius: 100, ...(kind ? { kind } : {}) })).some((x) => x.id === p.id);

const every = (...slots) => Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, slots]));
const DAY = every(['10:00', '22:00']);

test('hours: the first person adds them, and only they, the owner or an admin change them', async () => {
  const p = await pin({ hours: undefined });
  assert.deepEqual([(await detail(p)).hours, (await detail(p, U[1])).canSetHours], [null, true]);
  assert.equal((await bad('set_hours', { place_id: p.id, hours: DAY })).code, '42501');
  const d = await ok('set_hours', { place_id: p.id, hours: DAY }, U[1]);
  assert.deepEqual([d.hours, d.hoursBy, d.canSetHours], [DAY, 'Person 1', true]);
  assert.equal((await bad('set_hours', { place_id: p.id, hours: every(['09:00', '21:00']) }, U[2])).hint, 'taken');
  assert.equal((await detail(p, U[2])).canSetHours, false);
  await ok('set_hours', { place_id: p.id, hours: every(['09:00', '21:00']) }, U[1]);
  await ok('set_hours', { place_id: p.id, hours: DAY }, admin);
  await sb.db.query('update places set owner_id = $1 where id = $2', [U[3], p.id]);
  assert.equal((await ok('set_hours', { place_id: p.id, hours: { mon: [] } }, U[3])).hoursBy, 'the owner');
  assert.equal((await ok('set_hours', { place_id: p.id, hours: null }, U[3])).hours, null);
  assert.equal((await ok('place_page', { slug: p.slug })).place.hours, null);
});

test('hours: given while pinning, and what is refused', async () => {
  const p = await pin({ hours: DAY });
  assert.deepEqual([(await detail(p)).hours, (await detail(p)).hoursBy], [DAY, 'Person 0']);
  assert.deepEqual((await ok('place_page', { slug: p.slug })).place.hours, DAY);
  const q = await pin();
  for (const h of [[], { mon: 'x' }, { mon: [['10:00', '']] }, { mon: [['10:00', null]] }, { mon: [['25:00', '26:00']] }, { mon: [['10:00', '10:00']] }, { mon: [['10:00']] },
    { mon: [['10:00', '14:00'], ['13:00', '20:00']] }, { mon: [['18:00', '02:00'], ['20:00', '23:00']] }, { mon: [['01:00', '02:00'], ['03:00', '04:00'], ['05:00', '06:00']] }, {}]) {
    assert.equal((await bad('set_hours', { place_id: q.id, hours: h }, U[1])).hint, 'hours', JSON.stringify(h));
  }
  const fine = { mon: [['11:00', '15:00'], ['18:00', '02:00']], fri: [['00:00', '24:00']], sun: [] };
  assert.deepEqual((await ok('set_hours', { place_id: q.id, hours: { ...fine, junk: 1 } }, U[1])).hours, fine);
});

test('hours: 5 people agreeing on a flag correct them; the same correction joins the first flag', async () => {
  const p = await pin();
  const flag = { place_id: p.id, kind: 'hours', after: { hours: every(['08:00', '20:00']) } };
  assert.equal((await bad('create_flag', flag, U[1])).hint, 'hours'); // none yet: add them instead
  await ok('set_hours', { place_id: p.id, hours: DAY }, U[0]);
  assert.equal((await bad('create_flag', { ...flag, after: { hours: DAY } }, U[1])).hint, 'hours');
  assert.equal((await bad('create_flag', { ...flag, after: {} }, U[1])).hint, 'hours');
  const [f] = await ok('create_flag', flag, U[1]);
  assert.deepEqual([f.before.hours, f.after.hours], [DAY, flag.after.hours]);
  assert.equal((await detail(p)).flagged, false); // says nothing about halal
  for (const u of U.slice(2, 5)) assert.equal((await ok('create_flag', flag, u)).length, 1);
  assert.deepEqual((await detail(p)).hours, DAY);
  assert.equal((await ok('vote_flag', { flag_id: f.id, agree: true }, U[5])).length, 0);
  assert.deepEqual([(await detail(p)).hours, (await detail(p)).hoursBy], [flag.after.hours, 'Person 1']);
});

test('hours: they stay, without a name, when that person deletes their account, and move to the kept duplicate', async () => {
  const u = await sb.createUser('leaver@example.test', 'test-password', 'Leaver');
  const a = await pin(), b = await pin();
  await ok('set_hours', { place_id: a.id, hours: DAY }, u);
  await sb.db.query('delete from auth.users where id = $1', [u]);
  assert.deepEqual([(await detail(a)).hours, (await detail(a)).hoursBy], [DAY, null]);
  await ok('admin_merge_place', { keep_id: b.id, drop_id: a.id }, admin);
  assert.deepEqual((await detail(b)).hours, DAY);
});

test('open now: breaks, after midnight, 24 hours, closed days and unknown days (Singapore time)', () => {
  const at = (iso) => Date.parse(`${iso}+08:00`); // 2026-12-28 is a Monday
  const w = { mon: [['11:00', '15:00'], ['18:00', '02:00']], tue: [], wed: [['00:00', '24:00']], thu: [['00:00', '24:00']], fri: [['10:00', '22:30']] };
  const say = (iso, h = w) => openNow(h, at(iso))?.text ?? null;
  assert.equal(say('2026-12-28T10:00'), 'Closed · opens 11 am');
  assert.equal(say('2026-12-28T11:00'), 'Open now · closes 3 pm');
  assert.equal(say('2026-12-28T15:00'), 'Closed · opens 6 pm');
  assert.equal(say('2026-12-29T01:59'), 'Open now · closes 2 am');
  assert.equal(say('2026-12-29T02:00'), 'Closed · opens midnight tomorrow');
  assert.equal(say('2026-12-30T00:30'), 'Open now');
  assert.equal(say('2026-12-31T12:00'), 'Open now · closes midnight');
  assert.equal(say('2027-01-01T23:00'), 'Closed · opens 11 am on Monday');
  assert.equal(say('2027-01-02T12:00'), null); // Saturday is not known
  assert.equal(say('2026-12-28T12:00', every(['00:00', '24:00'])), 'Open now');
  assert.equal(say('2026-12-28T12:00', every()), 'Closed');
  assert.equal(openNow(null), null);
  assert.deepEqual(hoursLines(DAY), [['Every day', '10 am to 10 pm']]);
  assert.deepEqual(hoursLines({ mon: [['09:30', '12:00']], sun: [] }), [['Monday', '9:30 am to 12 noon'], ['Tuesday to Saturday', 'Not known'], ['Sunday', 'Closed']]);
  assert.equal(timeText('00:00'), 'midnight');
});

test('Muslim-friendly: pinned on its own, unconfirmed until 5 people agree', async () => {
  assert.equal((await bad('create_place', { place: { name: 'Mixed Up', type: 'cafe', lat: 1.2, lng: 103.8, address: 'x road', level: 1, certified: true, certBody: 'MUIS', muslimFriendly: true, dineIn: true, confident: true } }, U[0])).hint, 'halal');
  const p = await friendly();
  let d = await detail(p);
  assert.deepEqual([d.muslimFriendly, d.friendlyConfirmed, d.certified, d.muslimOwned, d.status, d.flagged], [true, false, false, false, 'unconfirmed', false]);
  await vote(p, 'muslim_friendly', U.slice(1, 5));
  d = await detail(p);
  assert.deepEqual([d.friendlyConfirmed, d.status, d.votes.muslim_friendly], [true, 'confirmed', 5]);
  assert.equal((await ok('pick_info', { ids: [p.id] }))[p.id].confirmers, 5);
  assert.equal(pickScore(d, {}, 10), null);
  assert.deepEqual(badgeText(d).map((b) => [b.kind, b.sure]), [['friendly', true]]);
  assert.match(trustLine(d), /^🍷 Muslim-friendly: halal meat, alcohol sold/);
  assert.match(shareHalal(d), /do not eat here/);
});

test('Muslim-friendly: only shown to copies of the app that ask for it', async () => {
  const f = await friendly(), c = await pin();
  assert.deepEqual([await near(f), await near(f, 'all'), await near(f, 'certified'), await near(f, 'muslim'), await near(f, 'friendly'), await near(f, 'certified,muslim,friendly')], [false, false, false, false, true, true]);
  assert.deepEqual([await near(c), await near(c, 'certified,friendly'), await near(c, 'muslim,friendly')], [true, true, false]);
});

test('a certified place that sells alcohol: flagged while checked, switched by 5, and back again', async () => {
  const p = await pin();
  await vote(p, 'certified', U.slice(1, 5));
  await vote(p, 'muslim_friendly', U.slice(1, 5));
  let d = await detail(p);
  assert.deepEqual([d.certified, d.muslimFriendly, d.flagged], [true, false, true]);
  await vote(p, 'muslim_friendly', [U[5]]);
  d = await detail(p);
  assert.deepEqual([d.certified, d.certBody, d.muslimFriendly, d.friendlyConfirmed, d.status, d.flagged, d.sellsAlcohol], [false, '', true, true, 'confirmed', false, true]);
  // No more alcohol, and certified: with 5 for each, it is a certified place again.
  await vote(p, 'certified', U.slice(1, 6));
  d = await detail(p);
  assert.deepEqual([d.certified, d.certifiedConfirmed, d.muslimFriendly, d.friendlyConfirmed, d.status], [true, true, false, false, 'confirmed']);
});

test('alcohol is its own tick: 5 people change it either way, and the place stays on the map', async () => {
  assert.ok((await bad('cast_vote', { place_id: (await pin()).id, claim: 'no_alcohol' }, U[1])).message, 'only for Muslim-friendly places');
  const p = await friendly({ friendlyFood: true, sellsAlcohol: false });
  let d = await detail(p);
  assert.deepEqual([d.muslimFriendly, d.sellsAlcohol, d.flagged], [true, false, false]);
  assert.deepEqual(badgeText(d).map((b) => b.text), ['Muslim-friendly']);
  assert.ok((await bad('cast_vote', { place_id: p.id, claim: 'no_alcohol' }, U[1])).message);

  await vote(p, 'alcohol', U.slice(1, 5));
  await vote(p, 'muslim_friendly', U.slice(1, 5));
  d = await detail(p);
  assert.deepEqual([d.friendlyConfirmed, d.sellsAlcohol, d.flagged, d.votes.alcohol], [true, false, true, 4], 'confirming the food keeps the alcohol votes');
  await vote(p, 'alcohol', [U[5]]);
  d = await detail(p);
  assert.deepEqual([d.sellsAlcohol, d.muslimFriendly, d.status, d.flagged], [true, true, 'confirmed', false]);
  assert.match(shareHalal(d), /do not eat here/);

  // The older app's name for it does the same, and the place is not taken off.
  await vote(p, 'no_alcohol', U.slice(1, 4));
  await vote(p, 'lost_muslim_friendly', U.slice(4, 6));
  d = await detail(p);
  assert.deepEqual([d.sellsAlcohol, d.muslimFriendly, d.status, d.flagged], [false, true, 'confirmed', false]);
  assert.match(trustLine(d), /^✅ Muslim-friendly food, not certified/);
  assert.equal(shareHalal(d), 'Muslim-friendly food. Not halal certified and not Muslim-owned, so ask the shop if unsure.');
  assert.equal(pickScore(d, {}, 10), null, 'still not a top pick');
});

test('pinning: the food tick is needed, and an older app that does not ask means alcohol is sold', async () => {
  const body = { name: 'Only Alcohol Bar', type: 'cafe', lat: 1.21, lng: 103.81, address: 'x road', level: 1, muslimFriendly: true, dineIn: true, confident: true };
  assert.equal((await bad('create_place', { place: { ...body, friendlyFood: false, sellsAlcohol: true } }, U[0])).hint, 'friendlyFood');
  assert.equal((await detail(await friendly())).sellsAlcohol, true);
  assert.equal((await detail(await friendly({ friendlyFood: true, sellsAlcohol: true }))).sellsAlcohol, true);
  assert.equal((await detail(await pin({ sellsAlcohol: true }))).sellsAlcohol, false, 'only said about Muslim-friendly places');
});

test('a Muslim-friendly place taken off by mistake comes back as it was', async () => {
  for (const sells of [true, false]) {
    const p = await friendly({ friendlyFood: true, sellsAlcohol: sells });
    await vote(p, 'muslim_friendly', U.slice(1, 5));
    await vote(p, 'not_halal', U.slice(1, 6));
    assert.equal((await bad('place_detail', { place_id: p.id })).hint, 'gone');
    if (sells) await sb.db.query("update places set removed_was = removed_was - 'sellsAlcohol', muslim_friendly = false, friendly_confirmed = false where id = $1", [p.id]); // taken off before this was asked
    assert.equal((await ok('admin_flagged_out', {}, admin)).find((x) => x.id === p.id).canRestore, true);
    await ok('admin_restore_place', { place_id: p.id }, admin);
    const d = await detail(p);
    assert.deepEqual([d.muslimFriendly, d.sellsAlcohol, d.flagged], [true, sells, false]);
  }
});

test('owners can set Muslim-friendly; the old way of saving still works; the MUIS list turns it off', async () => {
  const p = await pin({ muslimOwned: true });
  await sb.db.query('update places set owner_id = $1 where id = $2', [U[6], p.id]);
  assert.equal((await bad('owner_set_status', { place_id: p.id, certified: true, cert_body: 'MUIS', muslim_owned: false, muslim_friendly: true }, U[6])).hint, 'halal');
  let d = await ok('owner_set_status', { place_id: p.id, certified: false, cert_body: '', muslim_owned: false, muslim_friendly: true }, U[6]);
  assert.deepEqual([d.muslimFriendly, d.friendlyConfirmed, d.muslimOwned, d.status], [true, true, false, 'confirmed']);
  assert.equal(d.sellsAlcohol, true, 'the older form means alcohol is sold');
  d = await ok('owner_set_status', { place_id: p.id, certified: false, cert_body: '', muslim_owned: false, muslim_friendly: true, sells_alcohol: false }, U[6]);
  assert.deepEqual([d.muslimFriendly, d.sellsAlcohol], [true, false]);
  d = await ok('owner_set_status', { place_id: p.id, certified: false, cert_body: '', muslim_owned: true }, U[6]);
  assert.deepEqual([d.muslimFriendly, d.muslimOwned], [false, true]);
  const f = await friendly({ name: 'Muis Friendly Grill', address: '5 Muis Road 600005' });
  await ok('admin_muis_begin', {}, admin);
  const r = await ok('admin_muis_import', { items: [{ cert: 'EEBN77', name: 'Muis Friendly Grill', address: '5 Muis Road 600005', unit: '', level: 1, type: 'restaurant', lat: f.lat, lng: f.lng }] }, admin);
  assert.equal(r.linked, 1);
  d = await detail(f);
  assert.deepEqual([d.certified, d.certifiedConfirmed, d.muslimFriendly, d.friendlyConfirmed, d.sellsAlcohol], [true, true, false, false, false]);
});
