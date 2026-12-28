// Runs the real Supabase migrations in PGlite and checks every rule through the same RPC calls the app makes.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PLACE_KINDS, KIND_GROUPS, MOVING_KINDS, foodTerms } from '../public/shared.js';
import { placeHtml } from '../netlify/lib/render.mjs';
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
  assert.equal((await sb.db.query('select pins_per_day from settings')).rows[0].pins_per_day, 10);
  await sb.db.query('update settings set pins_per_day = 1000'); // the tests pin a lot as one user
  await sb.db.query('update settings set blog_open = true'); // the older blog tests still write long posts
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

test('writers: pen name, first posts checked, trusted after 3, reports hide, junk refused, stopped writers', async () => {
  const p = await pin();
  const long = (w) => `Lovely ${w} and a calm place to sit with family after prayers. `.repeat(7);
  assert.equal((await bad('apply_blogger', { pen_name: '!', bio: '', site_url: '' }, U[3])).hint, 'penName');
  assert.equal((await bad('apply_blogger', { pen_name: 'Pen One', bio: '', site_url: 'javascript:alert(1)' }, U[3])).hint, 'site');
  assert.match((await bad('create_post', { place_id: p.id, title: 'Too soon', body: long('rice') }, U[3])).message, /pen name/);
  const prof = await ok('apply_blogger', { pen_name: 'Pen One', bio: 'I eat.', site_url: 'https://example.com/blog' }, U[3]);
  assert.deepEqual([prof.blogger.status, prof.blogger.trusted], ['approved', false]);
  assert.equal((await bad('apply_blogger', { pen_name: 'pen one', bio: '', site_url: '' }, U[4])).hint, 'penName');
  assert.equal((await bad('create_post', { place_id: p.id, title: 'Short', body: 'too short' }, U[3])).hint, 'body');

  // Junk is refused before it is saved.
  const links = `${long('soup')} https://a.example www.b.example http://c.example`;
  assert.match((await bad('create_post', { place_id: p.id, title: 'Links', body: links }, U[3])).message, /web links/);
  await ok('admin_set_banned_words', { words: 'scam, buy now\nrubbish' }, admin);
  assert.match((await bad('create_post', { place_id: p.id, title: 'Great but a SCAM', body: long('tea') }, U[3])).message, /friendly/);
  assert.match((await bad('create_post', { place_id: p.id, title: 'Fine title', body: `${long('tea')} Buy now!` }, U[3])).message, /friendly/);

  // A new writer's posts wait, unseen by readers and search engines.
  const posts = [await ok('create_post', { place_id: p.id, title: 'Best <b>soup</b> in town', body: long('soup') }, U[3])];
  assert.equal(posts[0].review, 'waiting');
  assert.match(posts[0].slug, /^best-b-soup-b-in-town-\d+$/);
  assert.equal(await ok('post_page', { slug: posts[0].slug }), null);
  assert.equal(await ok('blogger_page', { pen: 'PEN ONE' }), null);
  assert.equal((await ok('sitemap_entries', {})).bloggers.some((b) => b.pen === 'Pen One'), false);
  assert.match((await bad('create_post', { place_id: p.id, title: 'Same again', body: long('soup') }, U[3])).message, /already/);
  posts.push(await ok('create_post', { place_id: p.id, title: 'Scampi is lovely', body: long('scampi') }, U[3])); // a word inside a word is fine
  posts.push(await ok('create_post', { place_id: p.id, title: 'Second visit', body: long('noodles') }, U[3]));
  assert.match((await bad('create_post', { place_id: p.id, title: 'Fourth one', body: long('cake') }, U[3])).message, /waiting/);
  assert.ok(await bad('admin_review_post', { post_id: posts[0].id, approve: true }, U[3]));
  const q = await ok('admin_queue', {}, admin);
  assert.ok(q.review.find((x) => x.id === posts[0].id).body.includes('soup'));

  // Approved: up for everyone. Rejected: stays down.
  await ok('admin_review_post', { post_id: posts[0].id, approve: true }, admin);
  const page = await ok('post_page', { slug: posts[0].slug });
  assert.deepEqual([page.blogger.penName, page.blogger.site, page.place.id], ['Pen One', 'https://example.com/blog', p.id]);
  assert.equal((await ok('blogger_page', { pen: 'PEN ONE' })).posts.length, 1);
  await ok('admin_review_post', { post_id: posts[2].id, approve: false }, admin);
  assert.equal(await ok('post_page', { slug: posts[2].slug }), null);

  // Three approved posts make a trusted writer, whose posts go up at once.
  await ok('admin_review_post', { post_id: posts[1].id, approve: true }, admin);
  assert.equal((await ok('my_profile', {}, U[3])).blogger.trusted, false);
  const x = await ok('create_post', { place_id: p.id, title: 'About laksa', body: long('laksa') }, U[3]);
  await ok('admin_review_post', { post_id: x.id, approve: true }, admin);
  assert.equal((await ok('my_profile', {}, U[3])).blogger.trusted, true);
  const quick = await ok('create_post', { place_id: p.id, title: 'Straight up', body: long('roti') }, U[3]);
  assert.equal(quick.review, 'live');
  assert.ok(await ok('post_page', { slug: quick.slug }));

  // Reports: not your own, one each, and 3 people hide it until an admin looks.
  assert.match((await bad('report_post', { post_id: quick.id, reason: 'Spam' }, U[3])).message, /own/);
  assert.equal((await bad('report_post', { post_id: quick.id, reason: ' ' }, U[4])).hint, 'reason');
  for (const u of [U[4], U[4], U[5]]) await ok('report_post', { post_id: quick.id, reason: 'Spam' }, u);
  assert.ok(await ok('post_page', { slug: quick.slug }));
  assert.equal((await ok('report_post', { post_id: quick.id, reason: 'Rude' }, U[6])).hidden, true);
  assert.equal(await ok('post_page', { slug: quick.slug }), null);
  assert.equal((await bad('report_post', { post_id: quick.id, reason: 'Rude' }, U[7])).hint, 'gone');
  assert.deepEqual((await ok('admin_queue', {}, admin)).review.find((r) => r.id === quick.id).reports, ['Spam', 'Spam', 'Rude']);
  await ok('admin_review_post', { post_id: quick.id, approve: true }, admin); // a false alarm: back up, reports cleared
  assert.ok(await ok('post_page', { slug: quick.slug }));
  await ok('admin_set_post_hidden', { post_id: quick.id, hidden: true }, admin);
  assert.equal(await ok('post_page', { slug: quick.slug }), null);
  await ok('admin_set_post_hidden', { post_id: quick.id, hidden: false }, admin);

  // A stopped writer: everything comes down, and they cannot write or come back by renaming.
  await ok('admin_decide_blogger', { user_id: U[3], approve: false }, admin);
  assert.equal(await ok('post_page', { slug: quick.slug }), null);
  assert.equal((await ok('posts_recent', {})).some((r) => r.id === quick.id), false);
  assert.match((await bad('create_post', { place_id: p.id, title: 'Let me back', body: long('kebab') }, U[3])).message, /paused/);
  assert.match((await bad('apply_blogger', { pen_name: 'New Me', bio: '', site_url: '' }, U[3])).message, /paused/);
  await ok('admin_set_trusted', { user_id: U[3], trusted: false }, admin);
  assert.ok(await bad('delete_post', { post_id: quick.id }, U[4]));
  await ok('delete_post', { post_id: quick.id }, U[3]);
  await ok('admin_set_banned_words', { words: '' }, admin);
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
  assert.equal((await bad('create_place', { place: place() }, U[7])).message, 'You can pin up to 1 places a day. Come back tomorrow!');
  // Admins can pin without a limit.
  for (let i = 0; i < 3; i++) await pin({}, admin);
  await sb.db.query('update settings set pins_per_day = 1000');
});

test('look-alike names close by count as already on the map', async () => {
  const p = await pin({ name: 'A-Po Hokkien Mee (MR1) @ The Food Market', level: 3, unit: '#03-19', address: '11 Tampines Central 529509' });
  const near = (o) => place({ lat: p.lat + 0.0002, level: 3, ...o });
  const e = await bad('create_place', { place: near({ name: 'A-Po Hokkien Mee' }) }, U[1]);
  assert.deepEqual([e.hint, Number(e.details)], ['dup', p.id]);
  // Same unit and postal code, even when the pin sits a few hundred metres off.
  assert.equal((await bad('create_place', { place: near({ name: 'A Po Hokkien Mee', lat: p.lat + 0.002, unit: '#03-19', address: 'Tampines 529509' }) }, U[1])).hint, 'dup');
  // Another unit, or another level, is another outlet.
  assert.ok(await pin(near({ name: 'A-Po Hokkien Mee', unit: '#03-20' }), U[1]));
  assert.ok(await pin(near({ name: 'A-Po Hokkien Mee', level: 1 }), U[1]));
});

