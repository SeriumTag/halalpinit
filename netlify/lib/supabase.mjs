/** Calls a public database function as a guest, with the site's public (anon) key. */
export async function rpc(fn, args = {}) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_ANON_KEY must be set.');
  const r = await fetch(`${url.replace(/\/$/, '')}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    // Older "anon" keys are JWTs and go in both headers; newer "sb_publishable_" keys only in apikey.
    headers: { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(8000)
  });
  if (!r.ok) throw new Error(`${fn} failed: ${r.status}`);
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}

/** The public address of the site, for canonical links and the sitemap. */
export const originOf = (req) => (process.env.URL || new URL(req.url).origin).replace(/\/$/, '');
