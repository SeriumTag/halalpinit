// Turns place, post and blogger data into plain HTML pages that search engines can read.
import { kindText, TYPES, levelName, navLinks, badgeText, spotOf, MUIS_URL, inSingapore, AREAS, townOf, spotAreaOf, formatPost, plainPost, trustLine, dishText, postcodeIn, ratingOf, sellsAlcohol, friendlyNote, hoursLines, hoursLd } from '../../public/shared.js';
export { ratingOf };

const CONFIRM_AT = 5;

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** JSON for a <script> block: "<" is written as its unicode escape so text can never close the tag. */
const LT = String.fromCharCode(92) + 'u003c'; // the 6 characters backslash, u, 0, 0, 3, c
const SEPS = new RegExp(`[${String.fromCharCode(0x2028, 0x2029)}]`, 'g');
const ld = (o) => JSON.stringify(o).replace(/</g, LT).replace(SEPS, '');
const date = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const clip = (s, n) => { const t = String(s).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };

function page({ origin, path, title, description, type = 'website', jsonLd, body, noindex = false, image = null, geo = null }) {
  const url = origin + path;
  const blocks = [jsonLd].flat().filter(Boolean);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:site_name" content="HalalPinIt">
<meta property="og:type" content="${type}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(origin)}${image ? esc(image.src) : '/icon-512.png'}">${image ? `
<meta property="og:image:width" content="${image.w}">
<meta property="og:image:height" content="${image.h}">` : ''}
<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">${noindex ? '\n<meta name="robots" content="noindex">' : ''}
<meta name="theme-color" content="#0b7f52">${geo ? `
<meta name="geo.region" content="${esc(geo.region)}">
<meta name="geo.placename" content="${esc(geo.placename)}">
<meta name="geo.position" content="${geo.lat};${geo.lng}">
<meta name="ICBM" content="${geo.lat}, ${geo.lng}">` : ''}
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/page.css">
${blocks.map((o) => `<script type="application/ld+json">${ld(o)}</script>`).join('\n')}
</head>
<body>
<header class="bar"><a class="brand" href="/"><img src="/icon.svg" alt="" width="30" height="30">HalalPinIt</a><a class="btn" href="/">Open the map</a></header>
<main>
${body}
</main>
<footer>Pinned and confirmed by the community. <a href="/">Find halal food near you</a> · <a href="/halal">Browse by area</a> · <a href="/privacy">Privacy</a></footer>
</body>
</html>`;
}

function badges(p) {
  return `<div class="tags">${badgeText(p, CONFIRM_AT).map((b) =>
    `<span class="tag ${b.kind}">${esc(b.text)} <small>${esc(b.note)}</small></span>`).join('')}</div>`;
}

function goThere(p) {
  const l = navLinks(p);
  return `<div class="go"><a class="btn primary" href="/#/p/${p.id}">See on the map</a>
<a class="btn" href="${esc(l.google)}" rel="noopener">Google Maps</a><a class="btn" href="${esc(l.waze)}" rel="noopener">Waze</a><a class="btn" href="${esc(l.apple)}" rel="noopener">Apple Maps</a></div>`;
}

const postCard = (x, withPlace = true) => `<a class="card${x.image ? ' has-img' : ''}" href="/blog/${esc(x.slug)}">${x.image ? `<img src="${esc(x.image.src)}" alt="" width="72" height="72" loading="lazy">` : ''}<b>${esc(x.title)}</b>
<small>by ${esc(x.penName)}${withPlace ? ` · ${esc(x.placeName)}` : ''} · ${date(x.createdAt)}</small><span>${esc(clip(x.excerpt, 160))}</span></a>`;

/** A Food Moment, shown whole: one dish, a few words, an optional photo. */
const momentCard = (x) => `<div class="moment" id="moment-${Number(x.id) || 0}">${x.image ? `<img src="${esc(x.image.src)}" alt="${esc(x.title)}" width="${x.image.w}" height="${x.image.h}" loading="lazy">` : ''}<b>${esc(x.title)}</b>
<p>${esc(x.body || x.excerpt)}</p><small>by ${esc(x.penName)} · ${date(x.createdAt)} · <a href="/#/report/${x.id}" rel="nofollow">Report</a></small></div>`;

const countryOf = (p) => (inSingapore(p) ? 'SG' : 'MY');
/** Plain-words halal status, without emoji: for search engines and AI answers. */
const halalWords = (p, info) => trustLine(p, info).replace(/^[✅⚠️🍷\uFE0F\s]+/u, '');

function restaurantLd(p, origin, { info = {}, moments = [], rating = null, image = null } = {}) {
  const type = TYPES[p.type] || { label: 'Restaurant' };
  const area = spotOf(p)?.name || townOf(p)?.name;
  const pc = postcodeIn(p.address);
  const facts = [
    p.certified && { name: `Halal certified${p.certBody && p.certBody !== 'Other' ? ` by ${p.certBody}` : ''}`, value: true },
    p.muslimOwned && { name: 'Muslim-owned', value: true },
    p.muslimFriendly && { name: sellsAlcohol(p) ? 'Halal meat, alcohol sold (Muslim-friendly)' : 'Muslim-friendly food', value: true },
    info.confirmers && { name: `Halal status confirmed by ${info.confirmers} diners`, value: true }
  ].filter(Boolean).map((x) => ({ '@type': 'LocationFeatureSpecification', ...x }));
  return {
    '@context': 'https://schema.org', '@type': 'Restaurant', name: p.name, url: `${origin}/food/${p.slug}`,
    description: `${p.name} is a ${p.muslimFriendly ? '' : 'halal '}${type.label.toLowerCase()}${area ? ` at ${area}` : ''}. ${halalWords(p, info)}.${p.muslimFriendly ? ` ${friendlyNote(p).replace('🍷 ', '')}` : ''}`,
    servesCuisine: p.muslimFriendly ? [type.label] : ['Halal', type.label],
    keywords: [p.muslimFriendly ? 'Muslim-friendly' : 'halal', p.certified && `${p.certBody && p.certBody !== 'Other' ? `${p.certBody} ` : ''}certified`, p.muslimOwned && 'Muslim-owned', info.topDish?.name, area].filter(Boolean).join(', '),
    address: { '@type': 'PostalAddress', streetAddress: p.address, ...(area ? { addressLocality: area } : {}), ...(pc ? { postalCode: pc.code } : {}), addressCountry: countryOf(p) },
    geo: { '@type': 'GeoCoordinates', latitude: p.lat, longitude: p.lng },
    hasMap: navLinks(p).google,
    ...(image ? { image: origin + image } : {}),
    ...(p.hours ? { openingHoursSpecification: hoursLd(p.hours) } : {}),
    ...(facts.length ? { amenityFeature: facts } : {}),
    ...(rating ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: rating.value, ratingCount: rating.n, bestRating: 5, worstRating: 1 } } : {}),
    ...(moments.length ? { review: moments.map((x) => ({
      '@type': 'Review', name: x.title, reviewBody: x.body || x.excerpt, datePublished: String(x.createdAt).slice(0, 10),
      author: { '@type': 'Person', name: x.penName }, url: `${origin}/food/${p.slug}#moment-${Number(x.id) || 0}`,
      ...(x.image ? { image: origin + x.image.src } : {}) })) } : {})
  };
}

