// The search-engine pages: right content, meta tags, structured data, and user text always escaped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeHtml, postHtml, bloggerHtml, areaHtml, sitemapXml, ratingOf } from '../netlify/lib/render.mjs';
import { navLinks } from '../public/shared.js';

const origin = 'https://halal.example';
const evil = '</script><img src=x onerror=alert(1)>';
const place = {
  id: 7, slug: 'nasi-corner-7', name: `Nasi Corner ${evil}`, type: 'restaurant', lat: 1.3, lng: 103.85,
  address: '1 Road "A"', level: -1, unit: '#B1-02', note: evil, certified: true, certifiedConfirmed: true, certBody: 'MUIS',
  muslimOwned: true, muslimConfirmed: false, ownerConfirmed: false, votes: { certified: 6, muslim_owned: 3 }, worth: { one: 4, two: 9 }
};
const post = { id: 3, slug: 'great-soup-3', title: `Great soup ${evil}`, excerpt: 'Hot.', penName: 'Pen <One>', placeId: 7,
  placeName: place.name, placeSlug: place.slug, createdAt: '2026-11-30T10:00:00Z', body: `First para ${evil}\nline two\n\nSecond para` };
const blogger = { penName: 'Pen <One>', bio: `Bio ${evil}`, site: 'https://blog.example/"x"' };

const noRawUserHtml = (html) => {
  assert.doesNotMatch(html, /<img src=x/);
  // The only </script> tags are the ones closing our own JSON-LD blocks.
  assert.equal(html.split('</script>').length - 1, (html.match(/<script type="application\/ld\+json">/g) || []).length);
};
const jsonLd = (html) => JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1]);

