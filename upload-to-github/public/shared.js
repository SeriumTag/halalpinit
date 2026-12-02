// Shared by the app (browser) and the page functions (Netlify). No browser- or Node-only code here.

export const TYPES = {
  restaurant: { label: 'Restaurant', icon: '🍛' },
  stall: { label: 'Hawker / food court', icon: '🍜' },
  cafe: { label: 'Café', icon: '☕' },
  fastfood: { label: 'Fast food', icon: '🍔' },
  grill: { label: 'Grill & BBQ', icon: '🍢' },
  seafood: { label: 'Seafood', icon: '🦐' },
  dessert: { label: 'Dessert', icon: '🍨' },
  bakery: { label: 'Bakery café', icon: '🥐' }
};
export const CERT_BODIES = ['MUIS', 'JAKIM', 'Other'];

export const levelName = (n) => (n < 0 ? `Basement ${-n}` : n === 0 ? 'Ground' : `Level ${n}`);

/** Links that open a place in each navigation app. */
export function navLinks(p) {
  const at = `${p.lat},${p.lng}`;
  return {
    google: `https://www.google.com/maps/dir/?api=1&destination=${at}`,
    waze: `https://waze.com/ul?ll=${at}&navigate=yes`,
    apple: `https://maps.apple.com/?daddr=${at}&q=${encodeURIComponent(p.name)}`,
    other: `geo:${at}?q=${at}(${encodeURIComponent(p.name)})`
  };
}

/** Short words for what is known about a place's halal status. */
export function badgeText(p, confirmAt) {
  const out = [];
  if (p.certified) {
    const by = p.certBody && p.certBody !== 'Other' ? ` by ${p.certBody}` : '';
    out.push({ kind: 'certified', text: `Halal certified${by}`, sure: p.certifiedConfirmed, count: p.votes?.certified || 0 });
  }
  if (p.muslimOwned) out.push({ kind: 'muslim', text: 'Muslim-owned', sure: p.muslimConfirmed, count: p.votes?.muslim_owned || 0 });
  return out.map((b) => ({ ...b, note: p.ownerConfirmed && b.sure ? 'Owner confirmed' : b.sure ? 'Confirmed' : `${Math.min(b.count, confirmAt)} of ${confirmAt} confirmed` }));
}