/** "Level 2, unit #02-14", or '' for a home-based seller. */
const floorOf = (p) => [levelName(p.level), p.unit && `unit ${p.unit}`].filter(Boolean).join(', ');

/** Short questions and answers, on the page and as FAQPage data: what people (and AI assistants) ask about a place. */
function quickAnswers(p, info, rating) {
  const where = [spotOf(p)?.name, floorOf(p), p.address].filter(Boolean).join(', ');
  const dish = dishText(info);
  const qa = [
    [`Is ${p.name} halal?`, p.flagged ? 'Someone has flagged it and it is being checked. Check again before you go.'
      : p.muslimFriendly && !sellsAlcohol(p) ? `The food is Muslim-friendly: the meat is halal. It is not halal certified and not Muslim-owned, so ask the shop if unsure. ${halalWords(p, info)}.`
      : p.muslimFriendly ? `The meat is halal, but alcohol is sold there, and it is not halal certified. If you are waswas (in doubt), do not eat there. ${halalWords(p, info)}.`
      : (p.certified && p.certifiedConfirmed) || (p.muslimOwned && p.muslimConfirmed) ? `Yes: ${halalWords(p, info)}.` : `${halalWords(p, info)}.`],
    [`Where is ${p.name}?`, `${where}.`],
    p.hours && [`When is ${p.name} open?`, `${hoursLines(p.hours).map(([d, t]) => `${d}: ${t}`).join('. ')}.`],
    dish && [`What do people order at ${p.name}?`, `${dish.replace(/^People order: /, '').replace(/^Tried here: /, 'Someone tried: ')}.`],
    rating && [`Is ${p.name} worth going to?`, `Diners rate it ${rating.value} out of 5 (from ${rating.n}). ${p.worth.two} say it is a must try.`]
  ].filter(Boolean);
  return {
    html: `<section class="qa"><h2>Quick answers</h2>${qa.map(([q, a]) => `<h3>${esc(q)}</h3><p>${esc(a)}</p>`).join('')}</section>`,
    ld: { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: qa.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) }
  };
}

