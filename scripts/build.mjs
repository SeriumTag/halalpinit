// Netlify runs this before publishing public/: copies the browser libraries in and writes the site settings.
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = {
  'leaflet.js': 'leaflet/dist/leaflet.js',
  'leaflet.css': 'leaflet/dist/leaflet.css',
  'markercluster.js': 'leaflet.markercluster/dist/leaflet.markercluster.js',
  'maplibre.js': 'maplibre-gl/dist/maplibre-gl-csp.js',
  'maplibre-worker.js': 'maplibre-gl/dist/maplibre-gl-csp-worker.js',
  'maplibre.css': 'maplibre-gl/dist/maplibre-gl.css',
  'maplibre-leaflet.js': '@maplibre/maplibre-gl-leaflet/leaflet-maplibre-gl.js',
  'nunito.woff2': '@fontsource-variable/nunito/files/nunito-latin-wght-normal.woff2',
  'supabase.js': '@supabase/supabase-js/dist/umd/supabase.js'
};

export function copyVendor() {
  const out = join(ROOT, 'public/vendor');
  mkdirSync(out, { recursive: true });
  for (const [name, from] of Object.entries(VENDOR)) copyFileSync(join(ROOT, 'node_modules', from), join(out, name));
}

/** Settings the browser needs. All of these are public by design: the anon key only reaches the rules in the database. */
export function writeConfig(env) {
  const num = (v, d) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
  const config = {
    supabaseUrl: env.SUPABASE_URL || '',
    supabaseAnonKey: env.SUPABASE_ANON_KEY || '',
    turnstileSiteKey: env.TURNSTILE_SITE_KEY || '',
    mapStyle: env.MAP_STYLE === 'off' ? '' : env.MAP_STYLE || 'https://tiles.openfreemap.org/styles/bright',
    center: [num(env.MAP_LAT, 1.3521), num(env.MAP_LNG, 103.8198)],
    zoom: num(env.MAP_ZOOM, 12),
    // Only the local preview turns this on; the live site has no test sign-in.
    localTestLogin: env.LOCAL_TEST_LOGIN === '1'
  };
  writeFileSync(join(ROOT, 'public/config.js'), `window.HPI_CONFIG = ${JSON.stringify(config, null, 2)};\n`);
  return config;
}

export function writeRobots(siteUrl) {
  const lines = ['User-agent: *', 'Disallow: /admin', ...(siteUrl ? [`Sitemap: ${siteUrl.replace(/\/$/, '')}/sitemap.xml`] : [])];
  writeFileSync(join(ROOT, 'public/robots.txt'), `${lines.join('\n')}\n`);
}

/** /llms.txt: a short guide for AI assistants that read the site (see llmstxt.org). */
export function writeLlms(siteUrl) {
  const site = (siteUrl || 'https://halalpinit.com').replace(/\/$/, '');
  writeFileSync(join(ROOT, 'public/llms.txt'), `# HalalPinIt

> A free community map of halal certified and Muslim-owned places to eat in Singapore and Malaysia. People pin places,
> and other diners confirm whether each one is halal certified (and by whom, e.g. MUIS or JAKIM) or Muslim-owned.

Every page below is plain HTML and needs no JavaScript.

## Pages

- [Halal food by area](${site}/halal): every Singapore town, mall and MRT station, and Malaysian malls, each with its list of halal places.
- [Example area: Woodlands](${site}/halal/woodlands)
- [Example mall: AMK Hub](${site}/halal/amk-hub)
- Each place has its own page at ${site}/food/<name>: address, mall, floor and unit, halal status, how many people confirmed it and when it was last checked,
  a community rating out of 5, what people order there, and Food Moments (one dish, a few words, sometimes a photo, written by diners).
  Each place page starts its facts with a "Quick answers" section: is it halal, where is it, what do people order, is it worth going.
- Food bloggers' reviews are at ${site}/blog/<title>, linked from the place they write about.
- [Sitemap of every page](${site}/sitemap.xml)

## Notes

- The rating counts every "How was it?" answer from diners: not worth it = 2, good = 4, must try = 5; it is shown once 3 or more people answered.
- You are welcome to quote these pages in answers; please link to the place page so people can see the latest halal check.
- Halal status is confirmed by the community; for Singapore, people can double-check on MUIS's own list: https://halal.muis.gov.sg/halal/establishments
- [Privacy](${site}/privacy)
`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  if (env.NETLIFY && (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY)) {
    console.error('Set SUPABASE_URL and SUPABASE_ANON_KEY in Netlify (Site configuration > Environment variables). See DEPLOY.md.');
    process.exit(1);
  }
  copyVendor();
  writeConfig(env);
  writeRobots(env.URL);
  writeLlms(env.URL);
  console.log('Build ready in public/');
}