test('place page: title, badges, level, worth, nav links, structured data', () => {
  const html = placeHtml({ place, posts: [post] }, origin);
  noRawUserHtml(html);
  assert.match(html, /<title>Nasi Corner &lt;\/script&gt;.*Halal certified by MUIS, Muslim-owned · ★4\.7 \| HalalPinIt<\/title>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/halal.example\/food\/nasi-corner-7">/);
  assert.match(html, /Halal certified by MUIS <small>Confirmed<\/small>/);
  assert.match(html, /Muslim-owned <small>Not confirmed yet<\/small>/);
  assert.match(html, /Basement 1, unit #B1-02/);
  assert.match(html, /👍 4 would come back · 👍👍 9 say must try/);
  assert.match(html, /href="\/blog\/great-soup-3"/);
  assert.match(html, /waze\.com\/ul\?ll=1\.3,103\.85&amp;navigate=yes/);
  const data = jsonLd(html);
  assert.deepEqual([data['@type'], data.name, data.servesCuisine, data.geo.latitude], ['Restaurant', place.name, ['Halal', 'Restaurant'], 1.3]);
});

test('post page: paragraphs, author, link to the blogger site, structured data', () => {
  const html = postHtml({ post, blogger, place, more: [] }, origin);
  noRawUserHtml(html);
  assert.match(html, /<p>First para &lt;\/script&gt;&lt;img src=x onerror=alert\(1\)&gt;<br>line two<\/p>\n<p>Second para<\/p>/);
  assert.match(html, /href="\/b\/Pen%20%3COne%3E">Pen &lt;One&gt;<\/a>/);
  assert.match(html, /href="https:\/\/blog.example\/&quot;x&quot;" rel="noopener nofollow ugc"/);
  assert.match(html, /href="\/#\/report\/3" rel="nofollow">⚑ Report this post/);
  assert.match(html, /<meta property="og:type" content="article">/);
  const data = jsonLd(html);
  assert.deepEqual([data['@type'], data.headline, data.author.name, data.about.name], ['BlogPosting', post.title, 'Pen <One>', place.name]);
});

test('post page still works when its place has gone', () => {
  const html = postHtml({ post, blogger, place: null, more: [post] }, origin);
  assert.match(html, /no longer on the map/);
  assert.match(html, /More from Pen &lt;One&gt;/);
});

test('blogger page and sitemap', () => {
  const html = bloggerHtml({ ...blogger, posts: [post] }, origin);
  noRawUserHtml(html);
  assert.match(html, /<h1>Pen &lt;One&gt;<\/h1>/);
  const xml = sitemapXml({ places: [{ slug: 'a-1', at: '2026-11-01T00:00:00Z' }], posts: [{ slug: 'b-2', at: '2026-11-02T00:00:00Z' }], bloggers: [{ pen: 'Pen & Co' }] }, origin);
  assert.match(xml, /<loc>https:\/\/halal.example\/food\/a-1<\/loc><lastmod>2026-11-01<\/lastmod>/);
  assert.match(xml, /<loc>https:\/\/halal.example\/b\/Pen%20%26%20Co<\/loc>/);
});

test('navigation links for each app', () => {
  const l = navLinks({ lat: 1.5, lng: 103.5, name: 'A & B' });
  assert.equal(l.google, 'https://www.google.com/maps/dir/?api=1&destination=1.5,103.5');
  assert.equal(l.apple, 'https://maps.apple.com/?daddr=1.5,103.5&q=A%20%26%20B');
  assert.equal(l.other, 'geo:1.5,103.5?q=1.5,103.5(A%20%26%20B)');
});

test('a place in a shopping mall shows the mall name', async () => {
  const { mallOf, mallCodes } = await import('../public/shared.js');
  assert.equal(mallOf('1 Woodlands Square #07-03 Causeway Point 738099'), 'Causeway Point');
  assert.equal(mallOf('Singapore 038983'), 'Suntec City');
  assert.equal(mallOf('Blk 123 Some Road 560123'), '');
  assert.equal(mallOf(''), '');
  assert.deepEqual(mallCodes('ngee ann'), ['238872', '238873']);
  assert.deepEqual(mallCodes('ab'), []);
});

test('the place page names the mall', () => {
  const html = placeHtml({ place: { ...place, address: '1 HarbourFront Walk #B2-K18 Vivo City 098585' }, posts: [] }, origin);
  assert.match(html, /🛍️ VivoCity/);
  assert.doesNotMatch(placeHtml({ place, posts: [] }, origin), /🛍️/);
});

test('both Northpoint City wings are malls', async () => {
  const { mallOf, mallCodes } = await import('../public/shared.js');
  assert.equal(mallOf('1 Northpoint Drive #B2-144 Northpoint City 768019'), 'Northpoint City South Wing');
  assert.deepEqual(mallCodes('northpoint').sort(), ['768019', '769098']);
});

test('both Jurong Point postal codes are Jurong Point', async () => {
  const { mallOf, mallCodes } = await import('../public/shared.js');
  assert.equal(mallOf('63 Jurong West Central 3 #01-28 Jurong Point 648331'), 'Jurong Point');
  assert.equal(mallOf('1 Jurong West Central 2 #B1-42 Jurong Point 648886'), 'Jurong Point');
  assert.deepEqual(mallCodes('jurong point').sort(), ['648331', '648886']);
});

test('MRT stations show like malls, with a train icon', async () => {
  const { spotOf, spotCodes } = await import('../public/shared.js');
  assert.deepEqual(spotOf('20 Tampines Central 1 #01-03 Tampines MRT Station 529538'), { icon: '🚇', name: 'Tampines MRT' });
  assert.deepEqual(spotOf('15 Tampines Central 1 #B1-07 Tampines MRT Station (DT32) 529544'), { icon: '🚇', name: 'Tampines MRT' });
  assert.deepEqual(spotOf('1 Woodlands Square Causeway Point 738099'), { icon: '🛍️', name: 'Causeway Point' });
  assert.equal(spotOf('238 Thomson Road Novena Square 307683'), null);
  assert.deepEqual(spotCodes('tampines').map((x) => x.name), ['Tampines Mall', 'Tampines 1', 'Tampines MRT', 'Tampines MRT']);
  const html = placeHtml({ place: { ...place, address: '30 Woodlands Avenue 2 #01-22 Woodlands MRT Station 738343' }, posts: [] }, origin);
  assert.match(html, /🚇 Woodlands MRT/);
});

test('malls are found by other names, ignoring spaces', async () => {
  const { spotCodes } = await import('../public/shared.js');
  for (const q of ['ang mo kio hub', 'angmokio hub', 'AMK Hub', 'amkhub']) assert.deepEqual(spotCodes(q).map((x) => x.name), ['AMK Hub'], q);
  assert.deepEqual(spotCodes('vivo city').map((x) => x.name), ['VivoCity']);
  assert.deepEqual(spotCodes('north point').map((x) => x.name).sort(), ['Northpoint City', 'Northpoint City South Wing']);
});

test('towns: full names, short forms, and nothing for random letters', async () => {
  const { townsFor, spotCodes } = await import('../public/shared.js');
  for (const q of ['WDL', 'wdl', 'woodlands', 'Wood lands']) assert.deepEqual(townsFor(q).towns.map((x) => x.name), ['Woodlands'], q);
  assert.equal(townsFor('WDL').exact.name, 'Woodlands');
  assert.equal(townsFor('woodlands').exact, null);
  assert.deepEqual(townsFor('AMK').towns.map((x) => x.name), ['Ang Mo Kio']);
  assert.deepEqual(spotCodes('AMK').map((x) => x.name), ['AMK Hub']);
  assert.deepEqual(townsFor('Yishun').towns.map((x) => x.name), ['Yishun']);
  assert.deepEqual(townsFor('ab').towns, []);
});

test('Malaysian malls: by distance or by name nearby, and found in search with their town', async () => {
  const { spotOf, spotCodes } = await import('../public/shared.js');
  const { MALLS_MY } = await import('../public/malls-my.js');
  const mv = MALLS_MY.find((m) => m[0] === 'Mid Valley Megamall');
  assert.ok(mv, 'Mid Valley Megamall has a map position');
  const at = { lat: mv[3], lng: mv[4] };
  const north = (m) => ({ lat: at.lat + m / 111320, lng: at.lng });
  assert.equal(spotOf({ ...north(50), address: 'Lingkaran Syed Putra, 59200 Kuala Lumpur' })?.name, 'Mid Valley Megamall');
  assert.equal(spotOf({ ...north(2000), address: 'Jalan Klang Lama, 58000 Kuala Lumpur' }), null);
  const pav = MALLS_MY.find((m) => m[0] === 'Pavilion Kuala Lumpur');
  assert.equal(spotOf({ lat: pav[3] + 0.003, lng: pav[4], address: 'Lot 6.24, Pavilion Kuala Lumpur, 168 Jln Bukit Bintang, 55100 KL' })?.name, 'Pavilion Kuala Lumpur');
  const mid = spotCodes('mid valley').map((x) => `${x.name} (${x.town})`);
  assert.ok(mid.includes('Mid Valley Megamall (Kuala Lumpur)'), mid.join());
  assert.ok(mid.includes('The Mall, Mid Valley Southkey (Johor Bahru)'), mid.join());
  // Singapore is unchanged: postal codes still decide.
  assert.equal(spotOf({ lat: 1.436, lng: 103.786, address: '1 Woodlands Square Causeway Point 738099' })?.name, 'Causeway Point');
  assert.equal(spotOf({ lat: 1.30, lng: 103.85, address: 'Somewhere in Singapore' }), null);
});

test('Singapore place pages link to MUIS; Malaysian ones do not', () => {
  const sg = placeHtml({ place: { ...place, address: '1 HarbourFront Walk #B2-K18 Vivo City 098585' }, posts: [] }, origin);
  assert.match(sg, /href="https:\/\/halal\.muis\.gov\.sg\/halal\/establishments"/);
  const my = placeHtml({ place: { ...place, lat: 1.5, lng: 103.76, address: 'Jalan Seladang, 80250 Johor Bahru' }, posts: [] }, origin);
  assert.doesNotMatch(my, /halal\.muis\.gov\.sg/);
});

test('area pages: places listed with links, breadcrumbs, empty areas kept out of search', async () => {
  const { areaHtml, areaIndexHtml } = await import('../netlify/lib/render.mjs');
  const { areaBySlug, inArea } = await import('../public/shared.js');
  const { areaPlaces } = await import('../netlify/functions/pages.mjs');
  const hub = areaBySlug('amk-hub');
  const inHub = { ...place, slug: 'kubis-828', name: 'Kubis <b>', lat: 1.3693, lng: 103.8483, address: '53 Ang Mo Kio Avenue 3 #03-12 Amk Hub 569933', status: 'confirmed' };
  const outside = { ...inHub, slug: 'other-1', name: 'Other', address: '1 Ang Mo Kio Street 1 560001' };
  assert.ok(inArea(inHub, hub) && !inArea(outside, hub));
  // A Singapore mall: found by postal code, then neighbours with the same code only.
  const calls = [];
  const fake = async (fn, args) => { calls.push(fn); return fn === 'search_places' ? [inHub] : [inHub, outside]; };
  assert.deepEqual((await areaPlaces(hub, fake)).map((p) => p.slug), ['kubis-828']);
  assert.deepEqual(calls, ['search_places', 'places_near']);

  const html = areaHtml({ area: hub, places: [inHub] }, origin);
  noRawUserHtml(html);
  assert.match(html, /<title>Halal food at AMK Hub, Singapore \| HalalPinIt<\/title>/);
  assert.match(html, /href="\/food\/kubis-828"/);
  assert.match(html, /<a href="\/halal">Areas<\/a> › <a href="\/halal\/ang-mo-kio">Ang Mo Kio<\/a> › <span>AMK Hub<\/span>/);
  assert.doesNotMatch(html, /noindex/);
  assert.match(areaHtml({ area: hub, places: [] }, origin), /<meta name="robots" content="noindex">/);
  // A town page links on to the malls inside it.
  assert.match(areaHtml({ area: areaBySlug('ang-mo-kio'), places: [inHub] }, origin), /href="\/halal\/amk-hub"/);

  const index = areaIndexHtml(origin);
  for (const slug of ['woodlands', 'amk-hub', 'woodlands-mrt', 'mid-valley-megamall']) assert.match(index, new RegExp(`href="/halal/${slug}"`));
});

test('place pages have a breadcrumb up to their town and mall', () => {
  const html = placeHtml({ place: { ...place, lat: 1.3693, lng: 103.8483, address: '53 Ang Mo Kio Avenue 3 #03-12 Amk Hub 569933' }, posts: [] }, origin);
  assert.match(html, /<a href="\/">HalalPinIt<\/a> › <a href="\/halal\/ang-mo-kio">Ang Mo Kio<\/a> › <a href="\/halal\/amk-hub">AMK Hub<\/a>/);
  assert.match(html, /"@type":"BreadcrumbList"/);
  assert.match(html, /og:image" content="https:\/\/halal.example\/icon-512.png"/);
  assert.match(html, /href="\/halal">Browse by area/);
});

test('sitemap: area pages, with Malaysian malls only once they have places', () => {
  const xml = sitemapXml({ places: [], posts: [], bloggers: [] }, origin, ['mid-valley-megamall']);
  for (const p of ['/halal', '/halal/woodlands', '/halal/amk-hub', '/halal/woodlands-mrt', '/halal/mid-valley-megamall']) assert.ok(xml.includes(`<loc>${origin}${p}</loc>`), p);
  assert.ok(!xml.includes('/halal/pavilion-kuala-lumpur<'));
});

test('IndexNow only announces real place and post pages', async () => {
  const { pageToAnnounce } = await import('../netlify/functions/indexnow.mjs');
  const fake = async (fn, { slug }) => (slug === 'real-1' ? { ok: true } : null);
  assert.equal(await pageToAnnounce('/food/real-1', fake), '/food/real-1');
  assert.equal(await pageToAnnounce('/blog/real-1', fake), '/blog/real-1');
  assert.equal(await pageToAnnounce('/food/missing-2', fake), null);
  assert.equal(await pageToAnnounce('https://evil.example/food/real-1', fake), null);
  assert.equal(await pageToAnnounce('/admin', fake), null);
});

test('place page: Food Moments shown whole and escaped, older blog posts below as links', () => {
  const moment = { id: 9, kind: 'moment', slug: 'katsu-9', title: `Katsu ${evil}`, body: `Crispy and tender ${evil}`, penName: 'Aisyah <b>',
    createdAt: '2026-12-18T10:00:00Z', image: { src: '/img/post/9.jpg', w: 800, h: 600 } };
  const html = placeHtml({ place, posts: [moment, post] }, origin);
  noRawUserHtml(html);
  assert.match(html, /<h2>Food Moments<\/h2>\n<div class="moment" id="moment-9"><img src="\/img\/post\/9\.jpg"/);
  assert.match(html, /Crispy and tender &lt;\/script&gt;/);
  assert.match(html, /by Aisyah &lt;b&gt;/);
  assert.match(html, /<h2>Older blog posts<\/h2>\n<a class="card" href="\/blog\/great-soup-3"/);
  assert.match(html, /<meta name="description" content="[^"]*1 Food Moment\./);
  assert.match(placeHtml({ place, posts: [] }, origin), /No Food Moments yet/);
});

test('place page says what kind of place it is: the community first, else what the place tells us', () => {
  assert.match(placeHtml({ place: { ...place, kindTop: 'hawker', kinds: { hawker: 2 } }, posts: [] }, origin), /<p class="kicker">🍜 Hawker \/ Food Court<\/p>/);
  assert.match(placeHtml({ place, posts: [] }, origin), /kicker">🍽️ Restaurant/, 'from its type before anyone answers');
  assert.match(placeHtml({ place: { ...place, address: '1 Northpoint Drive, Singapore 768019' }, posts: [] }, origin), /kicker">🛍️ Shopping Mall \/ Centre · 🍽️ Restaurant</);
  assert.match(placeHtml({ place: { ...place, kinds: { cafe: 2, mall: 3, hotel: 1, mrt: 1 } }, posts: [] }, origin), /kicker">🛍️ Shopping Mall \/ Centre · ☕ Cafe · 🚇 MRT \/ Bus Interchange</);
  assert.match(placeHtml({ place: { ...place, kindTop: 'castle' }, posts: [] }, origin), /kicker">🍽️ Restaurant/);
  assert.match(placeHtml({ place: { ...place, type: 'seafood' }, posts: [] }, origin), /kicker">🦐 Seafood</);
});

const allLd = (html) => [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map((m) => JSON.parse(m[1]));

test('place page for Google: honest rating, Food Moments as reviews, halal facts, quick answers, geo', () => {
  // The rating counts 👎 too, and needs 3 answers.
  assert.equal(ratingOf({ worth: { one: 1, two: 1 } }, { nope: 0 }), null);
  assert.deepEqual(ratingOf({ worth: { one: 1, two: 2 } }, { nope: 1 }), { value: 4, n: 4 });
  const moment = { id: 11, kind: 'moment', title: `Nasi lemak ${evil}`, body: `Sambal was great ${evil}`, penName: 'Pen <One>', createdAt: '2026-12-01T10:00:00Z', image: { src: '/img/post/11.jpg', w: 800, h: 600 } };
  const info = { nope: 1, confirmers: 6, checkedAt: new Date().toISOString(), topDish: { name: 'Nasi lemak', n: 3 } };
  const html = placeHtml({ place: { ...place, address: '1 Road "A" Singapore 123456', worth: { one: 1, two: 2 } }, posts: [moment], info }, origin);
  noRawUserHtml(html);
  const [r, faq] = allLd(html);
  assert.deepEqual(r.aggregateRating, { '@type': 'AggregateRating', ratingValue: 4, ratingCount: 4, bestRating: 5, worstRating: 1 });
  assert.match(html, /★ 4 out of 5 · from 4 diners/);
  assert.equal(r.review.length, 1);
  assert.deepEqual([r.review[0]['@type'], r.review[0].author.name, r.review[0].datePublished, r.review[0].image], ['Review', 'Pen <One>', '2026-12-01', 'https://halal.example/img/post/11.jpg']);
  assert.match(html, /id="moment-11"/);
  assert.ok(r.amenityFeature.some((x) => x.name === 'Halal certified by MUIS'));
  assert.ok(r.amenityFeature.some((x) => x.name === 'Halal status confirmed by 6 diners'));
  assert.deepEqual([r.address.postalCode, r.address.addressCountry], ['123456', 'SG']);
  assert.equal(r.image, 'https://halal.example/img/post/11.jpg');
  assert.equal(faq['@type'], 'FAQPage');
  const q = faq.mainEntity.find((x) => x.name.startsWith('Is Nasi Corner') && x.name.endsWith('halal?'));
  assert.match(q.acceptedAnswer.text, /^Yes: MUIS certified, Muslim-owned · confirmed by 6 · last checked today\.$/);
  assert.ok(faq.mainEntity.some((x) => /order at/.test(x.name) && x.acceptedAnswer.text === 'Nasi lemak (3).'));
  assert.match(html, /<h2>Quick answers<\/h2>/);
  assert.match(html, /<meta name="geo.position" content="1.3;103.85">/);
  assert.match(html, /<meta name="geo.region" content="SG">/);

  // Johor Bahru is Malaysia; with under 3 answers there is no rating at all.
  const jb = placeHtml({ place: { ...place, lat: 1.462, lng: 103.764, address: 'Jalan Wong Ah Fook, 80000 Johor Bahru', worth: { one: 1, two: 0 } }, posts: [] }, origin);
  const jr = allLd(jb)[0];
  assert.deepEqual([jr.address.addressCountry, jr.address.postalCode, jr.aggregateRating, jr.review], ['MY', '80000', undefined, undefined]);
  assert.doesNotMatch(jb, /out of 5/);
  assert.match(jb, /<meta name="geo.region" content="MY">/);
});

test('a place page with opening hours: the week in words, a quick answer, and for Google', () => {
  const day = [['10:00', '22:00']];
  const hours = { mon: day, tue: day, wed: day, thu: day, fri: [['10:00', '13:00'], ['14:30', '01:00']], sat: [['00:00', '24:00']], sun: [] };
  const html = placeHtml({ place: { ...place, hours }, posts: [] }, origin);
  assert.match(html, /<dt>Monday to Thursday<\/dt><dd>10 am to 10 pm<\/dd><dt>Friday<\/dt><dd>10 am to 1 pm, 2:30 pm to 1 am<\/dd><dt>Saturday<\/dt><dd>Open 24 hours<\/dd><dt>Sunday<\/dt><dd>Closed<\/dd>/);
  assert.match(html, /<h3>When is Nasi Corner .* open\?<\/h3>/);
  const spec = jsonLd(html).openingHoursSpecification;
  assert.equal(spec.length, 7);
  assert.deepEqual(spec[0], { '@type': 'OpeningHoursSpecification', dayOfWeek: 'https://schema.org/Monday', opens: '10:00', closes: '22:00' });
  assert.deepEqual([spec[6].opens, spec[6].closes], ['00:00', '23:59']);
  assert.doesNotMatch(placeHtml({ place, posts: [] }, origin), /Opening hours|openingHours/);
});

const friendly = { ...place, name: 'Pub Grub', slug: 'pub-grub-8', certified: false, certifiedConfirmed: false, certBody: '', muslimOwned: false, muslimFriendly: true, friendlyConfirmed: true, votes: { muslim_friendly: 5 } };
test('a Muslim-friendly page warns about the alcohol and never says it is simply halal', () => {
  const html = placeHtml({ place: friendly, posts: [] }, origin);
  assert.match(html, /<p class="waswas">🍷 Halal meat, but alcohol is sold here\. If you are waswas \(in doubt\), do not eat here\.<\/p>/);
  assert.match(html, /<title>Pub Grub: Muslim-friendly \(alcohol sold\)/);
  assert.match(html, /<h3>Is Pub Grub halal\?<\/h3><p>The meat is halal, but alcohol is sold there/);
  assert.doesNotMatch(html, /class="muis"|is a halal/);
  assert.deepEqual(jsonLd(html).servesCuisine, ['Restaurant']);
});
test('a Muslim-friendly page with no alcohol has the softer note and never mentions alcohol', () => {
  const dry = { ...friendly, sellsAlcohol: false };
  const html = placeHtml({ place: dry, posts: [] }, origin);
  assert.match(html, /<p class="soft-note">Muslim-friendly food\. Not halal certified/);
  assert.match(html, /<title>Pub Grub: Muslim-friendly (·|\|)/);
  assert.match(html, /<h3>Is Pub Grub halal\?<\/h3><p>The food is Muslim-friendly/);
  assert.doesNotMatch(html, /alcohol|waswas|🍷|is a halal/);
  const area = { kind: 'mall', slug: 'x-mall', name: 'X Mall', icon: '🏬' };
  assert.doesNotMatch(areaHtml({ area, places: [place, dry] }, origin), /alcohol|waswas/);
});
test('an area page lists Muslim-friendly places apart and does not count them as halal places', () => {
  const area = { kind: 'mall', slug: 'x-mall', name: 'X Mall', icon: '🏬' };
  const html = areaHtml({ area, places: [place, friendly] }, origin);
  assert.match(html, /1 halal place pinned by the community/);
  assert.match(html, /<h2>Muslim-friendly<\/h2>[\s\S]*alcohol is sold there[\s\S]*Pub Grub[\s\S]*\(alcohol sold\)/);
  assert.equal(jsonLd(html).numberOfItems, 1);
  assert.match(areaHtml({ area, places: [friendly] }, origin), /noindex/);
});