/** "HalalPinIt › Ang Mo Kio › AMK Hub › Here": links back up to the area pages, as HTML and as structured data. */
function crumbs(trail, origin) {
  const all = [['HalalPinIt', '/'], ...trail];
  return {
    html: `<nav class="crumbs" aria-label="Breadcrumb">${all.map(([name, path], i) =>
      (i < all.length - 1 ? `<a href="${esc(path)}">${esc(name)}</a>` : `<span>${esc(name)}</span>`)).join(' › ')}</nav>`,
    ld: { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: all.map(([name, path], i) =>
      ({ '@type': 'ListItem', position: i + 1, name, item: origin + path })) }
  };
}
const areaLink = (a) => a && [a.name, `/halal/${a.slug}`];
const placeTrail = (p) => [areaLink(townOf(p)), areaLink(spotAreaOf(p))].filter(Boolean);

export function placeHtml({ place: p, posts, info = {} }, origin) {
  const moments = posts.filter((x) => x.kind === 'moment');
  const blogs = posts.filter((x) => x.kind !== 'moment');
  const type = TYPES[p.type] || { label: 'Restaurant', icon: '🍽️' };
  const halal = badgeText(p, CONFIRM_AT).map((b) => b.text).join(', ');
  const trail = crumbs([...placeTrail(p), [p.name, `/food/${p.slug}`]], origin);
  const rating = ratingOf(p, info);
  const cover = p.cover || info.photo || moments.find((x) => x.image)?.image.src || null;
  const qa = quickAnswers(p, info, rating);
  return page({
    origin, path: `/food/${p.slug}`,
    title: `${p.name}: ${halal}${rating ? ` · ★${rating.value}` : ''} | HalalPinIt`,
    geo: { region: countryOf(p) === 'SG' ? 'SG' : 'MY', placename: [spotOf(p)?.name || townOf(p)?.name, countryOf(p) === 'SG' ? 'Singapore' : 'Malaysia'].filter(Boolean).join(', '), lat: p.lat, lng: p.lng },
    description: clip(`${p.name} is a ${type.label.toLowerCase()} at ${spotOf(p) ? `${spotOf(p).name}, ` : ''}${p.address}${levelName(p.level) && ` (${levelName(p.level)})`}. ${halal}. ${moments.length ? `${moments.length} Food Moment${moments.length > 1 ? 's' : ''}.` : ''}`, 160),
    jsonLd: [restaurantLd(p, origin, { info, moments, rating, image: cover }), qa.ld, trail.ld],
    body: `${trail.html}
<article>
<p class="kicker">${esc(kindText(p) || `${type.icon} ${type.label}`)}</p>
<h1>${esc(p.name)}</h1>
${badges(p)}${p.muslimFriendly ? `
<p class="${sellsAlcohol(p) ? 'waswas' : 'soft-note'}">${esc(friendlyNote(p))}</p>` : ''}
<p class="where">${spotOf(p) ? `<b>${spotOf(p).icon} ${esc(spotOf(p).name)}</b><br>` : ''}${floorOf(p) ? `<b>${esc(floorOf(p))}</b><br>` : ''}${esc(p.address)}</p>
${p.hours ? `<div class="hours"><b>Opening hours</b><dl>${hoursLines(p.hours).map(([d, t]) => `<dt>${esc(d)}</dt><dd>${esc(t)}</dd>`).join('')}</dl></div>
` : ''}${inSingapore(p) && !p.muslimFriendly ? `<p class="muis">Double-check it yourself on the <a href="${MUIS_URL}" rel="noopener">MUIS site</a>: search for this place on MUIS's own list of halal-certified places.</p>
` : ''}${rating ? `<p class="rating">★ ${rating.value} out of 5 · from ${rating.n} diners</p>
` : ''}<p class="worth">👍 ${p.worth.one} would come back · 👍👍 ${p.worth.two} say must try</p>
${p.note ? `<p class="note">${esc(p.note)}</p>` : ''}
${goThere(p)}
</article>
${qa.html}
<section><h2>Food Moments</h2>
${moments.length ? moments.map(momentCard).join('\n') : '<p class="muted">No Food Moments yet. Ate here? <a href="/#/p/' + p.id + '">Share one dish in a few words</a>.</p>'}
</section>${blogs.length ? `
<section><h2>Older blog posts</h2>
${blogs.map((x) => postCard(x, false)).join('\n')}
</section>` : ''}`
  });
}

