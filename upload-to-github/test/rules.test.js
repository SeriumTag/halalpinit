// Runs the real Supabase migrations in PGlite and checks every rule through the same RPC calls the app makes.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createLocalSupabase } from '../scripts/local-supabase.mjs';

let sb;
const U = []; // confirmed users
let unconfirmed;
let admin;
let n = 0;

before(async () => {
  sb = await createLocalSupabase({ log: () => {} });
  for (let i = 0; i < 8; i++) U.push(await sb.createUser(`u${i}@example.test`, 'test-password', `User ${i}`));
  unconfirmed = await sb.createUser('new@example.test', 'test-password', 'Newbie', false);
  admin = await sb.createUser('admin@example.test', 'test-password', 'Admin');
  await sb.db.query("update profiles set role = 'admin' where id = $1", [admin]);
});

const ok = async (fn, args, uid) => {
  const r = await sb.rpc(fn, args, uid);
  assert.equal(r.error, undefined, `${fn}: ${r.error?.message}`);
  return r.data;
};
const bad = async (fn, args, uid) => {
  const r = await sb.rpc(fn, args, uid);
  assert.ok(r.error, `${fn} should have failed`);
  return r.error;
};
const place = (o = {}) => ({
  name: `Spot ${++n}`, type: 'restaurant', lat: 1.3 + n * 0.01, lng: 103.85, address: '1 Test Road', level: 1, unit: '',
  certified: true, certBody: 'MUIS', muslimOwned: false, note: '', dineIn: true, confident: true, ...o
});
const pin = (o, by = U[0]) => ok('create_place', { place: place(o) }, by);
/** Each user confirms in turn. Returns the place as the last call left it (it may have been removed). */
async function vote(p, claim, users, active = true) {
  let r;
  for (const u of users) r = await ok('cast_vote', { place_id: p.id, claim, active }, u);
  return r;
}

test('guests can look and search but not act, and unconfirmed emails cannot act', async () => {
  const p = await pin();
  assert.equal((await ok('place_detail', { place_id: p.id })).name, p.name);
  assert.ok((await ok('search_places', { q: p.name })).some((x) => x.id === p.id));
  assert.equal((await bad('create_place', { place: place() })).code, '42501');
  assert.equal((await bad('cast_vote', { place_id: p.id, claim: 'certified' })).code, '42501');
  assert.equal((await bad('set_worth', { place_id: p.id, level: 1 })).code, '42501');
  assert.equal((await bad('create_place', { place: place() }, unconfirmed)).hint, 'confirm');
  assert.equal((await bad('cast_vote', { place_id: p.id, claim: 'certified' }, unconfirmed)).hint, 'confirm');
});

test('tables cannot be read or written directly, even when signed in', async () => {
  for (const role of ['anon', 'authenticated']) {
    await assert.rejects(sb.db.transaction(async (tx) => {
      await tx.exec(`set local role ${role}`);
      await tx.query('select * from places');
    }), /permission denied/);
    await assert.rejects(sb.db.transaction(async (tx) => {
      await tx.exec(`set local role ${role}`);
      await tx.query("update profiles set role = 'admin'");
    }), /permission denied/);
  }
});

test('pins must be dine-in and certified or Muslim-owned', async () => {
  for (const [o, field] of [
    [{ dineIn: false }, 'dineIn'], [{ confident: false }, 'confident'], [{ certified: false }, 'halal'],
    [{ certBody: 'Someone' }, 'certBody'], [{ name: 'Ali Catering Services' }, 'name'], [{ name: 'Sambal Factory' }, 'name'],
    [{ level: 1.5 }, 'level'], [{ lat: '1.3' }, 'location'], [{ lat: 91 }, 'location'], [{ address: '' }, 'address'],
    [{ type: 'factory' }, 'type'], [{ name: '!!' }, 'name']
  ]) {
    assert.equal((await bad('create_place', { place: place(o) }, U[0])).hint, field, JSON.stringify(o));
  }
});