test('duplicates: the admin sees pairs, keeps one, and the other sends people on', async () => {
  const keep = await pin({ name: 'Minum Kopi Dup', unit: '#01-145', address: '213 Bedok North 460213' });
  // A second copy, as the MUIS list sometimes gives (pins would refuse it).
  const { rows: [{ id: dropId }] } = await sb.db.query(
    "insert into places (name, name_key, type, lat, lng, address, level, unit, certified, cert_body, status, slug) select 'Minum Kopi Dup (Part Of)', 'minumkopiduppartof', type, lat + 0.0001, lng, address, level, '#01-145', true, 'MUIS', 'confirmed', 'minum-kopi-dup-copy' from places where id = $1 returning id", [keep.id]);
  const other = await pin({ name: 'Totally Different Place' });
  assert.ok(await bad('admin_duplicates', {}, U[0]));
  const pairs = await ok('admin_duplicates', {}, admin);
  const pair = pairs.find((d) => [d.a.id, d.b.id].includes(keep.id));
  assert.ok(pair && [pair.a.id, pair.b.id].includes(dropId) && pair.sameUnit);
  assert.ok(!pairs.some((d) => [d.a.id, d.b.id].includes(other.id)));

  // Favourites and "worth it" move to the kept place; one person who had both keeps one of each.
  await ok('set_favourite', { place_id: dropId, favourite: true }, U[2]);
  await ok('set_favourite', { place_id: dropId, favourite: true }, U[3]);
  await ok('set_favourite', { place_id: keep.id, favourite: true }, U[3]);
  await ok('set_worth', { place_id: dropId, level: 2 }, U[2]);
  assert.ok(await bad('admin_merge_place', { keep_id: keep.id, drop_id: dropId }, U[0]));
  await ok('admin_merge_place', { keep_id: keep.id, drop_id: dropId }, admin);
  const kept = await ok('place_detail', { place_id: keep.id }, U[2]);
  assert.equal(kept.myFavourite, true);
  assert.equal(kept.myWorth, 2);
  assert.equal((await sb.db.query('select count(*)::int as n from favourites where place_id = $1', [keep.id])).rows[0].n, 2);
  const moved = await bad('place_detail', { place_id: dropId });
  assert.deepEqual([moved.hint, Number(moved.details)], ['moved', keep.id]);
  assert.deepEqual(await ok('place_page', { slug: 'minum-kopi-dup-copy' }), { moved: keep.slug });
  assert.ok(!(await ok('admin_duplicates', {}, admin)).some((d) => [d.a.id, d.b.id].includes(dropId)));

  // "Not a duplicate" hides a pair for good.
  const { rows: [{ id: twin }] } = await sb.db.query(
    "insert into places (name, name_key, type, lat, lng, address, level, unit, status, slug, muslim_owned) select name, name_key, type, lat, lng + 0.0001, address, level, '', 'unconfirmed', 'twin-copy', true from places where id = $1 returning id", [other.id]);
  assert.ok((await ok('admin_duplicates', {}, admin)).some((d) => [d.a.id, d.b.id].includes(twin)));
  await ok('admin_not_duplicate', { a: twin, b: other.id }, admin);
  assert.ok(!(await ok('admin_duplicates', {}, admin)).some((d) => [d.a.id, d.b.id].includes(twin)));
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

test('MUIS sync: admins only; adds, links, keeps, and drops certificates', async () => {
  const at = (i) => ({ lat: 1.40 + i * 0.001, lng: 103.70 });
  const item = (i, o = {}) => ({ cert: `EEBN${i}`, name: `Muis Place ${i}`, address: `${i} Muis Road 600000`, unit: '#01-01', level: 1, type: 'restaurant', ...at(i), ...o });
  assert.match((await bad('admin_muis_begin', {}, U[0])).message, /Admins only/);
  assert.match((await bad('admin_muis_import', { items: [item(1)] }, U[0])).message, /Admins only/);
  assert.equal((await bad('admin_muis_begin', {})).code, '42501');

  // A community pin of the same place gets the badge instead of a second pin; one the community removed stays off.
  const mine = await pin({ name: 'Muis Place 2 Restaurant', certified: false, muslimOwned: true, ...at(2) });
  const gone = await pin({ name: 'Muis Place 3', ...at(3) });
  await vote(gone, 'not_halal', U.slice(0, 5));

  let b = await ok('admin_muis_begin', {}, admin);
  const many = Array.from({ length: 10 }, (_, k) => item(10 + k));
  const first = [1, 2, 3, 6, 7, 8, 9].map((i) => item(i)).concat(many);
  let r = await ok('admin_muis_import', { items: [...first, item(4, { lat: 40 }), item(5, { type: 'factory' })] }, admin);
  assert.deepEqual(r, { added: 15, linked: 1, kept: 0, skipped: 3 });
  assert.equal((await ok('admin_muis_finish', { started: b.started }, admin)).dropped, 0);
  const added = (await ok('search_places', { q: 'Muis Place 1' })).find((p) => p.name === 'Muis Place 1');
  assert.equal(added.status, 'confirmed');
  assert.ok(added.certified && added.certifiedConfirmed && added.muis && added.by === null);
  assert.equal(added.certBody, 'MUIS');
  const linked = await ok('place_detail', { place_id: mine.id });
  assert.ok(linked.certified && linked.certifiedConfirmed && linked.muslimOwned && linked.muis);
  assert.ok(!(await ok('search_places', { q: 'Muis Place 3' })).some((p) => p.name === 'Muis Place 3'));

  // A short list removes nothing.
  b = await ok('admin_muis_begin', {}, admin);
  assert.equal(b.onMap, 16);
  assert.ok(b.known.includes('EEBN1'));
  assert.equal((await ok('admin_muis_import', { items: [{ cert: 'EEBN1' }] }, admin)).kept, 1, 'a known certificate needs no location');
  assert.match((await bad('admin_muis_finish', { started: b.started }, admin)).message, /Only 1 of the 16/);

  // Place 2's certificate is gone: it loses the badge and stays as Muslim-owned. Place 9's is gone: it leaves the map.
  b = await ok('admin_muis_begin', {}, admin);
  r = await ok('admin_muis_import', { items: [1, 6, 7, 8].map((i) => item(i)).concat(many, item(9, { cert: 'EEBN9-renewed' })) }, admin);
  assert.deepEqual(r, { added: 1, linked: 0, kept: 14, skipped: 0 });
  assert.equal((await ok('admin_muis_finish', { started: b.started }, admin)).dropped, 2);
  const after = await ok('place_detail', { place_id: mine.id });
  assert.ok(!after.certified && after.muslimOwned && !after.muis);
  assert.notEqual(after.status, 'removed');
  const nines = (await ok('search_places', { q: 'Muis Place 9' })).filter((p) => p.name === 'Muis Place 9');
  assert.equal(nines.length, 1, 'the renewed certificate is one place on the map');
  const out = (await ok('admin_flagged_out', {}, admin)).find((p) => p.name === 'Muis Place 9');
  assert.match(out.why, /no longer on the MUIS list/);
});

test('favourites: up to 8 live places each, private, and guests cannot', async () => {
  const fan = U[7];
  const spots = [];
  for (let i = 0; i < 9; i++) spots.push(await pin({}, U[1]));
  assert.equal((await bad('set_favourite', { place_id: spots[0].id, favourite: true })).code, '42501');
  for (const s of spots.slice(0, 8)) assert.equal((await ok('set_favourite', { place_id: s.id, favourite: true }, fan)).myFavourite, true);
  assert.equal((await ok('set_favourite', { place_id: spots[0].id, favourite: true }, fan)).myFavourite, true, 'again is fine');
  assert.equal((await bad('set_favourite', { place_id: spots[8].id, favourite: true }, fan)).hint, 'full');
  assert.equal((await ok('place_detail', { place_id: spots[0].id }, fan)).myFavourite, true);
  assert.equal((await ok('place_detail', { place_id: spots[0].id }, U[2])).myFavourite, false, 'only your own');
  let mine = await ok('my_favourites', {}, fan);
  assert.equal(mine.max, 8);
  assert.deepEqual(mine.places.map((p) => p.id), spots.slice(0, 8).map((s) => s.id));

  // Removing one frees a slot; a place that leaves the map stops counting.
  await ok('set_favourite', { place_id: spots[1].id, favourite: false }, fan);
  await ok('set_favourite', { place_id: spots[8].id, favourite: true }, fan);
  await ok('delete_place', { place_id: spots[2].id }, U[1]);
  const extra = await pin({}, U[1]);
  assert.equal((await ok('set_favourite', { place_id: extra.id, favourite: true }, fan)).myFavourite, true);
  mine = await ok('my_favourites', {}, fan);
  assert.equal(mine.places.length, 9);
  assert.equal(mine.places.at(-1).status, 'removed', 'gone places are listed last');
  assert.equal((await bad('set_favourite', { place_id: spots[2].id, favourite: true }, U[3])).hint, 'gone');
});

test('favourites: one named group each, made of your own favourites, private to you', async () => {
  const who = await sb.createUser('grouper@example.test', 'test-password', 'Grouper');
  const other = await sb.createUser('grouper2@example.test', 'test-password', 'Other');
  const [a, b, c] = [await pin({ name: 'Group A' }), await pin({ name: 'Group B' }), await pin({ name: 'Group C' })];
  for (const p of [a, b]) await ok('set_favourite', { place_id: p.id, favourite: true }, who);
  assert.equal((await ok('my_favourites', {}, who)).group, null);
  const group = async (u = who) => (await ok('my_favourites', {}, u)).group;

  assert.equal((await bad('save_favourite_group', { name: 'Trip', places: [a.id] })).code, '42501');
  assert.equal((await bad('save_favourite_group', { name: '  ', places: [a.id] }, who)).hint, 'name');
  assert.equal((await bad('save_favourite_group', { name: 'Trip', places: [a.id, c.id] }, who)).hint, 'places', 'only favourites');
  assert.equal(await group(), null, 'nothing half saved');

  assert.deepEqual((await ok('save_favourite_group', { name: ' Malaysia Trip ', places: [a.id] }, who)).group, { name: 'Malaysia Trip', ids: [a.id] });
  // Saving again changes the same group: there is never a second one.
  await ok('save_favourite_group', { name: 'JB', places: [a.id, b.id] }, who);
  assert.deepEqual(await group(), { name: 'JB', ids: [a.id, b.id] });
  assert.equal((await sb.db.query('select count(*)::int as n from favourite_groups where user_id = $1', [who])).rows[0].n, 1);
  assert.equal(await group(other), null, 'only your own');
  await assert.rejects(sb.db.transaction(async (tx) => {
    await tx.exec('set local role authenticated');
    await tx.query('select * from favourite_groups');
  }), /permission denied/);

  // A favourite taken off leaves the group, and is not back in it when saved again; a merged place stays in it.
  await ok('set_favourite', { place_id: b.id, favourite: false }, who);
  await ok('set_favourite', { place_id: b.id, favourite: true }, who);
  assert.deepEqual((await group()).ids, [a.id]);
  await ok('admin_merge_place', { keep_id: c.id, drop_id: a.id }, admin);
  assert.deepEqual((await group()).ids, [c.id]);

  const after = await ok('delete_favourite_group', {}, who);
  assert.equal(after.group, null);
  assert.deepEqual(after.places.map((p) => p.id).sort(), [b.id, c.id].sort(), 'the favourites stay');
});

test('flags: others check the suggestion against what the map shows; 5 yes applies, 5 no drops', async () => {
  const p = await pin({ name: 'Flag Cafe', address: '1 Old Road', level: 2, unit: '02-01' }, U[2]);
  const moved = { lat: p.lat + 0.001, lng: p.lng, address: '9 New Road', level: 1, unit: '01-05' };
  assert.equal((await bad('create_flag', { place_id: p.id, kind: 'location', after: moved })).code, '42501');
  assert.equal((await ok('place_flags', { place_id: p.id })).length, 0, 'guests can read flags');
  for (const [after, field] of [
    [{ ...moved, lat: 'x' }, 'location'], [{ ...moved, lat: p.lat + 1 }, 'location'], [{ ...moved, address: '' }, 'address'],
    [{ ...moved, level: 200 }, 'level'], [{ ...moved, unit: 'x'.repeat(20) }, 'unit'],
    [{ lat: p.lat, lng: p.lng, address: '1 Old Road', level: 2, unit: '02-01' }, 'location']
  ]) assert.equal((await bad('create_flag', { place_id: p.id, kind: 'location', after }, U[3])).hint, field, JSON.stringify(after));

  let flags = await ok('create_flag', { place_id: p.id, kind: 'location', after: moved }, U[3]);
  assert.equal(flags.length, 1);
  const f = flags[0];
  assert.deepEqual([f.kind, f.yes, f.no, f.mine, f.before.address, f.after.address], ['location', 1, 0, true, '1 Old Road', '9 New Road']);
  assert.ok(await bad('create_flag', { place_id: p.id, kind: 'location', after: moved }, U[3]), 'one open flag per kind');
  assert.ok(await bad('vote_flag', { flag_id: f.id, agree: false }, U[3]), 'cannot vote on your own');
  // A second suggestion for the same thing, which becomes outdated when the first is applied.
  const other = (await ok('create_flag', { place_id: p.id, kind: 'location', after: { ...moved, address: '7 Other Road' } }, U[4])).find((x) => x.mine);

  // Changing one's mind and taking it back both work.
  flags = await ok('vote_flag', { flag_id: f.id, agree: false }, U[0]);
  assert.deepEqual([flags.find((x) => x.id === f.id).no, flags.find((x) => x.id === f.id).myVote], [1, -1]);
  await ok('vote_flag', { flag_id: f.id, agree: null }, U[0]);
  for (const u of [U[0], U[1], U[5]]) await ok('vote_flag', { flag_id: f.id, agree: true }, u);
  let d = await ok('place_detail', { place_id: p.id });
  assert.equal(d.address, '1 Old Road', '4 yes is not enough');
  flags = await ok('vote_flag', { flag_id: f.id, agree: true }, U[6]);
  assert.equal(flags.length, 0, 'applied, and the other suggestion is outdated');
  d = await ok('place_detail', { place_id: p.id });
  assert.deepEqual([d.address, d.level, d.unit, d.lat], ['9 New Road', 1, '01-05', moved.lat]);
  assert.ok(await bad('vote_flag', { flag_id: other.id, agree: true }, U[0]));

  // Name: 5 no drops it.
  const nf = (await ok('create_flag', { place_id: p.id, kind: 'name', after: { name: 'Flag Kafe' } }, U[3]))[0];
  assert.equal((await bad('create_flag', { place_id: p.id, kind: 'name', after: { name: 'Flag Cafe' } }, U[4])).hint, 'name');
  for (const u of U.slice(4, 8)) await ok('vote_flag', { flag_id: nf.id, agree: false }, u);
  assert.equal((await ok('place_flags', { place_id: p.id })).length, 1);
  await ok('vote_flag', { flag_id: nf.id, agree: false }, U[0]);
  assert.equal((await ok('place_flags', { place_id: p.id })).length, 0);
  assert.equal((await ok('place_detail', { place_id: p.id })).name, 'Flag Cafe');

  // Withdraw.
  const wf = (await ok('create_flag', { place_id: p.id, kind: 'name', after: { name: 'Flag Coffee' } }, U[3]))[0];
  assert.ok(await bad('withdraw_flag', { flag_id: wf.id }, U[4]));
  assert.equal((await ok('withdraw_flag', { flag_id: wf.id }, U[3])).length, 0);
});

test('flags: "something else" goes straight to the admin; owners and admins decide at once', async () => {
  const p = await pin({ name: 'Note Diner', certified: false, muslimOwned: true }, U[2]);
  assert.equal((await bad('create_flag', { place_id: p.id, kind: 'other', after: { note: 'bad' } }, U[3])).hint, 'note');
  const shown = await ok('create_flag', { place_id: p.id, kind: 'other', after: { note: 'They now sell beer at the counter.' } }, U[3]);
  assert.equal(shown.length, 0, 'not shown to the public');
  assert.equal((await ok('place_flags', { place_id: p.id })).length, 0);
  assert.match((await bad('create_flag', { place_id: p.id, kind: 'other', after: { note: 'Also they have pork now.' } }, U[3])).message, /already sent/);
  assert.ok(await bad('admin_flags', {}, U[3]));
  let q = await ok('admin_flags', {}, admin);
  const w = q.waiting.find((x) => x.placeId === p.id);
  assert.deepEqual([w.after.note, w.placeName, w.by], ['They now sell beer at the counter.', 'Note Diner', 'User 3']);
  const of = w;
  await ok('admin_decide_flag', { flag_id: of.id, approve: true }, admin);
  q = await ok('admin_flags', {}, admin);
  assert.ok(!q.waiting.some((x) => x.id === of.id));

  // An admin's own answer settles an open flag.
  const nf = (await ok('create_flag', { place_id: p.id, kind: 'name', after: { name: 'Note Bistro' } }, U[3]))[0];
  assert.ok((await ok('admin_flags', {}, admin)).open.some((x) => x.id === nf.id));
  await ok('vote_flag', { flag_id: nf.id, agree: true }, admin);
  assert.equal((await ok('place_detail', { place_id: p.id })).name, 'Note Bistro');

  // The confirmed owner's flag applies straight away.
  await ok('submit_owner_claim', { place_id: p.id, note: 'This is my family restaurant.', phone: '+65 9000 0000' }, U[6]);
  const claim = (await ok('admin_queue', {}, admin)).claims.find((c) => c.placeId === p.id);
  await ok('admin_decide_claim', { claim_id: claim.id, approve: true }, admin);
  const flags = await ok('create_flag', { place_id: p.id, kind: 'location', after: { lat: p.lat, lng: p.lng, address: p.address, level: 4, unit: '' } }, U[6]);
  assert.equal(flags.length, 0);
  assert.equal((await ok('place_detail', { place_id: p.id })).level, 4);

  // Daily limit.
  await sb.db.query('update settings set flags_per_day = 0');
  assert.match((await bad('create_flag', { place_id: p.id, kind: 'name', after: { name: 'Note Place' } }, U[3])).message, /enough flags/);
  await sb.db.query('update settings set flags_per_day = 10');
});

test('flags: an admin can take a flagged place off the map', async () => {
  const p = await pin({ name: 'Beer Corner' }, U[2]);
  await ok('create_flag', { place_id: p.id, kind: 'other', after: { note: 'They serve beer now, saw it today.' } }, U[3]);
  assert.ok(await bad('admin_remove_place', { place_id: p.id }, U[3]));
  await ok('admin_remove_place', { place_id: p.id }, admin);
  assert.equal((await bad('place_detail', { place_id: p.id })).hint, 'gone');
  assert.ok(!(await ok('admin_flags', {}, admin)).open.some((x) => x.placeId === p.id));
});

test('flagged out: the admin sees why the community took a place off, and can put it back', async () => {
  const a = await pin({ name: 'Gone Grill', muslimOwned: true }, U[2]);
  await vote(a, 'certified', U.slice(3, 7));
  await vote(a, 'muslim_owned', U.slice(3, 7));
  assert.equal((await ok('place_detail', { place_id: a.id })).status, 'confirmed');
  await vote(a, 'not_halal', U.slice(0, 5));
  const b = await pin({ name: 'Shut Shop' }, U[2]);
  for (const u of U.slice(0, 5)) await ok('report_closed', { place_id: b.id, value: 1 }, u);
  const c = await pin({ name: 'Lost Cert Cafe' }, U[2]);
  await vote(c, 'lost_certified', U.slice(3, 8));

  assert.ok(await bad('admin_flagged_out', {}, U[3]));
  const out = await ok('admin_flagged_out', {}, admin);
  const why = (id) => out.find((x) => x.id === id)?.why;
  assert.match(why(a.id), /5 people said it is not halal any more/);
  assert.match(why(b.id), /closed for good/);
  assert.match(why(c.id), /lost its halal certificate/);
  assert.ok(out.find((x) => x.id === a.id).canRestore);

  assert.ok(await bad('admin_restore_place', { place_id: a.id }, U[3]));
  await ok('admin_restore_place', { place_id: a.id }, admin);
  const back = await ok('place_detail', { place_id: a.id });
  assert.deepEqual([back.status, back.certifiedConfirmed, back.muslimConfirmed, back.votes.not_halal], ['confirmed', true, true, undefined]);
  assert.ok(!(await ok('admin_flagged_out', {}, admin)).some((x) => x.id === a.id));
  assert.ok(await bad('admin_restore_place', { place_id: a.id }, admin), 'already on the map');
  await ok('admin_restore_place', { place_id: b.id }, admin);
  assert.equal((await ok('place_detail', { place_id: b.id })).closedNet, 0);
});

test('flagged shows on the place while anything is flagged on it', async () => {
  const flagged = async (p) => (await ok('place_detail', { place_id: p.id })).flagged;
  const p = await pin({ name: 'Colour Cafe', muslimOwned: true }, U[2]);
  assert.equal(await flagged(p), false);
  const inBox = async () => (await ok('places_in_box', { s: p.lat - 0.001, w: p.lng - 0.001, n: p.lat + 0.001, e: p.lng + 0.001, kind: 'all' }))
    .find((x) => x.id === p.id).flagged;

  const f = (await ok('create_flag', { place_id: p.id, kind: 'name', after: { name: 'Colour Kafe' } }, U[3]))[0];
  assert.equal(await flagged(p), true);
  assert.equal(await inBox(), true);
  await ok('withdraw_flag', { flag_id: f.id }, U[3]);
  assert.equal(await flagged(p), false);

  await ok('cast_vote', { place_id: p.id, claim: 'lost_certified' }, U[4]);
  assert.equal(await flagged(p), true);
  await ok('cast_vote', { place_id: p.id, claim: 'lost_certified', active: false }, U[4]);
  assert.equal(await flagged(p), false);

  await ok('report_closed', { place_id: p.id, value: 1 }, U[4]);
  assert.equal(await flagged(p), true);
  await ok('report_closed', { place_id: p.id, value: 0 }, U[4]);

  await ok('create_flag', { place_id: p.id, kind: 'other', after: { note: 'The halal sign was taken down.' } }, U[5]);
  assert.equal(await flagged(p), true);
  const w = (await ok('admin_flags', {}, admin)).waiting.find((x) => x.placeId === p.id);
  await ok('admin_decide_flag', { flag_id: w.id, approve: true }, admin);
  assert.equal(await flagged(p), false);
});

test('ownership claims can carry an optional photo that only admins see', async () => {
  const p = await pin({ name: 'Photo Proof Cafe' });
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const args = { place_id: p.id, note: 'This is my shop, call me any time.', phone: '+65 9123 4567' };
  assert.equal((await bad('submit_owner_claim', { ...args, proof: 'hello' }, U[6])).hint, 'proof');
  assert.equal((await bad('submit_owner_claim', { ...args, proof: 'data:image/png;base64,' + 'A'.repeat(700001) }, U[6])).hint, 'proof');
  await ok('submit_owner_claim', { ...args, proof: png }, U[6]);
  let c = (await ok('admin_queue', {}, admin)).claims.find((x) => x.placeId === p.id);
  assert.equal(c.proof, png);
  assert.ok(!JSON.stringify(await ok('my_profile', {}, U[6])).includes('base64'));
  await ok('submit_owner_claim', args, U[6]); // sending again without a photo still works and drops the old one
  c = (await ok('admin_queue', {}, admin)).claims.find((x) => x.placeId === p.id);
  assert.equal(c.proof, null);
});

test('a person can delete their own account; their pins stay without their name', async () => {
  const gone = await sb.createUser('leaving@example.test', 'test-password', 'Leaving Soon');
  const p = await pin({ name: 'Left Behind Diner' }, gone);
  await ok('set_favourite', { place_id: p.id, favourite: true }, gone);
  await ok('cast_vote', { place_id: p.id, claim: 'certified' }, U[1]);
  assert.equal((await bad('delete_my_account', {})).code, '42501'); // guests can't
  await ok('delete_my_account', {}, gone);
  assert.equal((await sb.db.query('select count(*)::int as n from auth.users where id = $1', [gone])).rows[0].n, 0);
  assert.equal((await sb.db.query('select count(*)::int as n from profiles where id = $1', [gone])).rows[0].n, 0);
  assert.equal((await sb.db.query('select count(*)::int as n from favourites where user_id = $1', [gone])).rows[0].n, 0);
  const left = await ok('place_detail', { place_id: p.id });
  assert.equal(left.name, 'Left Behind Diner');
  assert.equal(left.by, null);
  assert.equal((await bad('delete_my_account', {}, admin)).hint, 'last_admin');
});

test('blog photos: one per post, checked, hidden until the post is up, gone with the post', async () => {
  const p = await pin();
  await ok('apply_blogger', { pen_name: 'Photo Writer', bio: '', site_url: '' }, U[5]);
  const body = `## The rendang\n**Tender** beef and *rich* gravy.\n\n- nasi lemak\n- teh tarik\n\n${'A calm and friendly place to eat with family after prayers. '.repeat(6)}`;
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)]);
  const photo = (o = {}) => ({ data: `data:image/jpeg;base64,${jpeg.toString('base64')}`, width: 1280, height: 960, caption: 'The rendang', ...o });

  // Not an image, the wrong kind, too big, or a long caption: refused.
  for (const image of [photo({ data: `data:image/png;base64,${jpeg.toString('base64')}` }), photo({ data: 'data:text/html;base64,PHNjcmlwdD4=' }),
    photo({ data: `data:image/jpeg;base64,${Buffer.concat([jpeg, Buffer.alloc(515000)]).toString('base64')}` }), photo({ width: 0 })]) {
    assert.equal((await bad('create_post', { place_id: p.id, title: 'With a photo', body, image }, U[5])).hint, 'image');
  }
  assert.equal((await bad('create_post', { place_id: p.id, title: 'With a photo', body, image: photo({ caption: 'x'.repeat(121) }) }, U[5])).hint, 'caption');

  // A new writer's photo waits with the post: the public cannot load it, the admin can.
  const post = await ok('create_post', { place_id: p.id, title: 'With a photo', body, image: photo() }, U[5]);
  assert.equal(post.review, 'waiting');
  assert.deepEqual(post.image, { w: 1280, h: 960, caption: 'The rendang', src: `/img/post/${post.id}.jpg` });
  assert.ok(!/[*#]/.test(post.excerpt), post.excerpt);
  assert.match(post.excerpt, /^The rendang Tender beef and rich gravy\. nasi lemak teh tarik/);
  assert.equal(await ok('post_image', { post_id: post.id }), null);
  assert.ok(await bad('admin_post_image', { post_id: post.id }, U[5]));
  assert.equal(await ok('admin_post_image', { post_id: post.id }, admin), photo().data);
  await ok('admin_review_post', { post_id: post.id, approve: true }, admin);
  assert.deepEqual(await ok('post_image', { post_id: post.id }), { mime: 'image/jpeg', data: jpeg.toString('base64') });
  assert.equal((await ok('post_page', { slug: post.slug })).post.image.src, `/img/post/${post.id}.jpg`);

  // A post without a photo still works, and deleting a post deletes its photo.
  const plain = await ok('create_post', { place_id: p.id, title: 'No photo here', body: `${body} More.` }, U[5]);
  assert.equal(plain.image, null);
  await ok('delete_post', { post_id: post.id }, U[5]);
  assert.equal((await sb.db.query('select count(*)::int as n from post_images where post_id = $1', [post.id])).rows[0].n, 0);
});

test('Food Moments: one per person per place, 10 to 50 words, checked until trusted, editable, no pen name needed', async () => {
  const [a, b2, c] = [await pin(), await pin(), await pin()];
  const me = U[6];
  const words = (n, w = 'tasty') => Array.from({ length: n }, (_, i) => `${w}${i}`).join(' ');
  const say = 'The chicken was crispy on the outside and tender inside. The curry was rich, with a generous portion of rice.';

  // Long blog posts are closed.
  await sb.db.query('update settings set blog_open = false');
  assert.match((await bad('create_post', { place_id: a.id, title: 'Long post', body: words(80) }, me)).message, /Food Moments/);
  await sb.db.query('update settings set blog_open = true');

  // Checks: guests, the dish name, 10 to 50 words, no links.
  assert.equal((await bad('save_moment', { place_id: a.id, dish: 'Katsu curry', body: say })).code, '42501');
  assert.equal((await bad('save_moment', { place_id: a.id, dish: 'K', body: say }, me)).hint, 'dish');
  assert.match((await bad('save_moment', { place_id: a.id, dish: 'Katsu curry', body: words(9) }, me)).message, /now 9/);
  assert.match((await bad('save_moment', { place_id: a.id, dish: 'Katsu curry', body: words(51) }, me)).message, /now 51/);
  assert.match((await bad('save_moment', { place_id: a.id, dish: 'Katsu curry', body: `${say} www.shop.example` }, me)).message, /links/);

  // No pen name step: the writer is named after the account. A new writer's moment waits.
  const m = await ok('save_moment', { place_id: a.id, dish: '  Chicken Katsu Curry ', body: `  ${say}\n\n` }, me);
  assert.deepEqual([m.kind, m.title, m.body, m.penName, m.review], ['moment', 'Chicken Katsu Curry', say, 'User 6', 'waiting']);
  assert.equal((await ok('place_page', { slug: a.slug })).posts.length, 0);
  assert.equal((await ok('my_profile', {}, me)).posts.find((x) => x.id === m.id).review, 'waiting');

  // One per place: saving again changes the same moment (and adds a photo).
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500, 7)]);
  const image = { data: `data:image/jpeg;base64,${jpeg.toString('base64')}`, width: 800, height: 600 };
  const m2 = await ok('save_moment', { place_id: a.id, dish: 'Katsu curry', body: words(12), image }, me);
  assert.equal(m2.id, m.id);
  assert.equal(m2.image.src, `/img/post/${m.id}.jpg`);
  assert.equal((await sb.db.query("select count(*)::int as n from posts where kind = 'moment' and blogger_id = $1", [me])).rows[0].n, 1);
  assert.equal((await ok('save_moment', { place_id: a.id, dish: 'Katsu curry', body: words(12), remove_image: true }, me)).image, null);
  assert.match((await bad('save_moment', { place_id: b2.id, dish: 'Same words', body: words(12) }, me)).message, /already/);

  // Approved: on the place page, moments before older blog posts, with the whole text; not in the sitemap.
  await ok('admin_review_post', { post_id: m.id, approve: true }, admin);
  const page = await ok('place_page', { slug: a.slug });
  assert.deepEqual([page.posts[0].id, page.posts[0].kind, page.posts[0].body], [m.id, 'moment', words(12)]);
  assert.equal((await ok('sitemap_entries', {})).posts.some((x) => x.slug === m2.slug), false);
  assert.ok((await ok('posts_recent', {})).some((x) => x.id === m.id));

  // An untrusted writer's change goes back to a check; after 3 approved, the writer is trusted and changes stay up.
  assert.equal((await ok('save_moment', { place_id: a.id, dish: 'Katsu curry', body: say }, me)).review, 'waiting');
  await ok('admin_review_post', { post_id: m.id, approve: true }, admin);
  for (const p of [b2, c]) {
    const x = await ok('save_moment', { place_id: p.id, dish: 'Nasi lemak', body: `${words(15, `p${p.id}w`)}` }, me);
    await ok('admin_review_post', { post_id: x.id, approve: true }, admin);
  }
  assert.equal((await ok('my_profile', {}, me)).blogger.trusted, true);
  assert.equal((await ok('save_moment', { place_id: a.id, dish: 'Katsu curry', body: `${say} Worth it.` }, me)).review, 'live');

  // Merging a place listed twice keeps one moment per person: the one at the kept place.
  const twin = await pin();
  const other = await ok('save_moment', { place_id: twin.id, dish: 'Twin dish', body: words(11, 'twin') }, me);
  const someone = await ok('save_moment', { place_id: twin.id, dish: 'Their dish', body: words(11, 'their') }, U[7]);
  await ok('admin_merge_place', { keep_id: a.id, drop_id: twin.id }, admin);
  const left = (await sb.db.query("select id, place_id from posts where id = any($1::bigint[])", [[m.id, other.id, someone.id]])).rows;
  assert.deepEqual(left.map((r) => [Number(r.id), Number(r.place_id)]).sort((x, y) => x[0] - y[0]), [[m.id, a.id], [someone.id, a.id]]);

  // Delete it, then the place is free for a new one.
  await ok('delete_post', { post_id: m.id }, me);
  const again = await ok('save_moment', { place_id: a.id, dish: 'Teh tarik', body: words(20, 'sweet') }, me);
  assert.notEqual(again.id, m.id);
  assert.equal(again.review, 'live');
});

