// Branches of one chain in one country share photos, Food Moments and thumbs; halal status stays each branch's own.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createLocalSupabase } from '../scripts/local-supabase.mjs';
import { inSingapore, brandKey, matchLogos } from '../public/shared.js';

let sb, admin, n = 0;
const U = [];
before(async () => {
  sb = await createLocalSupabase({ log: () => {} });
  for (let i = 0; i < 8; i++) U.push(await sb.createUser(`c${i}@example.test`, 'test-password', `Chain ${i}`));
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
const pin = (o, by = U[0]) => ok('create_place', { place: { name: `Spot ${++n}`, type: 'fastfood', lat: 1.3 + (++n % 9) * 0.01, lng: 103.75 + n * 0.0021, address: `${n} Test Road`, level: 1, unit: '',
  certified: true, certBody: 'MUIS', muslimOwned: false, note: '', dineIn: true, confident: true, ...o } }, by);
const jb = { lat: 1.4927, lng: 103.7414, address: 'Jalan Wong Ah Fook, 80000 Johor Bahru', certBody: 'JAKIM' };
const detail = (p, uid) => ok('place_detail', { place_id: p.id }, uid);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 7), Buffer.from([0xff, 0xd9])]).toString('base64');
const image = { data: `data:image/jpeg;base64,${JPG}`, width: 400, height: 300 };
const chainOf = async (p) => (await sb.db.query('select chain_key, chain_by, country from places where id = $1', [p.id])).rows[0];

test('country in the database is the app\'s inSingapore()', async () => {
  const spots = [[1.4478, 103.7681, ''], [1.4627, 103.7640, ''], [1.4927, 103.7414, ''], [1.35, 103.99, ''], [1.42, 104.09, ''], [1.33, 103.6, ''], [1.27, 103.595, ''], [1.3, 103.58, ''],
    [3.14, 101.69, 'KL 50450'], [1.6, 103.7, 'Odd Road Singapore 730900'], [1.6, 103.7, 'No 1234567'], [1.14, 103.8, ''], [1.45, 103.82, ''], [1.44, 103.9, ''], [1.41, 103.9, '']];
  for (const [lat, lng, address] of spots) {
    const { rows } = await sb.db.query('select public._country($1, $2, $3) as c', [lat, lng, address]);
    assert.equal(rows[0].c, inSingapore({ lat, lng, address }) ? 'SG' : 'MY', JSON.stringify([lat, lng, address]));
  }
});

test('the chain comes from the name: other spellings join, everyday names do not', async () => {
  for (const [name, key] of [['KFC @ Jurong Point', 'kentucky fried chicken'], ['Kentucky Fried Chicken Management Pte Ltd', 'kentucky fried chicken'], ['Subway (Bedok)', 'subway'],
    ['Pepper Lunch Express', 'pepper lunch'], ['Chicken Rice', null], ['Halal Section', null], ['The Kiosk @ NUS', null], ['Yong Tau Foo', null], ['Ready To Eat Corner', null], ['5 Western', null],
    ['The Coffee Bean & Tea Leaf', brandKey('The Coffee Bean & Tea Leaf')], ['Burger King', 'burger king'], ['Pizza Hut', 'pizza hut'], ['Texas Chicken', 'texas chicken']]) {
    assert.equal((await sb.db.query('select public._chain_key($1) as k', [name])).rows[0].k, key, name);
  }
  const a = await pin({ name: 'Chicken Rice' }), b = await pin({ name: 'Chicken Rice' });
  await ok('set_worth', { place_id: a.id, level: 1 }, U[1]);
  assert.deepEqual([(await detail(b)).worth, (await detail(b)).chain], [{ one: 0, two: 0 }, null]);
});

