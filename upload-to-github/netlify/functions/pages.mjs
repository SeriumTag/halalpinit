// Public pages for each place, blog post and blogger, rendered on the server so search engines can index them.
import { rpc, originOf } from '../lib/supabase.mjs';
import { placeHtml, postHtml, bloggerHtml, notFoundHtml } from '../lib/render.mjs';

const ROUTES = {
  food: ['place_page', { arg: 'slug' }, placeHtml],
  blog: ['post_page', { arg: 'slug' }, postHtml],
  b: ['blogger_page', { arg: 'pen' }, bloggerHtml]
};

export default async (req) => {
  const origin = originOf(req);
  const [, kind, raw] = new URL(req.url).pathname.split('/');
  const route = ROUTES[kind];
  let key = '';
  try { key = decodeURIComponent(raw || ''); } catch { /* bad escape: treat as missing */ }
  const html = (body, status, cache) => new Response(body, {
    status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': cache }
  });
  if (!route || !key || key.length > 120) return html(notFoundHtml(origin), 404, 'public, max-age=60');
  const [fn, { arg }, render] = route;
  try {
    const data = await rpc(fn, { [arg]: key });
    if (!data) return html(notFoundHtml(origin), 404, 'public, max-age=60');
    // Browsers re-check after a minute; Netlify's CDN keeps a copy for five.
    return html(render(data, origin), 200, 'public, max-age=60, s-maxage=300');
  } catch (e) {
    console.error(e);
    return html(notFoundHtml(origin).replace('Not here any more', 'Something went wrong. Try again soon.'), 503, 'no-store');
  }
};

export const config = { path: ['/food/:slug', '/blog/:slug', '/b/:pen'] };
