# HalalPinIt

A map of halal certified and Muslim-owned places to eat, confirmed by the people who eat there.
Hosted on Netlify, with Supabase for the database and logins. To put it online, follow [DEPLOY.md](DEPLOY.md).

## Try it on your computer

Needs Node 20.11 or newer. No accounts needed: a local stand-in for Supabase runs the real database rules
with made-up demo data (reset on every start).

    npm install
    npm run dev      # http://localhost:3100
    npm test

Google sign-in only works on the live site, so the local preview adds a "Test sign-in" box instead. Sign in there as `admin@example.test` to see `/admin`.

## How it works

- **Opening the app** asks for the location and lists halal spots within 2 km, nearest first. Without location, it shows the map area instead.
- **Guests** can look and search. Everything else needs signing in with Google, which has already confirmed the email.
- **Pinning:** places anyone can buy food from (eat there, take away or delivery; no catering or factories), Halal certified and/or Muslim-owned. A new pin is *unconfirmed* until 5 people (the pinner included) confirm a badge.
- **No downvotes.** "Has something changed?" lets people confirm a new badge, or say it lost its certificate, is no longer Muslim-owned, or neither applies. 5 people saying the same thing updates the map; with no badge left, the place goes. 5 "It closed" reports (minus "Still open") remove it too.
- **Unconfirmed pins** with no activity for 90 days are hidden.
- **Owners** claim a place; you approve on `/admin` after checking. Their update shows as "Owner confirmed" until the community votes again.
- **👍 I'd come back / 👍👍 Must try**: one per person, shown as counts, never a rating.
- **Go there** opens Google Maps, Waze, Apple Maps or another map app, and can remember the choice.
- **Bloggers** apply with a pen name and an optional site link. Once you approve them, their posts go live at once on public pages (`/blog/...`, `/b/pen-name`, `/food/place`) built for search engines. You can hide any post.

The numbers (5, 90 days and so on) are in the `settings` table; see the end of DEPLOY.md.

## Code

| Where | What |
|---|---|
| `supabase/migrations/` | Tables and every rule, as database functions. The app can only call these functions. |
| `public/app.js`, `public/core.js` | The map app, and Google sign-in (shared with the admin page) |
| `public/admin.js` | The admin page |
| `netlify/functions/` | Search-engine pages and the sitemap |
| `scripts/dev.mjs`, `scripts/local-supabase.mjs` | Local preview without accounts. Never deployed. |
| `test/` | Rule tests (real SQL in PGlite) and page tests |