test('thumbs add up over the branches of one country, one per person per branch', async () => {
  const a = await pin({ name: 'Thumby Burgers @ Jurong' }), b = await pin({ name: 'Thumby Burgers @ Woodlands' });
  const my = await pin({ name: 'Thumby Burgers', ...jb });
  await ok('set_worth', { place_id: a.id, level: 1 }, U[1]);
  await ok('set_worth', { place_id: b.id, level: 1 }, U[1]);
  await ok('set_worth', { place_id: a.id, level: 2 }, U[2]);
  await ok('set_worth', { place_id: a.id, level: -1 }, U[3]);
  await ok('set_worth', { place_id: my.id, level: 2 }, U[4]);
  const da = await detail(a, U[2]), db = await detail(b, U[2]), dm = await detail(my);
  assert.deepEqual(da.worth, { one: 2, two: 1 });
  assert.deepEqual(db.worth, da.worth);
  assert.deepEqual([da.worthHere, db.worthHere], [{ one: 1, two: 1 }, { one: 1, two: 0 }]);
  assert.deepEqual([da.myWorth, db.myWorth], [2, 0]);
  assert.deepEqual(da.chain, { key: 'thumby burgers', name: 'Thumby Burgers', branches: 2, country: 'SG' });
  assert.deepEqual([dm.worth, dm.chain], [{ one: 0, two: 1 }, null]);
  const info = await ok('pick_info', { ids: [a.id, b.id] });
  assert.deepEqual([info[b.id].nope, info[b.id].nopeHere, info[a.id].nopeHere], [1, 0, 1]);
});

test('halal votes and closed reports stay with the branch', async () => {
  const a = await pin({ name: 'Status Subs @ Jurong' }), b = await pin({ name: 'Status Subs @ Yishun' });
  for (const u of U.slice(1, 5)) await ok('cast_vote', { place_id: a.id, claim: 'certified' }, u);
  await ok('report_closed', { place_id: a.id, value: 1 }, U[5]);
  const da = await detail(a), db = await detail(b);
  assert.deepEqual([da.certifiedConfirmed, db.certifiedConfirmed], [true, false]);
  assert.deepEqual([da.closedNet, db.closedNet], [1, 0]);
  const info = await ok('pick_info', { ids: [a.id, b.id] });
  assert.deepEqual([info[a.id].confirmers, info[b.id].confirmers], [5, 1]);
  for (const u of U.slice(1, 6)) await ok('cast_vote', { place_id: b.id, claim: 'not_halal' }, u);
  assert.equal((await bad('place_detail', { place_id: b.id })).hint, 'gone');
  assert.equal((await detail(a)).status, 'confirmed');
});

test('outside photos: 3 for the chain, one per person, votes shared, tagged with their branch', async () => {
  const a = await pin({ name: 'Photo Fried @ Jurong' }), b = await pin({ name: 'Photo Fried @ Woodlands' }), my = await pin({ name: 'Photo Fried', ...jb });
  await ok('add_photo', { place_id: a.id, image }, U[1]);
  assert.match((await bad('add_photo', { place_id: b.id, image }, U[1])).message, /this chain/);
  await ok('add_photo', { place_id: b.id, image }, U[2]);
  await ok('add_photo', { place_id: b.id, image }, U[3]);
  assert.match((await bad('add_photo', { place_id: a.id, image }, U[4])).message, /chain already has 3/);
  const at = await ok('photos_for', { place_id: b.id }, U[4]);
  assert.equal(at.photos.length, 3);
  assert.equal(at.canAdd, false);
  assert.deepEqual(at.photos.map((x) => x.from?.id ?? null), [null, null, a.id]);
  assert.equal((await ok('photos_for', { place_id: my.id }, U[4])).photos.length, 0);
  assert.equal((await ok('photos_for', { place_id: my.id }, U[4])).canAdd, true);
  // A vote given at Woodlands on Jurong's photo comes back as Woodlands sees it, and shows at both.
  const mine = at.photos[2].id;
  const after = await ok('vote_photo', { photo_id: mine, up: true, at_place: b.id }, U[4]);
  assert.deepEqual(after.photos.find((x) => x.id === mine).from.name, 'Photo Fried @ Jurong');
  assert.equal((await ok('photos_for', { place_id: a.id })).photos.find((x) => x.id === mine).ups, 1);
  assert.equal((await detail(a)).cover, (await detail(b)).cover);
  assert.ok((await detail(a)).cover);
  assert.equal((await detail(my)).cover, null);
});

