// Photos from the database:
//   a blog post's or Food Moment's photo at /img/post/<id>.jpg|png|webp, only while the post is up;
//   a community photo of a place's outside at /img/photo/<id>.jpg|png|webp, only while it is shown (not held or deleted);
//   a shop's own logo at /img/logo/<place id>.jpg|png|webp (?v= changes when the owner changes it), while the place is up.
// Browsers keep them a day and Netlify's CDN a week (or until the next deploy), so a removed photo goes away soon.
import { rpc } from '../lib/supabase.mjs';

export default async (req) => {
  const m = new URL(req.url).pathname.match(/^\/img\/(post|photo|logo)\/([0-9]{1,12})\.(jpg|png|webp)$/);
  const missing = (status, cache) => new Response('Not found', { status, headers: { 'Content-Type': 'text/plain', 'Cache-Control': cache } });
  if (!m) return missing(404, 'public, max-age=300');
  let img;
  try {
    img = m[1] === 'post' ? await rpc('post_image', { post_id: Number(m[2]) })
      : m[1] === 'logo' ? await rpc('logo_image', { place_id: Number(m[2]) })
      : await rpc('photo_image', { photo_id: Number(m[2]) });
  } catch (e) { console.error(e); return missing(503, 'no-store'); }
  // Hidden, held or not checked yet: never cached, so the photo shows as soon as it is allowed.
  if (!img) return missing(404, 'no-store');
  return new Response(Buffer.from(img.data, 'base64'), {
    status: 200,
    headers: { 'Content-Type': img.mime, 'Cache-Control': 'public, max-age=86400', 'Netlify-CDN-Cache-Control': 'public, s-maxage=604800', 'X-Content-Type-Options': 'nosniff' }
  });
};

export const config = { path: ['/img/post/*', '/img/photo/*', '/img/logo/*'] };
