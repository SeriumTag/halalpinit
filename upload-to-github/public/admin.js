// Admin page: owner claims, blogger applications and posts. The database checks the admin role on every call.
import { $, h, toast, rpc, account, onAccount, startAccount, openAuth, logout } from './core.js';

let tab = 'claims';
const when = (d) => new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

async function render() {
  const root = $('admin');
  if (!account.user) {
    root.replaceChildren(h('div', { class: 'box' }, h('h3', null, 'Admins only'), h('p', null, 'Sign in with the Google account that was made admin.'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => openAuth() }, 'Sign in with Google')));
    return;
  }
  if (account.profile?.role !== 'admin') {
    root.replaceChildren(h('div', { class: 'box' }, h('h3', null, 'Admins only'), h('p', null, 'This account is not an admin.'), h('a', { href: '/' }, 'Back to the map')));
    return;
  }
  let q;
  try { q = await rpc('admin_queue'); } catch (e) { root.replaceChildren(h('p', null, e.message)); return; }
  const pendingBloggers = q.bloggers.filter((b) => b.status === 'pending');
  const tabBtn = (id, label) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(tab === id), onclick: () => { tab = id; render(); } }, label);
  const decide = (fn, args, msg) => async () => {
    try { await rpc(fn, args); toast(msg); render(); } catch (e) { toast(e.message); }
  };

  let list;
  if (tab === 'claims') {
    list = q.claims.length ? q.claims.map((c) => h('div', { class: 'box' },
      h('h3', null, c.placeName), h('p', { class: 'muted' }, c.address),
      h('p', null, h('b', null, `${c.user} `), `(${c.email}) · ${c.phone}`),
      h('p', null, c.note), h('p', { class: 'muted small' }, `Sent ${when(c.createdAt)}`),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', type: 'button', onclick: decide('admin_decide_claim', { claim_id: c.id, approve: true }, 'Owner approved.') }, 'Approve'),
        h('button', { class: 'btn soft', type: 'button', onclick: decide('admin_decide_claim', { claim_id: c.id, approve: false }, 'Claim rejected.') }, 'Reject'),
        h('a', { class: 'btn soft', href: `/food/${encodeURIComponent(c.placeSlug)}`, target: '_blank', rel: 'noopener' }, 'View place'))))
      : [h('p', { class: 'muted' }, 'No owner claims waiting. Before approving one, call the shop to check.')];
  } else if (tab === 'bloggers') {
    list = q.bloggers.length ? q.bloggers.map((b) => h('div', { class: 'box' },
      h('h3', null, b.penName, ' ', h('span', { class: `pill ${b.status}` }, b.status)),
      h('p', null, `${b.user} (${b.email})`),
      b.bio && h('p', null, b.bio),
      b.site && h('p', null, h('a', { href: b.site, target: '_blank', rel: 'noopener nofollow' }, b.site)),
      h('div', { class: 'row' },
        b.status !== 'approved' && h('button', { class: 'btn primary', type: 'button', onclick: decide('admin_decide_blogger', { user_id: b.userId, approve: true }, 'Blogger approved.') }, 'Approve'),
        b.status !== 'rejected' && h('button', { class: 'btn soft', type: 'button', onclick: decide('admin_decide_blogger', { user_id: b.userId, approve: false }, b.status === 'approved' ? 'Blogger revoked. Their posts are hidden.' : 'Application rejected.') },
          b.status === 'approved' ? 'Revoke' : 'Reject'))))
      : [h('p', { class: 'muted' }, 'No blogger applications yet.')];
  } else {
    list = q.posts.length ? q.posts.map((p) => h('div', { class: 'box' },
      h('h3', null, p.title, ' ', p.hidden && h('span', { class: 'pill hidden' }, 'hidden')),
      h('p', { class: 'muted' }, `${p.placeName} · by ${p.penName} · ${when(p.createdAt)}`),
      h('p', null, p.excerpt),
      h('div', { class: 'row' },
        h('a', { class: 'btn soft', href: `/blog/${encodeURIComponent(p.slug)}`, target: '_blank', rel: 'noopener' }, 'Read'),
        h('button', { class: 'btn soft', type: 'button', onclick: decide('admin_set_post_hidden', { post_id: p.id, hidden: !p.hidden }, p.hidden ? 'Post shown.' : 'Post hidden.') }, p.hidden ? 'Show' : 'Hide'))))
      : [h('p', { class: 'muted' }, 'No posts yet.')];
  }
  root.replaceChildren(
    h('div', { class: 'top' }, h('img', { src: '/icon.svg', width: 36, height: 36, alt: '' }), h('h1', null, 'Admin'),
      h('a', { class: 'mini', href: '/', style: { 'text-decoration': 'none', display: 'inline-grid', 'place-items': 'center' } }, 'Map'),
      h('button', { class: 'mini', type: 'button', onclick: logout }, 'Log out')),
    h('div', { class: 'tabs' }, tabBtn('claims', `Owner claims (${q.claims.length})`), tabBtn('bloggers', `Bloggers (${pendingBloggers.length} new)`), tabBtn('posts', 'Posts')),
    ...list);
}

onAccount(render);
startAccount();
