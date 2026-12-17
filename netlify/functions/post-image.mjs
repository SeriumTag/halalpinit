// A blog post's photo, from the database, at /img/post/<id>.jpg|png|webp. Only while the post is up.
// Browsers keep it a day and Netlify's CDN a week (or until the next deploy), so a hidden post's photo goes away soon.
import { rpc } from '../lib/supabase.mjs';

export default async (req) => {
  const m = new URL(req.url).pathname.match(/^\/img\/post\/([0-9]{1,12})\.(jpg|png|webp)$/);
  const missing = (status, cache) => new Response('Not found', { status, headers: { 'Content-Type': 'text/plain', 'Cache-Control': cache } });
  if (!m) return missing(404, 'public, max-age=300');
  let img;
  try { img = await rpc('post_image', { post_id: Number(m[1]) }); } catch (e) { console.error(e); return missing(503, 'no-store'); }
  // Hidden or not checked yet: never cached, so the photo shows as soon as the post is approved.
  if (!img) return missing(404, 'no-store');
  return new Response(Buffer.from(img.data, 'base64'), {
    status: 200,
    headers: { 'Content-Type': img.mime, 'Cache-Control': 'public, max-age=86400', 'Netlify-CDN-Cache-Control': 'public, s-maxage=604800', 'X-Content-Type-Options': 'nosniff' }
  });
};

export const config = { path: '/img/post/*' };