test('"What kind of place is this?": 1 to 3 picks, once per person per place, the most picked shows', async () => {
  const p = await pin({ name: 'Kind Of Place Diner' });
  const fresh = await ok('place_detail', { place_id: p.id }, U[1]);
  assert.equal(fresh.kindTop, null);
  assert.deepEqual(fresh.kinds, {});
  assert.equal(fresh.myKinds, null);

  // Guests and unconfirmed emails cannot answer; a bad answer is refused and leaves nothing behind.
  assert.equal((await bad('submit_place_kind', { place_id: p.id, kinds: ['hawker'] })).code, '42501');
  assert.equal((await bad('submit_place_kind', { place_id: p.id, kinds: ['hawker'] }, unconfirmed)).hint, 'confirm');
  for (const kinds of [[], ['mall', 'hawker', 'cafe', 'hotel'], ['castle'], ['mall', 'mall'], null]) {
    await bad('submit_place_kind', { place_id: p.id, kinds }, U[1]);
  }
  assert.equal((await sb.db.query('select count(*)::int as n from place_kinds where place_id = $1', [p.id])).rows[0].n, 0);

  // Up to 3, then final.
  const a = await ok('submit_place_kind', { place_id: p.id, kinds: ['hawker', 'mall', 'mrt'] }, U[1]);
  assert.deepEqual(a.myKinds, ['hawker', 'mall', 'mrt']);
  assert.deepEqual(a.kinds, { hawker: 1, mall: 1, mrt: 1 });
  assert.equal(a.kindTop, 'mall', 'a tie goes to the kind earlier in the list');
  assert.equal((await bad('submit_place_kind', { place_id: p.id, kinds: ['cafe'] }, U[1])).hint, 'answered');
  assert.deepEqual((await ok('place_detail', { place_id: p.id }, U[1])).myKinds, ['hawker', 'mall', 'mrt']);

  // The most picked wins as soon as it leads; others see the counts, not who said what.
  await ok('submit_place_kind', { place_id: p.id, kinds: ['hawker'] }, U[2]);
  const seen = await ok('place_detail', { place_id: p.id }, U[3]);
  assert.equal(seen.kindTop, 'hawker');
  assert.deepEqual(seen.kinds, { hawker: 2, mall: 1, mrt: 1 });
  assert.equal(seen.myKinds, null);
  assert.equal((await ok('place_detail', { place_id: p.id })).kindTop, 'hawker', 'guests see it too');
  assert.ok((await ok('places_near', { lat: p.lat, lng: p.lng, radius: 200 })).some((x) => x.id === p.id && x.kindTop === 'hawker'));

  // The table cannot be read or written directly.
  await assert.rejects(sb.db.transaction(async (tx) => {
    await tx.exec('set local role authenticated');
    await tx.query('select * from place_kinds');
  }), /permission denied/);
});