test('Food Moments show at every branch, its own first, with the branch they came from', async () => {
  const a = await pin({ name: 'Moment Grill @ Jurong' }), b = await pin({ name: 'Moment Grill @ Woodlands' }), my = await pin({ name: 'Moment Grill', ...jb });
  const words = (x) => `Moment ${x} was tasty and warm, with a big portion and a fair price for lunch today.`;
  const m1 = await ok('save_moment', { place_id: b.id, dish: 'Wings', body: words('one'), image }, U[1]);
  const m2 = await ok('save_moment', { place_id: a.id, dish: 'Wings', body: words('two'), image }, U[2]);
  await ok('admin_review_post', { post_id: m1.id, approve: true }, admin);
  await ok('admin_review_post', { post_id: m2.id, approve: true }, admin);
  const list = await ok('posts_for_place', { place_id: b.id });
  assert.deepEqual(list.map((x) => [x.id, x.from?.id ?? null]), [[m1.id, null], [m2.id, a.id]]);
  assert.equal((await ok('posts_for_place', { place_id: my.id })).length, 0);
  const pics = await ok('moment_photos', { ids: [b.id], chain: true });
  assert.deepEqual(pics.map((x) => [x.postId, x.from?.name ?? null]), [[m1.id, null], [m2.id, 'Moment Grill @ Jurong']]);
  assert.equal((await ok('moment_photos', { ids: [b.id] })).length, 1);
  const info = (await ok('pick_info', { ids: [b.id] }))[b.id];
  assert.deepEqual([info.topDish.n, info.topDishHere.n], [2, 1]);
});

test('pinning: by name, another chain, or not a branch', async () => {
  const a = await pin({ name: 'Pinny Tacos @ Jurong' });
  const [hit] = await ok('find_chains', { q: 'pinny tacos', lat: 1.35, lng: 103.8 });
  assert.deepEqual([hit.key, hit.branches, hit.exact, hit.country], ['pinny tacos', 1, true, 'SG']);
  assert.equal((await ok('find_chains', { q: 'pinny tacos', lat: jb.lat, lng: jb.lng })).length, 0);
  const auto = await pin({ name: 'Pinny Tacos (Bedok)' });
  assert.equal((await detail(auto)).chain.branches, 2);
  const [near] = await ok('find_chains', { q: 'Pinny Tacos Bugis', lat: 1.35, lng: 103.8 });
  assert.deepEqual([near.key, near.exact, near.near], ['pinny tacos', false, true]);
  await pin({ name: 'Kentucky Fried Chicken Management Pte Ltd' });
  const [kfc] = await ok('find_chains', { q: 'KFC Beach Road', lat: 1.35, lng: 103.8 });
  assert.deepEqual([kfc.name, kfc.exact, kfc.near], ['KFC', false, true]);
  const chosen = await pin({ name: 'Pinny Tacos Bugis', chain: 'pinny tacos' });
  assert.deepEqual(await chainOf(chosen), { chain_key: 'pinny tacos', chain_by: 'people', country: 'SG' });
  const not = await pin({ name: 'Pinny Tacos', chain: null });
  assert.equal((await chainOf(not)).chain_key, null);
  assert.equal((await detail(a)).chain.branches, 3);
  assert.equal((await bad('create_place', { place: { name: 'Zed', type: 'cafe', lat: 1.31, lng: 103.9, address: '9 Zed Road', level: 1, certified: true, certBody: 'MUIS', dineIn: true, confident: true, chain: 'nobody knows' } }, U[0])).hint, 'chain');
  // A rename keeps a chain that people chose, and works out the others again.
  await ok('create_flag', { place_id: chosen.id, kind: 'name', after: { name: 'Something New' } }, admin);
  await ok('create_flag', { place_id: auto.id, kind: 'name', after: { name: 'Something New Too' } }, admin);
  assert.equal((await chainOf(chosen)).chain_key, 'pinny tacos');
  assert.equal((await chainOf(auto)).chain_key, 'something new too');
});

