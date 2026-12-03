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

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  if (env.NETLIFY && (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY)) {
    console.error('Set SUPABASE_URL and SUPABASE_ANON_KEY in Netlify (Site configuration > Environment variables). See DEPLOY.md.');
    process.exit(1);
  }
  copyVendor();
  writeConfig(env);
  writeRobots(env.URL);
  console.log('Build ready in public/');
}