test('a new pin is unconfirmed; 5 people (pinner included) confirm a badge', async () => {
  const p = await pin({ muslimOwned: true });
  assert.equal(p.status, 'unconfirmed');
  assert.deepEqual(p.votes, { certified: 1, muslim_owned: 1 });
  assert.match(p.slug, /^spot-\d+-\d+$/);
  let r = await vote(p, 'certified', [U[1], U[2], U[3]]);
  assert.equal(r.certifiedConfirmed, false);
  r = await vote(p, 'certified', [U[1]]); // the same person again does not count twice
  assert.deepEqual(r.myVotes, ['certified']);
  assert.equal(r.votes.certified, 4);
  r = await vote(p, 'certified', [U[4]]);
  assert.deepEqual([r.status, r.certifiedConfirmed, r.muslimConfirmed], ['confirmed', true, false]);
});

test('people can propose a badge a place was not pinned with', async () => {
  const p = await pin({ certified: false, muslimOwned: true });
  const r = await vote(p, 'certified', U.slice(1, 6));
  assert.deepEqual([r.certified, r.certifiedConfirmed, r.muslimOwned], [true, true, true]);
});

test('"not halal anymore": a lost badge is dropped, and with none left the place goes', async () => {
  const p = await pin({ muslimOwned: true });
  await vote(p, 'certified', U.slice(1, 5));
  await vote(p, 'muslim_owned', U.slice(1, 5));
  let r = await vote(p, 'lost_certified', U.slice(1, 6));
  assert.deepEqual([r.status, r.certified, r.certBody, r.muslimOwned, r.votes.certified ?? 0], ['confirmed', false, '', true, 0]);
  assert.equal((await bad('cast_vote', { place_id: p.id, claim: 'lost_certified' }, U[6])).message, 'This place is not shown as halal certified.');
  r = await vote(p, 'lost_muslim_owned', U.slice(1, 6));
  assert.deepEqual([r.status, r.removedReason], ['removed', 'lapsed']);
  assert.equal((await bad('place_detail', { place_id: p.id })).hint, 'gone');
  assert.equal((await bad('cast_vote', { place_id: p.id, claim: 'certified' }, U[6])).hint, 'gone');
  const again = await bad('create_place', { place: place({ name: p.name, lat: p.lat, level: 7 }) }, U[7]);
  assert.match(again.message, /pinned again after 30 days/);
});

test('"neither applies" takes a place off once 5 say so, and backing one side drops the other', async () => {
  const p = await pin({ muslimOwned: true });
  await vote(p, 'certified', [U[1]]);
  let r = await vote(p, 'not_halal', [U[1]]);
  assert.deepEqual([r.votes.certified, r.votes.not_halal, r.myVotes], [1, 1, ['not_halal']]); // U[1] moved sides; the 1 left is the pinner
  r = await vote(p, 'not_halal', [U[1]], false);
  assert.equal(r.votes.not_halal ?? 0, 0);
  r = await vote(p, 'not_halal', U.slice(1, 5));
  assert.equal(r.status, 'unconfirmed');
  r = await vote(p, 'not_halal', [U[5]]);
  assert.deepEqual([r.status, r.removedReason], ['removed', 'lapsed']);
});

test('worth marks: one per person, changeable, counted separately from halal status', async () => {
  const p = await pin();
  await ok('set_worth', { place_id: p.id, level: 1 }, U[1]);
  await ok('set_worth', { place_id: p.id, level: 2 }, U[2]);
  let r = await ok('set_worth', { place_id: p.id, level: 2 }, U[1]);
  assert.deepEqual([r.worth, r.myWorth], [{ one: 0, two: 2 }, 2]);
  r = await ok('set_worth', { place_id: p.id, level: 0 }, U[1]);
  assert.deepEqual([r.worth, r.myWorth, r.status], [{ one: 0, two: 1 }, 0, 'unconfirmed']);
  assert.ok(await bad('set_worth', { place_id: p.id, level: 3 }, U[1]));
});

test('closed reports: 5 more "closed" than "still open" removes even a confirmed place', async () => {
  const p = await pin();
  await vote(p, 'certified', U.slice(1, 5));
  await ok('report_closed', { place_id: p.id, value: -1 }, U[6]);
  for (const u of U.slice(1, 6)) await ok('report_closed', { place_id: p.id, value: 1 }, u);
  assert.equal((await ok('place_detail', { place_id: p.id })).closedNet, 4);
  await ok('report_closed', { place_id: p.id, value: 1 }, U[7]);
  assert.equal((await bad('place_detail', { place_id: p.id })).hint, 'gone');
  assert.ok(await pin({ name: p.name, lat: p.lat })); // reopened shops can be pinned again
});