test('5 matching flags correct the chain and take its things along; 4 or the owner alone do not', async () => {
  const kebab = await pin({ name: 'Flaggy Kebabs @ Jurong' }), lost = await pin({ name: 'Flagy Kebab House' });
  await ok('set_worth', { place_id: lost.id, level: 2 }, U[6]);
  await ok('add_photo', { place_id: lost.id, image }, U[6]);
  await sb.db.query('update places set owner_id = $1 where id = $2', [U[7], lost.id]);
  const flag = { place_id: lost.id, kind: 'branch', after: { chain: 'flaggy kebabs' } };
  const open = await ok('create_flag', flag, U[7]);
  assert.equal(open.length, 1);
  assert.equal(open[0].after.chainName, 'Flaggy Kebabs');
  assert.equal((await detail(lost)).flagged, false); // says nothing about halal
  for (const u of U.slice(1, 4)) assert.equal((await ok('create_flag', flag, u)).length, 1); // the same correction joins the first flag
  assert.equal((await ok('place_flags', { place_id: lost.id }))[0].yes, 4);
  assert.equal((await chainOf(lost)).chain_key, 'flagy kebab house');
  assert.equal((await ok('create_flag', flag, U[4])).length, 0);
  assert.deepEqual(await chainOf(lost), { chain_key: 'flaggy kebabs', chain_by: 'people', country: 'SG' });
  assert.equal((await detail(kebab)).worth.two, 1);
  assert.equal((await ok('photos_for', { place_id: kebab.id })).photos.length, 1);
  // Not a branch, a new chain, and what is refused.
  assert.equal((await bad('create_flag', flag, U[1])).hint, 'chain');
  assert.equal((await bad('create_flag', { ...flag, after: { name: 'Chicken Rice' } }, U[1])).hint, 'chain');
  assert.equal((await bad('create_flag', { ...flag, after: {} }, U[1])).hint, 'chain');
  await ok('create_flag', { ...flag, after: { chain: null } }, admin);
  assert.equal((await chainOf(lost)).chain_key, null);
  assert.equal((await detail(kebab)).worth.two, 0);
  await ok('create_flag', { ...flag, after: { name: 'Brand New Chain' } }, admin);
  assert.equal((await chainOf(lost)).chain_key, 'brand new chain');
});

test('admin: not a chain, same as another, and back again', async () => {
  const a = await pin({ name: 'Ruley Wraps @ Jurong' }), b = await pin({ name: 'Ruley Wraps @ Bedok' }), c = await pin({ name: 'Ruleys Wrap Bar' });
  assert.ok(await bad('admin_chain_rule', { chain: 'ruley wraps', rule: 'none' }, U[1]));
  assert.ok(await bad('admin_chain_rules', {}, U[1]));
  await ok('admin_chain_rule', { chain: 'ruley wraps', rule: 'none' }, admin);
  assert.deepEqual([(await chainOf(a)).chain_key, (await detail(b)).chain], [null, null]);
  assert.ok((await ok('admin_chain_rules', {}, admin)).some((r) => r.key === 'ruley wraps' && r.kind === 'none'));
  await ok('admin_chain_rule', { chain: 'ruley wraps', rule: 'clear' }, admin);
  assert.equal((await detail(a)).chain.branches, 2);
  await ok('admin_chain_rule', { chain: 'ruleys wrap bar', rule: 'same', target: 'Ruley Wraps' }, admin);
  assert.equal((await detail(c)).chain.branches, 3);
  assert.equal((await bad('admin_chain_rule', { chain: 'ruley wraps', rule: 'same', target: 'Nope Nope' }, admin)).hint, 'target');
  assert.equal((await ok('admin_brands', {}, admin)).find((x) => x.key === 'ruley wraps').branches, 3);
});

test('guests can look up chains, but the inside functions and tables are closed', async () => {
  assert.ok(Array.isArray(await ok('find_chains', { q: 'kfc', lat: 1.3, lng: 103.8 })));
  for (const f of ['_branches', '_chain_key', '_chain_name', '_branch_tag', '_place_json_base']) {
    const { rows } = await sb.db.query("select has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute') as open from pg_proc p where p.proname = $1", [f]);
    assert.equal(rows[0].open, false, f);
  }
  await assert.rejects(sb.db.transaction(async (tx) => { await tx.exec('set local role authenticated'); await tx.query('select * from chain_rules'); }), /permission denied/);
});

test('logo files find their chain by the whole name only', () => {
  const chains = [{ key: 'old chang kee', name: 'Old Chang Kee' }, { key: 'kentucky fried chicken', name: 'KFC' }, { key: 'polar', name: 'Polar' }, { key: 'mcdonalds', name: "McDonald's" }];
  const got = matchLogos(['old-chang-kee.png', 'KFC.jpg', 'kentucky-fried-chicken.png', 'polar-puffs.png', 'mcdonalds.webp', 'x.png'], chains).map((m) => m.chain?.key || null);
  assert.deepEqual(got, ['old chang kee', 'kentucky fried chicken', null, null, 'mcdonalds', null]);
});