export function postHtml({ post, blogger, place: p, more }, origin) {
  const site = blogger.site ? `<a href="${esc(blogger.site)}" rel="noopener nofollow ugc">${esc(blogger.site.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a>` : '';
  return page({
    origin, path: `/blog/${post.slug}`, type: 'article',
    title: `${post.title} | ${post.placeName} | HalalPinIt`,
    description: clip(plainPost(post.body), 160), image: post.image,
    jsonLd: {
      '@context': 'https://schema.org', '@type': 'BlogPosting', headline: post.title, datePublished: post.createdAt,
      url: `${origin}/blog/${post.slug}`,
      ...(post.image ? { image: `${origin}${post.image.src}` } : {}),
      author: { '@type': 'Person', name: blogger.penName, url: blogger.site || `${origin}/b/${encodeURIComponent(blogger.penName)}` },
      ...(p ? { about: restaurantLd(p, origin) } : {})
    },
    body: `${p ? crumbs([...placeTrail(p), [p.name, `/food/${p.slug}`]], origin).html : ''}
<article class="post">
<p class="kicker"><a href="${p ? `/food/${esc(p.slug)}` : '/'}">${esc(post.placeName)}</a></p>
<h1>${esc(post.title)}</h1>
<p class="byline">by <a href="/b/${esc(encodeURIComponent(blogger.penName))}">${esc(blogger.penName)}</a> · ${date(post.createdAt)}</p>
${post.image ? `<figure class="photo"><img src="${esc(post.image.src)}" alt="${esc(post.image.caption || `Photo for ${post.title}`)}" width="${post.image.w}" height="${post.image.h}">${post.image.caption ? `<figcaption>${esc(post.image.caption)}</figcaption>` : ''}</figure>` : ''}
<div class="text">${formatPost(post.body)}</div>
<p class="report"><a href="/#/report/${post.id}" rel="nofollow">⚑ Report this post</a></p>
</article>
<aside class="author"><b>${esc(blogger.penName)}</b>${blogger.bio ? `<p>${esc(blogger.bio)}</p>` : ''}${site}</aside>
${p ? `<section class="place"><h2>${esc(p.name)}</h2>${badges(p)}<p class="where">${spotOf(p) ? `${spotOf(p).icon} ${esc(spotOf(p).name)} · ` : ''}${esc([floorOf(p), p.address].filter(Boolean).join(' · '))}</p>${goThere(p)}</section>`
    : '<p class="muted">This place is no longer on the map.</p>'}
${more.length ? `<section><h2>More from ${esc(blogger.penName)}</h2>${more.map((x) => postCard(x)).join('\n')}</section>` : ''}`
  });
}