test('place kinds: the app and the database have the same list, every one can be picked, and each is in one group', async () => {
  const keys = PLACE_KINDS.map(([k]) => k);
  assert.deepEqual((await sb.db.query('select _kind_list() as l')).rows[0].l, keys);
  assert.equal(keys.length, 33);
  assert.equal(new Set(PLACE_KINDS.map((x) => x[1])).size, 33);
  assert.deepEqual(KIND_GROUPS.flatMap(([, ks]) => ks).sort(), keys.slice().sort());
  for (const k of MOVING_KINDS) assert.ok(keys.includes(k), k);
  for (const k of keys) {
    const p = await pin({ name: `Kind Try ${k}` });
    const who = await sb.createUser(`try-${k}@example.test`, 'test-password', 'Trier');
    assert.equal((await ok('submit_place_kind', { place_id: p.id, kinds: [k] }, who)).kindTop, k);
  }
  assert.deepEqual(foodTerms('Food trucks').kinds, ['food_truck']);
  assert.ok(foodTerms('pasar malam').kinds.includes('night_market'));
});

test('joined kinds: old names still count, two that are now the same count once, and earlier answers move over', async () => {
  const p = await pin({ name: 'Old App Stall' });
  assert.deepEqual((await ok('submit_place_kind', { place_id: p.id, kinds: ['bus', 'van', 'car'] }, U[1])).myKinds, ['mrt', 'food_truck']);
  const at = { lat: p.lat, lng: p.lng, radius: 500 };
  assert.ok((await ok('search_food', { q: 'zzz', kinds: ['popup_vehicle'], ...at })).some((x) => x.id === p.id));
  // The migration's own steps, over answers given before it.
  const sql = readFileSync(new URL('../supabase/migrations/20270102000001_tidy_kinds.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const from = sql.indexOf('alter table public.place_kinds drop');
  const steps = sql.slice(from, sql.indexOf('/**', from)).split('update public.place_kinds');
  await sb.db.exec(steps[0]);
  await sb.db.query("insert into place_kinds (place_id, user_id, kinds) values ($1, $2, array['food_court', 'hawker', 'mall']), ($1, $3, array['rest_stop'])", [p.id, U[2], U[3]]);
  await sb.db.exec('update public.place_kinds' + steps[1]);
  assert.deepEqual((await ok('place_detail', { place_id: p.id }, U[2])).myKinds, ['hawker', 'mall']);
  assert.deepEqual((await ok('place_detail', { place_id: p.id }, U[3])).myKinds, ['petrol']);
});

test('food sold from home shows the block and street, never the floor or unit', async () => {
  const secret = { address: 'Blk 123 Ang Mo Kio Ave 3, #05-12, Singapore 560123', unit: '#05-12', level: 5, note: 'Ring at level 5, call 012-345-6789' };
  const p = await pin({ name: 'Mak Cik Home Kitchen', ...secret });
  const leak = (x) => /05-12|"level":5|level 5/i.test(JSON.stringify(x));
  assert.ok(leak(await ok('place_detail', { place_id: p.id })), 'an ordinary place shows its unit');
  await ok('create_flag', { place_id: p.id, kind: 'name', after: { name: 'Mak Cik Kitchen' } }, U[3]);
  await ok('submit_place_kind', { place_id: p.id, kinds: ['home', 'hdb', 'cafe'] }, U[1]);
  await ok('submit_place_kind', { place_id: p.id, kinds: ['apartment'] }, U[7]); // a flat is a home too: this never outvotes it
  for (const who of [undefined, U[0], U[1], admin]) {
    const d = await ok('place_detail', { place_id: p.id }, who);
    assert.equal(leak(d), false, JSON.stringify(d));
    assert.equal(d.address, 'Blk 123 Ang Mo Kio Ave 3, Singapore 560123');
    assert.equal(d.level, null);
    assert.match(d.note, /012-345-6789/, 'the phone number stays');
    assert.equal(leak(await ok('places_near', { lat: p.lat, lng: p.lng, radius: 100 }, who)), false);
    assert.equal(leak(await ok('search_food', { q: 'Mak Cik' }, who)), false);
    assert.equal(leak(await ok('search_places', { q: 'Mak Cik' }, who)), false);
    assert.equal(leak(await ok('place_flags', { place_id: p.id }, who)), false);
  }
  const html = placeHtml({ place: await ok('place_detail', { place_id: p.id }), posts: [] }, 'https://x.test');
  const page = typeof html === 'string' ? html : JSON.stringify(html);
  assert.doesNotMatch(page, /05-12|Level 5|null/);
  assert.equal(leak((await sb.db.query('select _branch_tag($1) as t', [p.id])).rows[0].t), false);

  // Outvoted: it was a shop after all, so the unit is back.
  await ok('submit_place_kind', { place_id: p.id, kinds: ['cafe'] }, U[2]);
  assert.equal((await ok('place_detail', { place_id: p.id })).unit, '#05-12');

  // Picked while pinning: the unit is not even saved.
  const q = await pin({ name: 'Home Baker Two', ...secret, kinds: ['home'] });
  const row = (await sb.db.query('select address, unit from places where id = $1', [q.id])).rows[0];
  assert.deepEqual(row, { address: 'Blk 123 Ang Mo Kio Ave 3, Singapore 560123', unit: '' });

  const cut = async (t) => (await sb.db.query('select _no_unit($1) as t', [t])).rows[0].t;
  assert.equal(await cut('A-12-3, Block A, Megan Avenue II, 50450 Kuala Lumpur'), 'Block A, Megan Avenue II, 50450 Kuala Lumpur');
  assert.equal(await cut('Unit 5-12, 5th floor, 12 Jalan Besar'), '12 Jalan Besar');
  assert.equal(await cut('Blk 10 #01-12/13 Bedok North Ave 1, 460010'), 'Blk 10 Bedok North Ave 1, 460010');
  assert.equal(await cut('12A Jalan Yap Kwan Seng'), '12A Jalan Yap Kwan Seng');
});

test('takeaway places can be pinned; catering and factories cannot', async () => {
  await pin({ name: 'Ali Cloud Kitchen' });
  assert.match((await bad('create_place', { place: place({ dineIn: false }) }, U[0])).message, /take away/);
  assert.equal((await bad('create_place', { place: place({ name: 'Ali Catering' }) }, U[0])).hint, 'name');
});

test('place kinds: merging carries answers over, and a deleted account takes its answers with it', async () => {
  const keep = await pin({ name: 'Kind Keep' });
  const drop = await pin({ name: 'Kind Drop Elsewhere' });
  await ok('submit_place_kind', { place_id: drop.id, kinds: ['hawker'] }, U[4]);
  await ok('submit_place_kind', { place_id: drop.id, kinds: ['market'] }, U[5]);
  await ok('submit_place_kind', { place_id: keep.id, kinds: ['cafe'] }, U[5]);
  await ok('admin_merge_place', { keep_id: keep.id, drop_id: drop.id }, admin);
  const kept = await ok('place_detail', { place_id: keep.id }, U[5]);
  assert.deepEqual(kept.myKinds, ['cafe'], 'someone who answered at both keeps the kept place\'s answer');
  assert.deepEqual(kept.kinds, { hawker: 1, cafe: 1 });
  assert.equal((await ok('place_detail', { place_id: keep.id }, U[4])).myKinds[0], 'hawker');

  const gone = await sb.createUser('kinds-leaving@example.test', 'test-password', 'Kinds Leaving');
  const p = await pin({ name: 'Kind Of Goodbye' });
  await ok('submit_place_kind', { place_id: p.id, kinds: ['airport'] }, gone);
  assert.equal((await ok('place_detail', { place_id: p.id })).kindTop, 'airport');
  await ok('delete_my_account', {}, gone);
  const after = await ok('place_detail', { place_id: p.id });
  assert.equal(after.kindTop, null);
  assert.deepEqual(after.kinds, {});
});

test('search_food: food words find places by name, note, type, Food Moments and kind; nearest first', async () => {
  const tag = `Zq${Date.now() % 100000}`;
  const near = await pin({ name: `${tag} Mee Rebus Corner`, lat: 1.2001, lng: 103.8001 });
  const far = await pin({ name: `${tag} Laksa House`, lat: 1.2301, lng: 103.8001 });
  const noted = await pin({ name: `${tag} Corner Shop`, note: 'Ask for the extra crispy prata', lat: 1.2002, lng: 103.8002 });
  const moment = await pin({ name: `${tag} Rumah Makan`, lat: 1.2003, lng: 103.8003 });
  const kinded = await pin({ name: `${tag} Stall 9`, lat: 1.2004, lng: 103.8004 });
  const noodles = ['noodle', 'mee', 'laksa', 'ramen'];
  const at = { lat: 1.2, lng: 103.8 };
  const ids = (r) => r.map((x) => x.id);

  // A food word finds both noodle places, nearest first (both match by name).
  const r1 = await ok('search_food', { q: 'noodle', terms: noodles, ...at });
  assert.deepEqual(ids(r1).filter((id) => [near.id, far.id].includes(id)), [near.id, far.id]);
  assert.ok(r1[0].distance <= r1[1].distance);
  // A radius keeps only the close one.
  const r2 = await ok('search_food', { q: 'noodle', terms: noodles, ...at, radius: 2000 });
  assert.ok(ids(r2).includes(near.id) && !ids(r2).includes(far.id));
  // Extra words match at the start of a word only: "mee" does not find "meeting".
  const meet = await pin({ name: `${tag} Meeting Point Cafe`, lat: 1.2005, lng: 103.8005 });
  assert.ok(!ids(await ok('search_food', { q: 'noodle', terms: noodles, ...at })).includes(meet.id));
  // The note.
  assert.ok(ids(await ok('search_food', { q: 'indian', terms: ['indian', 'prata'], ...at })).includes(noted.id));

  // A Food Moment: only once it is visible.
  const say = 'The beef rendang was tender and rich, with plenty of gravy and a fair portion of rice for the price.';
  const m = await ok('save_moment', { place_id: moment.id, dish: 'Beef rendang', body: say }, U[5]);
  assert.ok(!ids(await ok('search_food', { q: 'rendang', ...at })).includes(moment.id), 'a waiting moment is not searched');
  await sb.db.query("update posts set review = 'live', hidden = false where id = $1", [m.id]);
  assert.ok(ids(await ok('search_food', { q: 'rendang', ...at })).includes(moment.id));

  // The kind of place people picked.
  await ok('submit_place_kind', { place_id: kinded.id, kinds: ['hawker'] }, U[5]);
  assert.ok(ids(await ok('search_food', { q: 'hawker', kinds: ['hawker', 'castle'], ...at })).includes(kinded.id));
  // Guests can search; too short finds nothing; % is taken literally.
  assert.ok((await ok('search_food', { q: tag })).length >= 5);
  assert.deepEqual(await ok('search_food', { q: 'a' }), []);
  assert.deepEqual(await ok('search_food', { q: '%%' }), []);
});

test('outside photos: 3 per place, confirmed at 10 up, gone at 5 down (15 once confirmed), held at 2 inappropriate', async () => {
  const V = [];
  for (let i = 0; i < 16; i++) V.push(await sb.createUser(`voter${i}@example.test`, 'test-password', `Voter ${i}`));
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 9)]);
  const image = { data: `data:image/jpeg;base64,${jpeg.toString('base64')}`, width: 640, height: 480 };
  const p = await pin();
  const at = { place_id: p.id };

  // Adding: guests no, a bad image no, one each, 3 at most.
  assert.equal((await bad('add_photo', { ...at, image })).code, '42501');
  assert.equal((await bad('add_photo', { ...at, image: { data: 'data:image/jpeg;base64,AAAA', width: 1, height: 1 } }, U[1])).hint, 'image');
  assert.equal((await bad('add_photo', { image }, U[1])).message, 'Choose one place for the photo.');
  let r = await ok('add_photo', { ...at, image }, U[1]);
  assert.equal(r.photos.length, 1);
  assert.equal(r.canAdd, false, 'one each');
  assert.match((await bad('add_photo', { ...at, image }, U[1])).message, /already added/);
  await ok('add_photo', { ...at, image }, U[2]);
  await ok('add_photo', { ...at, image }, U[3]);
  assert.match((await bad('add_photo', { ...at, image }, U[4])).message, /already has 3/);
  r = await ok('photos_for', at);
  assert.equal(r.canAdd, false);
  assert.deepEqual(r.photos.map((x) => [x.status, x.need, x.mine]), [['new', 10, false], ['new', 10, false], ['new', 10, false]]);
  const [c, b, a] = r.photos.map((x) => x.id); // newest first: U3's, U2's, U1's
  assert.match(r.photos[0].src, new RegExp(`^/img/photo/${c}\\.jpg$`));
  assert.ok((await ok('photo_image', { photo_id: a })).data.length > 100);

  // Voting: not your own, a down needs a reason.
  assert.match((await bad('vote_photo', { photo_id: a, up: true }, U[1])).message, /own photo/);
  assert.equal((await bad('vote_photo', { photo_id: a, up: false }, V[0])).hint, 'reason');
  assert.equal((await bad('vote_photo', { photo_id: a, up: false, reason: 'ugly' }, V[0])).hint, 'reason');

  // A: 10 up confirms it; then 14 down keep it and the 15th deletes it.
  for (let i = 0; i < 9; i++) await ok('vote_photo', { photo_id: a, up: true }, V[i]);
  assert.equal((await ok('photos_for', at)).photos.find((x) => x.id === a).status, 'new');
  r = await ok('vote_photo', { photo_id: a, up: true }, V[9]);
  const confirmed = r.photos[0];
  assert.deepEqual([confirmed.id, confirmed.status, confirmed.ups, confirmed.need], [a, 'confirmed', 10, 15], 'confirmed comes first');
  // Changing votes: the 10 up-voters (and 4 more) say it is wrong.
  for (let i = 0; i < 14; i++) await ok('vote_photo', { photo_id: a, up: false, reason: 'wrong_place' }, V[i]);
  assert.equal((await ok('photos_for', at)).photos.find((x) => x.id === a).downs, 14);
  r = await ok('vote_photo', { photo_id: a, up: false, reason: 'not_outside' }, V[14]);
  assert.ok(!r.photos.some((x) => x.id === a));
  assert.equal(await ok('photo_image', { photo_id: a }), null);
  assert.equal((await sb.db.query('select count(*)::int as n from photo_votes where photo_id = $1', [a])).rows[0].n, 0, 'gone for good');
  assert.equal((await ok('photos_for', at, U[1])).canAdd, true, 'a slot is free again');

  // B (new): 4 down stay, the 5th deletes it.
  for (let i = 0; i < 4; i++) await ok('vote_photo', { photo_id: b, up: false, reason: 'unclear' }, V[i]);
  assert.ok((await ok('photos_for', at)).photos.some((x) => x.id === b));
  await ok('vote_photo', { photo_id: b, up: false, reason: 'other' }, V[4]);
  assert.ok(!(await ok('photos_for', at)).photos.some((x) => x.id === b));

  // C: 2 "inappropriate" hold it at once, out of sight, for the admin.
  await ok('vote_photo', { photo_id: c, up: false, reason: 'inappropriate' }, V[0]);
  await ok('vote_photo', { photo_id: c, up: false, reason: 'inappropriate' }, V[1]);
  assert.ok(!(await ok('photos_for', at)).photos.some((x) => x.id === c));
  assert.equal(await ok('photo_image', { photo_id: c }), null);
  assert.equal((await bad('vote_photo', { photo_id: c, up: true }, V[2])).hint, 'gone');
  assert.ok(await bad('admin_photos', {}, U[1]));
  const held = (await ok('admin_photos', {}, admin)).photos.find((x) => x.id === c);
  assert.equal(held.reasons.inappropriate, 2);
  assert.match(held.src, /^data:image\/jpeg;base64,/);
  await ok('admin_photo', { photo_id: c, keep: true }, admin);
  assert.equal((await ok('photos_for', at)).photos.find((x) => x.id === c).status, 'new', 'kept: back, its inappropriate votes cleared');
  await ok('admin_photo', { photo_id: c, keep: false }, admin);
  assert.equal((await ok('photos_for', at)).photos.length, 0);

  // Mosques and musollahs, by their key.
  const key = 'Masjid Test|1.3|103.8';
  r = await ok('add_photo', { pray_key: key, image }, U[1]);
  assert.equal(r.photos.length, 1);
  assert.equal((await ok('photos_for', { pray_key: key })).photos.length, 1);
  assert.equal((await ok('photos_for', { pray_key: 'Masjid Other|1|1' })).photos.length, 0);

  // Merging moves the photos (someone with one at both keeps the kept place's).
  const keep = await pin();
  await ok('add_photo', { place_id: p.id, image }, U[5]);
  await ok('add_photo', { place_id: p.id, image }, U[6]);
  await ok('add_photo', { place_id: keep.id, image }, U[6]);
  await ok('admin_merge_place', { keep_id: keep.id, drop_id: p.id }, admin);
  assert.equal((await ok('photos_for', { place_id: keep.id })).photos.length, 2);
});

