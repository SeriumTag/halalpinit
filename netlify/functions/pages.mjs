// Public pages for each place, blog post, blogger and area, rendered on the server so search engines can index them.
import { rpc, originOf } from '../lib/supabase.mjs';
import { placeHtml, postHtml, bloggerHtml, areaHtml, areaIndexHtml, notFoundHtml } from '../lib/render.mjs';
import { areaBySlug, inArea } from '../../public/shared.js';

const ALL = 'certified,muslim,friendly';

/** The places on an area's page, using the same public database functions as the map. */
export async function areaPlaces(a, call = rpc) {
  let near;
  if (a.codes) {
    // A Singapore mall or station: find one place with its postal code, then everything close by with the same code.
    const first = (await Promise.all(a.codes.map((q) => call('search_places', { q })))).flat()[0];
    if (!first) return [];
    near = await call('places_near', { lat: first.lat, lng: first.lng, radius: 600, kind: ALL });
  } else {
    near = await call('places_near', { lat: a.lat, lng: a.lng, radius: a.kind === 'town' ? 2500 : 5000, kind: ALL });
  }
  return near.filter((p) => p.status !== 'removed' && inArea(p, a))
    .sort((x, y) => (y.status === 'confirmed') - (x.status === 'confirmed') || x.name.localeCompare(y.name));
}

const ROUTES = {
  food: ['place_page', { arg: 'slug' }, placeHtml],
  blog: ['post_page', { arg: 'slug' }, postHtml],
  b: ['blogger_page', { arg: 'pen' }, bloggerHtml]
};

export default async (req) => {
  const origin = originOf(req);
  const [, kind, raw] = new URL(req.url).pathname.split('/');
  let key = '';
  try { key = decodeURIComponent(raw || ''); } catch { /* bad escape: treat as missing */ }
  const html = (body, status, cache) => new Response(body, {
    status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': cache }
  });
  const failed = (e) => {
    console.error(e);
    return html(notFoundHtml(origin).replace('Not here any more', 'Something went wrong. Try again soon.'), 503, 'no-store');
  };
  if (kind === 'halal') {
    // Area lists change slowly: browsers re-check after 10 minutes, Netlify's CDN keeps a copy for an hour.
    if (!key) return html(areaIndexHtml(origin), 200, 'public, max-age=600, s-maxage=3600');
    const area = areaBySlug(key);
    if (!area) return html(notFoundHtml(origin), 404, 'public, max-age=60');
    try { return html(areaHtml({ area, places: await areaPlaces(area) }, origin), 200, 'public, max-age=600, s-maxage=3600'); } catch (e) { return failed(e); }
  }
  const route = ROUTES[kind];
  if (!route || !key || key.length > 120) return html(notFoundHtml(origin), 404, 'public, max-age=60');
  const [fn, { arg }, render] = route;
  try {
    const data = await rpc(fn, { [arg]: key });
    if (!data) return html(notFoundHtml(origin), 404, 'public, max-age=60');
    // A place listed twice: its old link goes to the place that was kept.
    if (data.moved) return new Response(null, { status: 301, headers: { Location: `/${kind}/${encodeURIComponent(data.moved)}`, 'Cache-Control': 'public, max-age=300' } });
    // A Food Moment has no page of its own: it lives on its place's page.
    if (kind === 'blog' && data.post?.kind === 'moment' && data.place) {
      return new Response(null, { status: 301, headers: { Location: `/food/${encodeURIComponent(data.place.slug)}`, 'Cache-Control': 'public, max-age=300' } });
    }
    // A place page also shows its rating, top dish and how fresh the halal check is (a failure only leaves them out).
    if (kind === 'food' && data.place) data.info = (await rpc('pick_info', { ids: [data.place.id] }).catch(() => ({})))?.[String(data.place.id)] || {};
    // Browsers re-check after a minute; Netlify's CDN keeps a copy for five.
    return html(render(data, origin), 200, 'public, max-age=60, s-maxage=300');
  } catch (e) { return failed(e); }
};

export const config = { path: ['/food/:slug', '/blog/:slug', '/b/:pen', '/halal', '/halal/:slug'] };
