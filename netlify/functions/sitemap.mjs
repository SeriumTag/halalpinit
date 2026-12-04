import { rpc, originOf } from '../lib/supabase.mjs';
import { sitemapXml } from '../lib/render.mjs';

export default async (req) => {
  try {
    const xml = sitemapXml(await rpc('sitemap_entries'), originOf(req));
    return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=600, s-maxage=3600' } });
  } catch (e) {
    console.error(e);
    return new Response('Sitemap is not available right now.', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
};

export const config = { path: '/sitemap.xml' };