test('owners: claim, approval by admin, then their word sets the badges', async () => {
  const p = await pin({ certified: false, muslimOwned: true });
  assert.equal((await bad('submit_owner_claim', { place_id: p.id, note: 'short', phone: '+65 9123 4567' }, U[5])).hint, 'note');
  await ok('submit_owner_claim', { place_id: p.id, note: 'I run this shop with my brother.', phone: '+65 9123 4567' }, U[5]);
  assert.ok(await bad('owner_set_status', { place_id: p.id, certified: true, cert_body: 'MUIS', muslim_owned: true }, U[5]));
  assert.ok(await bad('admin_queue', {}, U[5]));
  const q = await ok('admin_queue', {}, admin);
  const claim = q.claims.find((c) => c.placeId === p.id);
  assert.equal(claim.email, 'u5@example.test');
  await ok('admin_decide_claim', { claim_id: claim.id, approve: true }, admin);
  let r = await ok('owner_set_status', { place_id: p.id, certified: true, cert_body: 'MUIS', muslim_owned: true }, U[5]);
  assert.deepEqual([r.status, r.certifiedConfirmed, r.muslimConfirmed, r.ownerConfirmed, r.isOwner], ['confirmed', true, true, true, true]);
  // The community can still overturn it, which ends the owner's override.
  r = await vote(p, 'lost_certified', U.slice(0, 5));
  assert.deepEqual([r.certified, r.ownerConfirmed], [false, false]);
  await ok('owner_set_status', { place_id: p.id, certified: false, cert_body: '', muslim_owned: false }, U[5]);
  assert.equal((await bad('place_detail', { place_id: p.id })).hint, 'gone');
});

test('bloggers: apply, approval, posts live at once, admin can hide, revoking hides all', async () => {
  const p = await pin();
  const long = 'Lovely food and a calm place to sit. '.repeat(12);
  assert.equal((await bad('apply_blogger', { pen_name: '!', bio: '', site_url: '' }, U[3])).hint, 'penName');
  assert.equal((await bad('apply_blogger', { pen_name: 'Pen One', bio: '', site_url: 'javascript:alert(1)' }, U[3])).hint, 'site');
  await ok('apply_blogger', { pen_name: 'Pen One', bio: 'I eat.', site_url: 'https://example.com/blog' }, U[3]);
  assert.equal((await bad('apply_blogger', { pen_name: 'pen one', bio: '', site_url: '' }, U[4])).hint, 'penName');
  assert.match((await bad('create_post', { place_id: p.id, title: 'Too soon', body: long }, U[3])).message, /approved bloggers/);
  await ok('admin_decide_blogger', { user_id: U[3], approve: true }, admin);
  assert.equal((await bad('create_post', { place_id: p.id, title: 'Short', body: 'too short' }, U[3])).hint, 'body');
  const post = await ok('create_post', { place_id: p.id, title: 'Best <b>soup</b> in town', body: long }, U[3]);
  assert.match(post.slug, /^best-b-soup-b-in-town-\d+$/);
  const page = await ok('post_page', { slug: post.slug });
  assert.deepEqual([page.blogger.penName, page.blogger.site, page.place.id], ['Pen One', 'https://example.com/blog', p.id]);
  assert.equal((await ok('blogger_page', { pen: 'PEN ONE' })).posts.length, 1);
  assert.equal((await ok('place_detail', { place_id: p.id })).posts, 1);
  await ok('admin_set_post_hidden', { post_id: post.id, hidden: true }, admin);
  assert.equal(await ok('post_page', { slug: post.slug }), null);
  await ok('admin_set_post_hidden', { post_id: post.id, hidden: false }, admin);
  await ok('admin_decide_blogger', { user_id: U[3], approve: false }, admin);
  assert.equal(await ok('post_page', { slug: post.slug }), null);
  assert.equal((await ok('posts_recent', {})).some((x) => x.id === post.id), false);
  assert.ok(await bad('delete_post', { post_id: post.id }, U[4]));
  await ok('delete_post', { post_id: post.id }, U[3]);
});

