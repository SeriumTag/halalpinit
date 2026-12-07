// Tells Bing (which ChatGPT search and Copilot use) and other IndexNow search engines about a new place or blog post
// right away, instead of waiting for their next crawl. Only real /food/ and /blog/ pages of this site are sent.
import { rpc, originOf } from '../lib/supabase.mjs';

// Public by design: IndexNow checks this key against the file of the same name at the site's root.
export const INDEXNOW_KEY = '83e57c5c5659cff1e6e0a8ab5a5fce5d';
const KINDS = { food: ['place_page', 'slug'], blog: ['post_page', 'slug'] };

/** The page to announce, or null if it isn't one of ours that exists. */
export async function pageToAnnounce(path, call = rpc) {
  const m = /^\/(food|blog)\/([^/?#]{1,120})$/.exec(String(path || ''));
  if (!m) return null;
  let slug;
  try { slug = decodeURIComponent(m[2]); } catch { return null; }
  const [fn, arg] = KINDS[m[1]];
  return (await call(fn, { [arg]: slug })) ? `/${m[1]}/${encodeURIComponent(slug)}` : null;
}

export default async (req) => {
  const reply = (status, text) => new Response(text, { status, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } });
  if (req.method !== 'POST') return reply(405, 'POST only');
  const origin = originOf(req);
  try {
    const { path } = await req.json().catch(() => ({}));
    const page = await pageToAnnounce(path);
    if (!page) return reply(404, 'Not a page on this site');
    if (!/^https:\/\//.test(origin) || /localhost|127\.0\.0\.1/.test(origin)) return reply(200, 'Skipped (not the live site)');
    const r = await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ host: new URL(origin).host, key: INDEXNOW_KEY, keyLocation: `${origin}/${INDEXNOW_KEY}.txt`, urlList: [origin + page] }),
      signal: AbortSignal.timeout(8000)
    });
    console.log(`IndexNow ${r.status} for ${page}`);
    return reply(r.ok ? 202 : 502, `IndexNow said ${r.status}`);
  } catch (e) {
    console.error(e);
    return reply(502, 'Could not reach IndexNow');
  }
};

export const config = { path: '/api/indexnow' };