test('Food Moment photos: 5 flags delete the photo, 2 "inappropriate" hold it for the admin', async () => {
  const V = [];
  for (let i = 0; i < 6; i++) V.push(await sb.createUser(`flagger${i}@example.test`, 'test-password', `Flagger ${i}`));
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 5)]);
  const image = { data: `data:image/jpeg;base64,${jpeg.toString('base64')}`, width: 640, height: 480 };
  const say = (w) => `The ${w} was lovely and fresh, served hot with a fair portion and friendly service at a good price.`;
  const [p1, p2] = [await pin(), await pin()];
  const m1 = await ok('save_moment', { place_id: p1.id, dish: 'Mee goreng', body: say('mee goreng'), image }, U[7]);
  const m2 = await ok('save_moment', { place_id: p2.id, dish: 'Teh tarik', body: say('teh tarik'), image }, U[7]);
  await sb.db.query("update posts set review = 'live', hidden = false where id = any($1)", [[m1.id, m2.id]]);
  const img = async (id) => (await ok('posts_for_place', { place_id: id }))[0].image;

  assert.match((await bad('flag_post_image', { post_id: m1.id, reason: 'other' }, U[7])).message, /own photo/);
  assert.equal((await bad('flag_post_image', { post_id: m1.id, reason: 'meh' }, V[0])).hint, 'reason');
  for (let i = 0; i < 4; i++) await ok('flag_post_image', { post_id: m1.id, reason: 'unclear' }, V[i]);
  assert.ok(await img(p1.id));
  await ok('flag_post_image', { post_id: m1.id, reason: 'wrong_place' }, V[4]);
  assert.equal(await img(p1.id), null);
  assert.equal(await ok('post_image', { post_id: m1.id }), null);

  await ok('flag_post_image', { post_id: m2.id, reason: 'inappropriate' }, V[0]);
  await ok('flag_post_image', { post_id: m2.id, reason: 'inappropriate' }, V[1]);
  assert.equal(await img(p2.id), null, 'held');
  assert.ok((await ok('admin_photos', {}, admin)).postImages.some((x) => x.postId === m2.id));
  await ok('admin_keep_post_image', { post_id: m2.id, keep: true }, admin);
  assert.ok(await img(p2.id), 'kept');
});