test('halal near me: 2 km around the user, nearest first, with filters', async () => {
  const c = { lat: 10.5, lng: 20.5 };
  const near = await pin({ name: 'Near One', ...c, lat: c.lat + 0.005 }); // ~550 m
  const owned = await pin({ name: 'Near Owned', ...c, lat: c.lat - 0.012, certified: false, muslimOwned: true }); // ~1.3 km
  await pin({ name: 'Too Far', ...c, lat: c.lat + 0.02 }); // ~2.2 km
  let r = await ok('places_near', { lat: c.lat, lng: c.lng });
  assert.deepEqual(r.map((p) => p.id), [near.id, owned.id]);
  assert.ok(r[0].distance > 500 && r[0].distance < 600);
  r = await ok('places_near', { lat: c.lat, lng: c.lng, kind: 'muslim' });
  assert.deepEqual(r.map((p) => p.id), [owned.id]);
  r = await ok('places_in_box', { s: 10.4, w: 20.4, n: 10.6, e: 20.6, kind: 'certified' });
  assert.deepEqual(r.map((p) => p.name).sort(), ['Near One', 'Too Far']);
});

test('unconfirmed pins fade out after 90 quiet days; confirmed ones stay', async () => {
  const c = { lat: -20.5, lng: 50.5 };
  const quiet = await pin({ name: 'Quiet', ...c });
  const sure = await pin({ name: 'Sure', ...c, lat: c.lat + 0.001 });
  await vote(sure, 'certified', U.slice(1, 5));
  await sb.db.query("update places set active_at = now() - interval '91 days' where id in ($1, $2)", [quiet.id, sure.id]);
  assert.deepEqual((await ok('places_near', c)).map((p) => p.name), ['Sure']);
});

test('duplicates, own-pin delete and the daily limit', async () => {
  const p = await pin({ name: 'Twin Diner' });
  const dup = await bad('create_place', { place: place({ name: 'TWIN diner!', lat: p.lat + 0.0003 }) }, U[1]);
  assert.deepEqual([dup.hint, Number(dup.details)], ['dup', p.id]);
  assert.ok(await pin({ name: 'Twin Diner', lat: p.lat, level: 3 }, U[1]));
  assert.ok(await bad('delete_place', { place_id: p.id }, U[1]));
  await ok('delete_place', { place_id: p.id }, U[0]);
  await sb.db.query('update settings set pins_per_day = 1');
  await pin({}, U[7]);
  assert.match((await bad('create_place', { place: place() }, U[7])).message, /enough pins/);
  await sb.db.query('update settings set pins_per_day = 20');
});

test('my profile shows blogger status, claims and posts', async () => {
  const me = await ok('my_profile', {}, U[3]);
  assert.equal(me.name, 'User 3');
  assert.equal(me.blogger.status, 'rejected');
  assert.ok(Array.isArray(me.claims) && Array.isArray(me.posts));
  assert.ok((await ok('my_places', {}, U[0])).length > 0);
});

test('local auth stand-in: sign up, code, login', async () => {
  const q = new URLSearchParams();
  let r = await sb.auth('POST', 'signup', q, { email: 'Fresh@Example.test', password: 'pw-123456', data: { name: 'Fresh' } }, {});
  assert.equal(r.status, 200);
  r = await sb.auth('POST', 'token', new URLSearchParams('grant_type=password'), { email: 'fresh@example.test', password: 'pw-123456' }, {});
  assert.equal(r.body.error_code, 'email_not_confirmed');
  assert.equal((await sb.auth('POST', 'verify', q, { email: 'fresh@example.test', token: '000000x', type: 'email' }, {})).status, 403);
  const { code } = sb.codes.get('fresh@example.test');
  r = await sb.auth('POST', 'verify', q, { email: 'fresh@example.test', token: code, type: 'email' }, {});
  const uid = sb.uidFrom(`Bearer ${r.body.access_token}`);
  assert.equal((await ok('my_profile', {}, uid)).name, 'Fresh');
});
