import { rpc, originOf } from '../lib/supabase.mjs';
import { sitemapXml } from '../lib/render.mjs';
import { spotAreaOf } from '../../public/shared.js';

// Malaysia outside Singapore: Peninsular Malaysia north of the Causeway, and Sabah/Sarawak.
const MALAYSIA = [{ s: 1.47, w: 99.5, n: 7.5, e: 105 }, { s: 0.8, w: 109, n: 7.5, e: 119.5 }];

/** Slugs of the Malaysian mall pages that have at least one place. */
export async function myAreasWithPlaces(call = rpc) {
  const places = (await Promise.all(MALAYSIA.map((box) => call('places_in_box', box)))).flat();
  return [...new Set(places.map(spotAreaOf).filter((a) => a?.kind === 'my').map((a) => a.slug))];
}

export default async (req) => {
  try {
    const [entries, myAreas] = await Promise.all([rpc('sitemap_entries'), myAreasWithPlaces().catch(() => [])]);
    const xml = sitemapXml(entries, originOf(req), myAreas);
    return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=600, s-maxage=3600' } });
  } catch (e) {
    console.error(e);
    return new Response('Sitemap is not available right now.', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
};

export const config = { path: '/sitemap.xml' };