test('picks: pick_info gives the photo, the dish people order, last check, confirmers and "Not for me"', async () => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 3)]);
  const image = { data: `data:image/jpeg;base64,${jpeg.toString('base64')}`, width: 640, height: 480 };
  const BODIES = {
    'nasi lemak': 'Fragrant coconut rice with crispy anchovies, a fried egg and sambal that builds slowly. Worth the queue at lunch time.',
    rice: 'Came back for the rice plate again, the chicken wing was crunchy and the chilli had real heat this time around too.',
    'teh tarik': 'Frothy pulled tea, not too sweet when you ask for less sugar. Perfect with a plate of roti after evening prayers nearby.',
    tea: 'Iced milk tea in a big mug on a hot afternoon, strong and smooth, and the uncle remembered my usual order without asking.'
  };
  const say = (w) => BODIES[w];
  const P = [];
  for (let i = 0; i < 8; i++) P.push(await sb.createUser(`picker${i}@example.test`, 'test-password', `Picker ${i}`));
  const [a, b] = [await pin(), await pin()];
  // Three moments at a: "Nasi Lemak" twice (different case), "Teh tarik" once, and one still waiting (not counted).
  const m1 = await ok('save_moment', { place_id: a.id, dish: 'Nasi Lemak', body: say('nasi lemak') }, P[1]);
  const m2 = await ok('save_moment', { place_id: a.id, dish: 'nasi lemak ', body: say('rice') }, P[2]);
  const m3 = await ok('save_moment', { place_id: a.id, dish: 'Teh tarik', body: say('teh tarik') }, P[3]);
  await ok('save_moment', { place_id: a.id, dish: 'Teh tarik', body: say('tea') }, P[4]);
  await sb.db.query("update posts set review = 'live', hidden = false where id = any($1)", [[m1.id, m2.id, m3.id]]);
  await ok('cast_vote', { place_id: a.id, claim: 'certified', active: true }, P[5]);
  await ok('set_worth', { place_id: a.id, level: 2 }, P[6]);
  const nope = await ok('set_worth', { place_id: a.id, level: -1 }, P[7]);
  assert.deepEqual([nope.worth.one, nope.worth.two, nope.myWorth], [0, 1, -1], '"Not for me" is not a public count');
  await ok('add_photo', { place_id: a.id, image }, P[1]);

  const info = await ok('pick_info', { ids: [a.id, b.id, 999999] });
  assert.deepEqual(Object.keys(info).sort(), [String(a.id), String(b.id)].sort());
  const x = info[a.id];
  assert.equal(x.topDish.n, 2);
  assert.match(x.topDish.name, /^nasi lemak$/i);
  assert.match(x.photo, /^\/img\/photo\/\d+\.jpg$/);
  assert.ok(x.confirmers >= 1);
  assert.equal(x.nope, 1);
  assert.ok(Date.now() - new Date(x.checkedAt).getTime() < 60000);
  assert.equal(info[b.id].topDish, null);
  assert.equal(info[b.id].nope, 0);

  assert.equal((await bad('set_worth', { place_id: a.id, level: -2 }, P[7])).message, 'Invalid choice.');
  assert.match((await bad('pick_info', { ids: Array.from({ length: 31 }, (_, i) => i + 1) })).message, /at most 30/);
  assert.deepEqual(await ok('pick_info', { ids: { not: 'a list' } }), {});
});