export function bloggerHtml(b, origin) {
  return page({
    origin, path: `/b/${encodeURIComponent(b.penName)}`, type: 'profile',
    title: `${b.penName}, halal food blogger | HalalPinIt`,
    description: clip(b.bio || `Halal food posts by ${b.penName}.`, 160),
    jsonLd: { '@context': 'https://schema.org', '@type': 'ProfilePage', mainEntity: { '@type': 'Person', name: b.penName, ...(b.site ? { url: b.site } : {}) } },
    body: `<h1>${esc(b.penName)}</h1>
${b.bio ? `<p>${esc(b.bio)}</p>` : ''}
${b.site ? `<p><a href="${esc(b.site)}" rel="noopener nofollow ugc">${esc(b.site)}</a></p>` : ''}
<section><h2>Posts</h2>${b.posts.length ? b.posts.map((x) => postCard(x)).join('\n') : '<p class="muted">No posts yet.</p>'}</section>`
  });
}

const where = (a) => (a.kind === 'my' ? `${a.town}, Malaysia` : 'Singapore');
const areaTitle = (a) => (a.kind === 'town' ? `Halal food in ${a.name}, Singapore` : `Halal food at ${a.name}, ${where(a)}`);
const SHOW = 200;

/** One area's page: every halal place there, linking to each place's own page. */
export function areaHtml({ area: a, places }, origin) {
  const path = `/halal/${a.slug}`;
  const town = a.kind === 'town' ? null : places.map(townOf).find(Boolean);
  const trail = crumbs([['Areas', '/halal'], ...(town ? [areaLink(town)] : []), [a.name, path]], origin);
  const count = (f) => places.filter(f).length;
  const certified = count((p) => p.certified), muslim = count((p) => p.muslimOwned);
  const friendly = count((p) => p.muslimFriendly);
  const n = places.length - friendly; // Muslim-friendly places are not certified, and some sell alcohol: listed apart, never counted as halal places
  const halal = places.filter((p) => !p.muslimFriendly);
  const spots = a.kind === 'town'
    ? [...new Map(places.map(spotAreaOf).filter(Boolean).map((s) => [s.slug, s])).values()].sort((x, y) => x.name.localeCompare(y.name)) : [];
  const row = (p) => {
    const type = TYPES[p.type] || { label: 'Restaurant', icon: '🍽️' };
    const bits = [type.label, a.kind === 'town' && spotOf(p)?.name, floorOf(p),
      badgeText(p, CONFIRM_AT).map((b) => b.text).join(', ')].filter(Boolean);
    return `<a class="card" href="/food/${esc(p.slug)}"><b>${type.icon} ${esc(p.name)}</b><small>${esc(bits.join(' · '))}</small></a>`;
  };
  return page({
    origin, path, noindex: n === 0,
    title: `${areaTitle(a)} | HalalPinIt`,
    description: clip(n
      ? `${n} halal place${n > 1 ? 's' : ''} ${a.kind === 'town' ? 'in' : 'at'} ${a.name}${a.kind === 'my' ? `, ${a.town}` : ''}: ${certified} halal certified, ${muslim} Muslim-owned. Including ${halal.slice(0, 3).map((p) => p.name).join(', ')}.`
      : `Halal places at ${a.name} will show here once someone pins them on HalalPinIt.`, 160),
    jsonLd: [n ? { '@context': 'https://schema.org', '@type': 'ItemList', name: areaTitle(a), numberOfItems: n,
      itemListElement: halal.slice(0, SHOW).map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${origin}/food/${p.slug}`, name: p.name })) } : null, trail.ld],
    body: `${trail.html}
<h1>${a.icon} ${esc(areaTitle(a))}</h1>
<p>${n ? `${n} halal place${n > 1 ? 's' : ''} pinned by the community: ${certified} halal certified, ${muslim} Muslim-owned.` : 'No halal places pinned here yet. Know one? Pin it on the map for everyone.'}</p>
${spots.length ? `<section><h2>Malls and MRT stations</h2><p>${spots.map((s) => `<a href="/halal/${esc(s.slug)}">${esc(s.name)}</a>`).join(' · ')}</p></section>` : ''}
${n ? `<section><h2>Places</h2>\n${halal.slice(0, SHOW).map(row).join('\n')}${n > SHOW ? `\n<p class="muted">And ${n - SHOW} more on the map.</p>` : ''}</section>` : ''}
${friendly ? `<section><h2>Muslim-friendly</h2>\n<p class="soft-note">Muslim-friendly food. Not halal certified and not Muslim-owned, so ask the shop if unsure.</p>\n${places.some(sellsAlcohol) ? '<p class="waswas">🍷 Where it says "alcohol sold": halal meat, but alcohol is sold there. If you are waswas (in doubt), do not eat there.</p>\n' : ''}${places.filter((p) => p.muslimFriendly).slice(0, SHOW).map(row).join('\n')}</section>` : ''}
<div class="go"><a class="btn primary" href="/">Open the map</a></div>`
  });
}

/** /halal: every area, so search engines (and people) can reach each area page. */
export function areaIndexHtml(origin) {
  const links = (list) => list.map((a) => `<a href="/halal/${esc(a.slug)}">${esc(a.name)}</a>`).join(' · ');
  const of = (kind) => AREAS.filter((a) => a.kind === kind).sort((x, y) => x.name.localeCompare(y.name));
  const states = [...new Set(of('my').map((a) => a.state))].sort();
  return page({
    origin, path: '/halal',
    title: 'Halal food by area: Singapore towns, malls, MRT stations and Malaysian malls | HalalPinIt',
    description: 'Find halal certified and Muslim-owned places to eat in every Singapore town, mall and MRT station, and in Malaysian malls.',
    jsonLd: crumbs([['Areas', '/halal']], origin).ld,
    body: `<h1>Halal food by area</h1>
<section><h2>Singapore towns</h2><p>${links(of('town'))}</p></section>
<section><h2>Singapore malls</h2><p>${links(of('mall'))}</p></section>
<section><h2>Singapore MRT stations</h2><p>${links(of('station'))}</p></section>
<section><h2>Malaysian malls</h2>${states.map((s) => `<h3>${esc(s)}</h3><p>${links(of('my').filter((a) => a.state === s))}</p>`).join('\n')}</section>`
  });
}

export function notFoundHtml(origin) {
  return page({ origin, path: '/', title: 'Not found | HalalPinIt', description: 'This page is not here any more.',
    body: '<h1>Not here any more</h1><p>It may have been removed or renamed. <a href="/">Find halal food near you</a>.</p>' });
}

/**
 * Every public page. Area pages: all Singapore towns, malls and stations; Malaysian malls only once a place is pinned
 * there (`myAreas` is their slugs), so search engines never get an empty page.
 */
export function sitemapXml({ places, posts, bloggers }, origin, myAreas = []) {
  const url = (path, at) => `<url><loc>${esc(origin + path)}</loc>${at ? `<lastmod>${new Date(at).toISOString().slice(0, 10)}</lastmod>` : ''}</url>`;
  const areas = AREAS.filter((a) => a.kind !== 'my' || myAreas.includes(a.slug));
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[url('/'), url('/halal'), ...areas.map((a) => url(`/halal/${a.slug}`)),
    ...places.map((p) => url(`/food/${p.slug}`, p.at)), ...posts.map((p) => url(`/blog/${p.slug}`, p.at)),
    ...bloggers.map((b) => url(`/b/${encodeURIComponent(b.pen)}`))].join('\n')}
</urlset>`;
}
