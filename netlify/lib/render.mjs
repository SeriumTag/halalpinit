// Turns place, post and blogger data into plain HTML pages that search engines can read.
import { TYPES, levelName, navLinks, badgeText, spotOf, MUIS_URL, inSingapore } from '../../public/shared.js';

const CONFIRM_AT = 5;

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** JSON for a <script> block: "<" is written as its unicode escape so text can never close the tag. */
const LT = String.fromCharCode(92) + 'u003c'; // the 6 characters backslash, u, 0, 0, 3, c
const SEPS = new RegExp(`[${String.fromCharCode(0x2028, 0x2029)}]`, 'g');
const ld = (o) => JSON.stringify(o).replace(/</g, LT).replace(SEPS, '');
const date = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const clip = (s, n) => { const t = String(s).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
/** Blog text: blank lines start paragraphs, single newlines are line breaks. Everything is escaped. */
const paragraphs = (body) => body.split(/\n{2,}/).map((p) => `<p>${esc(p.trim()).replace(/\n/g, '<br>')}</p>`).join('\n');

function page({ origin, path, title, description, type = 'website', jsonLd, body }) {
  const url = origin + path;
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
<meta property="og:image" content="${esc(origin)}/icon.svg">
<meta name="twitter:card" content="summary">
<meta name="theme-color" content="#0b7f52">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/page.css">
${jsonLd ? `<script type="application/ld+json">${ld(jsonLd)}</script>` : ''}
</head>
<body>
<header class="bar"><a class="brand" href="/"><img src="/icon.svg" alt="" width="30" height="30">HalalPinIt</a><a class="btn" href="/">Open the map</a></header>
<main>
${body}
</main>
<footer>Pinned and confirmed by the community. <a href="/">Find halal food near you</a> · <a href="/privacy">Privacy</a></footer>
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

const postCard = (x, withPlace = true) => `<a class="card" href="/blog/${esc(x.slug)}"><b>${esc(x.title)}</b>
<small>by ${esc(x.penName)}${withPlace ? ` · ${esc(x.placeName)}` : ''} · ${date(x.createdAt)}</small><span>${esc(clip(x.excerpt, 160))}</span></a>`;

const restaurantLd = (p, origin) => ({
  '@context': 'https://schema.org', '@type': 'Restaurant', name: p.name, url: `${origin}/food/${p.slug}`,
  servesCuisine: 'Halal', address: { '@type': 'PostalAddress', streetAddress: p.address },
  geo: { '@type': 'GeoCoordinates', latitude: p.lat, longitude: p.lng }
});

export function placeHtml({ place: p, posts }, origin) {
  const type = TYPES[p.type] || { label: 'Restaurant', icon: '🍽️' };
  const halal = badgeText(p, CONFIRM_AT).map((b) => b.text).join(', ');
  return page({
    origin, path: `/food/${p.slug}`,
    title: `${p.name}: ${halal} | HalalPinIt`,
    description: clip(`${p.name} is a ${type.label.toLowerCase()} at ${spotOf(p) ? `${spotOf(p).name}, ` : ''}${p.address} (${levelName(p.level)}). ${halal}. ${posts.length ? `${posts.length} food blog post${posts.length > 1 ? 's' : ''}.` : ''}`, 160),
    jsonLd: restaurantLd(p, origin),
    body: `<article>
<p class="kicker">${type.icon} ${esc(type.label)}</p>
<h1>${esc(p.name)}</h1>
${badges(p)}
<p class="where">${spotOf(p) ? `<b>${spotOf(p).icon} ${esc(spotOf(p).name)}</b><br>` : ''}<b>${esc(levelName(p.level))}${p.unit ? `, unit ${esc(p.unit)}` : ''}</b><br>${esc(p.address)}</p>
${inSingapore(p) ? `<p class="muis">Double-check it yourself on the <a href="${MUIS_URL}" rel="noopener">MUIS site</a>: search for this place on MUIS's own list of halal-certified places.</p>
` : ''}<p class="worth">👍 ${p.worth.one} would come back · 👍👍 ${p.worth.two} say must try</p>
${p.note ? `<p class="note">${esc(p.note)}</p>` : ''}
${goThere(p)}
</article>
<section><h2>From our food bloggers</h2>
${posts.length ? posts.map((x) => postCard(x, false)).join('\n') : '<p class="muted">No posts yet. Bloggers, this one is waiting for you.</p>'}
</section>`
  });
}

export function postHtml({ post, blogger, place: p, more }, origin) {
  const site = blogger.site ? `<a href="${esc(blogger.site)}" rel="noopener">${esc(blogger.site.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a>` : '';
  return page({
    origin, path: `/blog/${post.slug}`, type: 'article',
    title: `${post.title} | ${post.placeName} | HalalPinIt`,
    description: clip(post.body, 160),
    jsonLd: {
      '@context': 'https://schema.org', '@type': 'BlogPosting', headline: post.title, datePublished: post.createdAt,
      url: `${origin}/blog/${post.slug}`,
      author: { '@type': 'Person', name: blogger.penName, url: blogger.site || `${origin}/b/${encodeURIComponent(blogger.penName)}` },
      ...(p ? { about: restaurantLd(p, origin) } : {})
    },
    body: `<article class="post">
<p class="kicker"><a href="${p ? `/food/${esc(p.slug)}` : '/'}">${esc(post.placeName)}</a></p>
<h1>${esc(post.title)}</h1>
<p class="byline">by <a href="/b/${esc(encodeURIComponent(blogger.penName))}">${esc(blogger.penName)}</a> · ${date(post.createdAt)}</p>
${paragraphs(post.body)}
</article>
<aside class="author"><b>${esc(blogger.penName)}</b>${blogger.bio ? `<p>${esc(blogger.bio)}</p>` : ''}${site}</aside>
${p ? `<section class="place"><h2>${esc(p.name)}</h2>${badges(p)}<p class="where">${spotOf(p) ? `${spotOf(p).icon} ${esc(spotOf(p).name)} · ` : ''}${esc(levelName(p.level))}${p.unit ? `, unit ${esc(p.unit)}` : ''} · ${esc(p.address)}</p>${goThere(p)}</section>`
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
${b.site ? `<p><a href="${esc(b.site)}" rel="noopener">${esc(b.site)}</a></p>` : ''}
<section><h2>Posts</h2>${b.posts.length ? b.posts.map((x) => postCard(x)).join('\n') : '<p class="muted">No posts yet.</p>'}</section>`
  });
}

export function notFoundHtml(origin) {
  return page({ origin, path: '/', title: 'Not found | HalalPinIt', description: 'This page is not here any more.',
    body: '<h1>Not here any more</h1><p>It may have been removed or renamed. <a href="/">Find halal food near you</a>.</p>' });
}

export function sitemapXml({ places, posts, bloggers }, origin) {
  const url = (path, at) => `<url><loc>${esc(origin + path)}</loc>${at ? `<lastmod>${new Date(at).toISOString().slice(0, 10)}</lastmod>` : ''}</url>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[url('/'), ...places.map((p) => url(`/food/${p.slug}`, p.at)), ...posts.map((p) => url(`/blog/${p.slug}`, p.at)),
    ...bloggers.map((b) => url(`/b/${encodeURIComponent(b.pen)}`))].join('\n')}
</urlset>`;
}