test('Android testers: people say yes or no for their own sign-in email; only admins see the list', async () => {
  const t = await sb.createUser('android-fan@example.test', 'test-password', 'Android Fan');
  assert.equal((await bad('set_tester', { wants: true })).code, '42501');
  assert.deepEqual(await ok('my_tester', {}, t), { answered: false, wants: false, email: 'android-fan@example.test' });
  assert.equal((await ok('set_tester', { wants: true }, t)).wants, true);
  assert.equal((await ok('set_tester', { wants: false }, t)).answered, true);
  assert.ok(!(await ok('admin_testers', {}, admin)).some((x) => x.email === 'android-fan@example.test'), 'a no is not listed');
  await ok('set_tester', { wants: true }, t);
  assert.match((await bad('admin_testers', {}, t)).message, /Admins only/);
  const list = await ok('admin_testers', {}, admin);
  assert.deepEqual(list.filter((x) => x.email === 'android-fan@example.test').map((x) => x.name), ['Android Fan']);
  await ok('delete_my_account', {}, t);
  assert.equal((await sb.db.query('select count(*)::int as n from play_testers where user_id = $1', [t])).rows[0].n, 0);
});

test('profile: name, avatar, food profile; points, badges and "helped" come from what people did', async () => {
  const me = await sb.createUser('profile-me@example.test', 'test-password', 'Profile Person');
  const other = await sb.createUser('profile-other@example.test', 'test-password', 'Profile Friend');
  const base = { name: 'Aisyah Eats', avatar: '🍜', colour: 'mango', home: { label: 'Tampines', lat: 1.3526, lng: 103.9447 }, foods: ['ramen', 'satay'], strict: 'certified' };
  assert.equal((await bad('save_profile', base)).code, '42501');
  const fresh = await ok('my_profile', {}, me);
  assert.equal(fresh.stats.points, 0);
  assert.equal(fresh.avatar, null);
  const saved = await ok('save_profile', base, me);
  assert.deepEqual([saved.name, saved.avatar, saved.colour, saved.strict, saved.home.label], ['Aisyah Eats', '🍜', 'mango', 'certified', 'Tampines']);
  assert.deepEqual([...saved.foods].sort(), ['ramen', 'satay']);
  assert.ok(saved.memberSince);

  assert.equal((await bad('save_profile', { ...base, name: 'A' }, me)).hint, 'name');
  assert.match((await bad('save_profile', { ...base, avatar: '💩' }, me)).message, /not available/);
  assert.match((await bad('save_profile', { ...base, colour: 'neon' }, me)).message, /not available/);
  assert.match((await bad('save_profile', { ...base, foods: ['ramen', 'pork'] }, me)).message, /not available/);
  assert.equal((await bad('save_profile', { ...base, foods: ['ramen', 'satay', 'mee', 'thai', 'pizza', 'korean'] }, me)).hint, 'foods');
  assert.equal((await bad('save_profile', { ...base, home: { label: 'London', lat: 51.5, lng: -0.12 } }, me)).hint, 'home');
  await ok('admin_set_banned_words', { words: 'scam' }, admin);
  assert.equal((await bad('save_profile', { ...base, name: 'Total scam' }, me)).hint, 'name');
  await ok('admin_set_banned_words', { words: '' }, admin);

  // A pin (5), a confirmation on someone else's place (2), and another person's 👍 on my pin.
  const mine = await pin({ name: 'Profile Pin Diner' }, me);
  const theirs = await pin({ name: 'Profile Other Diner' }, other);
  await ok('cast_vote', { place_id: theirs.id, claim: 'certified', active: true }, me);
  await ok('set_worth', { place_id: mine.id, level: 2 }, other);
  const st = (await ok('my_profile', {}, me)).stats;
  assert.deepEqual([st.pins, st.confirms, st.helped, st.points], [1, 2, 1, 9], 'pinning also confirms its badge');
  const card = await ok('place_detail', { place_id: mine.id });
  assert.deepEqual(card.byAvatar, { avatar: '🍜', colour: 'mango' });
  assert.equal(card.by, 'Aisyah Eats');

  // Renaming changes the name on Food Moments too.
  await ok('save_moment', { place_id: theirs.id, dish: 'Satay', body: 'Smoky chicken satay with thick peanut sauce, ketupat on the side, and the stall uncle grills every stick to order while you wait.' }, me);
  await ok('save_profile', { ...base, name: 'Aisyah Makan' }, me);
  const pr = await ok('my_profile', {}, me);
  assert.equal(pr.blogger.penName, 'Aisyah Makan');
  assert.equal(pr.posts[0].penName, 'Aisyah Makan');
  assert.deepEqual(pr.posts[0].avatar, { avatar: '🍜', colour: 'mango' });
  // Clearing the home area works.
  assert.equal((await ok('save_profile', { ...base, home: null }, me)).home, null);
});

test('the pin photo: the outside photo with the most 👍 minus 👎, never a held one', async () => {
  const W = [];
  for (let i = 0; i < 4; i++) W.push(await sb.createUser(`cover${i}@example.test`, 'test-password', `Cover ${i}`));
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 7)]);
  const image = { data: `data:image/jpeg;base64,${jpeg.toString('base64')}`, width: 640, height: 480 };
  const p = await pin({ name: 'Cover Test Kitchen' });
  const cover = async () => (await ok('place_detail', { place_id: p.id })).place?.cover ?? (await ok('place_detail', { place_id: p.id })).cover;
  assert.equal(await cover(), null, 'no photo, no cover');
  const first = (await ok('add_photo', { place_id: p.id, image }, W[0])).photos[0];
  assert.equal(await cover(), first.src, 'the first photo shows at once');
  const second = (await ok('add_photo', { place_id: p.id, image }, W[1])).photos.find((x) => x.id !== first.id);
  assert.equal(await cover(), first.src, 'a tie keeps the older one');
  await ok('vote_photo', { photo_id: second.id, up: true }, W[2]);
  assert.equal(await cover(), second.src, 'more 👍 wins');
  const box = await ok('places_in_box', { s: p.lat - 0.01, w: p.lng - 0.01, n: p.lat + 0.01, e: p.lng + 0.01 });
  assert.equal(box.find((x) => x.id === p.id).cover, second.src, 'the map gets it too');
  await ok('vote_photo', { photo_id: second.id, up: false, reason: 'inappropriate' }, W[2]);
  await ok('vote_photo', { photo_id: second.id, up: false, reason: 'inappropriate' }, W[3]);
  assert.equal(await cover(), first.src, 'a held photo is never the cover');

  const key = 'Cover Test Mosque|1.3|103.8';
  assert.equal((await ok('pray_covers', {}))[key], undefined);
  const m = (await ok('add_photo', { pray_key: key, image }, W[0])).photos[0];
  assert.equal((await ok('pray_covers', {}))[key], m.src);
});

test('List photos: Food Moment photos with the writer\'s own stars; 👎 writers, held and waiting photos left out', async () => {
  const P = [];
  for (let i = 0; i < 4; i++) P.push(await sb.createUser(`snap${i}@example.test`, 'test-password', `Snap ${i}`));
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 5)]);
  const image = { data: `data:image/jpeg;base64,${jpeg.toString('base64')}`, width: 800, height: 800 };
  const p = await pin({ name: 'Snap Test Diner' });
  const say = (w) => Array.from({ length: 12 }, (_, i) => `${w}${i}`).join(' ');
  const posts = [];
  for (const [i, level] of [[0, 2], [1, 1], [2, -1], [3, null]]) {
    if (level !== null) await ok('set_worth', { place_id: p.id, level }, P[i]);
    posts.push(await ok('save_moment', { place_id: p.id, dish: `Dish ${i}`, body: say(`snap${i}w`), image }, P[i]));
  }
  assert.deepEqual(await ok('moment_photos', { ids: [p.id] }), [], 'waiting moments are not shown');
  for (const x of posts) await ok('admin_review_post', { post_id: x.id, approve: true }, admin);
  const got = await ok('moment_photos', { ids: [p.id] });
  const stars = Object.fromEntries(got.map((x) => [x.dish, x.stars]));
  assert.deepEqual(stars, { 'Dish 0': 5, 'Dish 1': 4, 'Dish 3': null }, '👎 writer left out');
  assert.match(got[0].src, /^\/img\/post\/\d+\.jpg$/);
  assert.equal(Number(got[0].placeRating), 3.7, 'place: 👍👍 5, 👍 4, 👎 2 → 3.7');
  await sb.db.query('update post_images set held = true where post_id = $1', [posts[0].id]);
  assert.ok(!(await ok('moment_photos', { ids: [p.id] })).some((x) => x.dish === 'Dish 0'), 'held photo left out');
  assert.match((await bad('moment_photos', { ids: Array.from({ length: 151 }, (_, i) => i + 1) })).message, /at most 150/);
});

const logoImg = (n = 3) => ({ data: `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, n)]).toString('base64')}`, width: 400, height: 400 });
const logoPeople = async (tag, n) => Promise.all(Array.from({ length: n }, (_, k) => sb.createUser(`logo-${tag}-${k}@example.test`, 'test-password', `Logo ${tag} ${k}`)));

test('shop logos: the first person adds it, only they (or the owner) change it, and the map gets it', async () => {
  const [a, b, boss] = await logoPeople('add', 3);
  const p = await pin({ name: 'Logo Test Cafe' });
  assert.equal((await bad('set_logo', { place_id: p.id, image: { data: 'data:image/jpeg;base64,AAAA', width: 1, height: 1 } }, a)).hint, 'image');
  const r = await ok('set_logo', { place_id: p.id, image: logoImg() }, a);
  assert.match(r.logo, new RegExp(`^/img/logo/${p.id}\\.jpg\\?v=\\d+$`));
  assert.deepEqual([r.logoMine, r.logoBy], [true, 'Logo add 0']);
  assert.ok((await ok('logo_image', { place_id: p.id })).data.length > 100);
  const seen = await ok('place_detail', { place_id: p.id }, b);
  assert.deepEqual([seen.logo, seen.logoMine, seen.logoFlagged], [r.logo, false, false]);
  const box = await ok('places_in_box', { s: p.lat - 0.01, w: p.lng - 0.01, n: p.lat + 0.01, e: p.lng + 0.01 });
  assert.equal(box.find((x) => x.id === p.id).logo, r.logo);
  // Someone else can only flag it.
  assert.equal((await bad('set_logo', { place_id: p.id, image: logoImg(4) }, b)).hint, 'taken');
  assert.equal((await bad('set_logo', { place_id: p.id, image: null }, b)).hint, 'taken');
  assert.match((await bad('flag_logo', { place_id: p.id, reason: 'wrong_shop' }, a)).message, /your own/);
  assert.equal((await bad('flag_logo', { place_id: p.id, reason: 'meh' }, b)).hint, 'reason');
  // The one who added it changes it; the confirmed owner can replace it.
  await ok('set_logo', { place_id: p.id, image: logoImg(5) }, a);
  await ok('submit_owner_claim', { place_id: p.id, note: 'I run this cafe every day of the week.', phone: '+65 9123 4567' }, boss);
  const claim = (await ok('admin_queue', {}, admin)).claims.find((c) => c.placeId === p.id);
  await ok('admin_decide_claim', { claim_id: claim.id, approve: true }, admin);
  const own = await ok('set_logo', { place_id: p.id, image: logoImg(6) }, boss);
  assert.equal(own.logoBy, 'the owner');
  assert.equal((await bad('set_logo', { place_id: p.id, image: null }, a)).hint, 'taken');
  assert.equal((await ok('set_logo', { place_id: p.id, image: null }, boss)).logo, null);
  assert.equal(await ok('logo_image', { place_id: p.id }), null);
});

test('shop logos: 2 "inappropriate" flags hide it for the admin, 3 flags remove it, an owner\'s logo is only held', async () => {
  const [a, f1, f2, f3, next] = await logoPeople('flag', 5);
  const p = await pin({ name: 'Flag Logo Cafe' });
  await ok('set_logo', { place_id: p.id, image: logoImg() }, a);
  assert.equal((await ok('flag_logo', { place_id: p.id, reason: 'inappropriate' }, f1)).logoFlagged, true);
  await ok('flag_logo', { place_id: p.id, reason: 'inappropriate' }, f2);
  assert.equal((await ok('place_detail', { place_id: p.id })).logo, null);
  assert.equal(await ok('logo_image', { place_id: p.id }), null);
  assert.ok(await bad('admin_logo', { place_id: p.id, keep: true }, f1));
  const held = (await ok('admin_photos', {}, admin)).logos.find((x) => x.placeId === p.id);
  assert.equal(held.reasons.inappropriate, 2);
  await ok('admin_logo', { place_id: p.id, keep: true }, admin);
  assert.ok((await ok('place_detail', { place_id: p.id })).logo);
  // Three "not this shop" flags remove it, and someone else can add the right one.
  for (const u of [f1, f2, f3]) await ok('flag_logo', { place_id: p.id, reason: 'wrong_shop' }, u);
  assert.equal((await ok('place_detail', { place_id: p.id })).logo, null);
  assert.ok((await ok('set_logo', { place_id: p.id, image: logoImg(7) }, next)).logo);
  // An owner's logo is held, not removed.
  const q = await pin({ name: 'Owner Logo Cafe' });
  await ok('submit_owner_claim', { place_id: q.id, note: 'I run this cafe every day of the week.', phone: '+65 9123 4567' }, next);
  const claim = (await ok('admin_queue', {}, admin)).claims.find((c) => c.placeId === q.id);
  await ok('admin_decide_claim', { claim_id: claim.id, approve: true }, admin);
  await ok('set_logo', { place_id: q.id, image: logoImg(8) }, next);
  for (const u of [f1, f2, f3]) await ok('flag_logo', { place_id: q.id, reason: 'not_logo' }, u);
  assert.equal((await ok('place_detail', { place_id: q.id })).logo, null);
  assert.ok((await ok('admin_photos', {}, admin)).logos.some((x) => x.placeId === q.id));
  await ok('admin_logo', { place_id: q.id, keep: false }, admin);
  assert.equal((await ok('admin_photos', {}, admin)).logos.some((x) => x.placeId === q.id), false);
});

test('chain logos: one logo shows on every branch, a branch logo wins, only the owner covers it', async () => {
  const { brandKey } = await import('../public/shared.js');
  const names = ['Kentucky Fried Chicken Management Pte Ltd', 'Subway @ Northpoint City', "Domino's Pizza Singapore", 'Maki-San', 'Restoran Al-Azhar Sdn Bhd', 'Old Chang Kee (Yishun)', 'Pte Ltd'];
  for (const n of names) {
    const { rows } = await sb.db.query('select public._brand_key($1) as k', [n]);
    assert.equal(rows[0].k, brandKey(n), n);
  }
  const [someone, boss] = await logoPeople('chain', 2);
  const a = await pin({ name: 'Chainy Burgers @ Tampines' });
  const b = await pin({ name: 'Chainy Burgers (Jurong)' });
  const other = await pin({ name: 'Not Chainy Cafe' });
  assert.ok(await bad('admin_brands', {}, someone));
  assert.ok(await bad('admin_brand_logo', { brand_key: 'chainy burgers', image: logoImg() }, someone));
  const list = await ok('admin_brands', {}, admin);
  assert.equal(list.find((x) => x.key === 'chainy burgers').branches, 2);
  assert.equal(await ok('admin_brand_logo', { brand_key: 'chainy burgers', image: logoImg(9) }, admin), 2);
  for (const x of [a, b]) {
    const d = await ok('place_detail', { place_id: x.id }, someone);
    assert.match(d.logo, new RegExp(`^/img/logo/${x.id}\\.jpg\\?v=\\d+$`));
    assert.deepEqual([d.logoBrand, d.logoBy, d.logoMine], [true, 'HalalPinIt', false]);
    assert.ok((await ok('logo_image', { place_id: x.id })).data.length > 100);
  }
  assert.equal((await ok('place_detail', { place_id: other.id })).logo, null);
  // A new branch gets it too.
  const c = await pin({ name: 'Chainy Burgers - Bedok' });
  assert.equal((await ok('place_detail', { place_id: c.id })).logoBrand, true);
  // The community cannot cover or flag a chain logo; the owner can put their own on top.
  assert.equal((await bad('set_logo', { place_id: a.id, image: logoImg(2) }, someone)).hint, 'brand');
  assert.equal((await bad('flag_logo', { place_id: a.id, reason: 'wrong_shop' }, someone)).hint, 'brand');
  await ok('submit_owner_claim', { place_id: a.id, note: 'I run this burger branch every day.', phone: '+65 9123 4567' }, boss);
  const claim = (await ok('admin_queue', {}, admin)).claims.find((x) => x.placeId === a.id);
  await ok('admin_decide_claim', { claim_id: claim.id, approve: true }, admin);
  const own = await ok('set_logo', { place_id: a.id, image: logoImg(11) }, boss);
  assert.deepEqual([own.logoBrand, own.logoBy], [undefined, 'the owner']);
  // Removing the chain logo brings back the name sign on the others.
  assert.equal(await ok('admin_brand_logo', { brand_key: 'chainy burgers', image: null }, admin), 0);
  assert.equal((await ok('place_detail', { place_id: b.id })).logo, null);
  assert.ok((await ok('place_detail', { place_id: a.id })).logo);
});
