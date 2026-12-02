# Putting HalalPinIt online

About an hour, once. You need free accounts at **Supabase** (database and logins), **Netlify** (hosting),
**Resend** (sends the email codes) and **Cloudflare** (the "are you human" check), plus a domain name
(for example from Cloudflare or Namecheap). Keep this page open and go top to bottom.

## 1. Database: Supabase

1. Go to [supabase.com](https://supabase.com), create a project. Pick the region closest to your users
   (Singapore: `Southeast Asia (Singapore)`). Save the database password somewhere safe.
2. Open **SQL Editor**, paste the whole of `supabase/migrations/20261202000001_schema.sql`, run it.
   Then do the same with `supabase/migrations/20261202000002_rules.sql`.
   Never run anything from `supabase/dev/`: that is for your own computer only.
3. **Authentication > Sign In / Providers > Email**: make sure **Confirm email** is on.
   Set **Email OTP Length** to 6.
4. **Authentication > Emails > Templates**. Replace two templates so they send a code instead of a link:
   - **Confirm signup**: subject `Your HalalPinIt code`, body:
     ```html
     <h2>Welcome to HalalPinIt</h2>
     <p>Your code is:</p>
     <p style="font-size:28px;font-weight:bold;letter-spacing:6px">{{ .Token }}</p>
     <p>Enter it in the app to finish signing up. If you did not sign up, ignore this email.</p>
     ```
   - **Reset password**: subject `Your HalalPinIt password code`, same body with "to choose a new password".
5. **Authentication > URL Configuration**: set **Site URL** to your site address (after step 4 below).
6. **Project Settings > API Keys**: note the **Project URL** and the **publishable** (or "anon public") key.
   Never use the `service_role` / secret key anywhere in this app.

The free plan pauses a project after 7 days with no visitors. Once real people use the site,
upgrade to the Pro plan (USD 25/month), which never pauses and adds daily backups.

## 2. Email codes: Resend

Supabase's own email sender only allows a handful of emails an hour, which is not enough.

1. Create a [resend.com](https://resend.com) account, **Domains > Add domain**, and add the DNS records it shows
   at your domain provider. Wait until it says Verified.
2. **API Keys > Create**, copy it.
3. In Supabase, **Authentication > Emails > SMTP Settings**, turn on custom SMTP:
   host `smtp.resend.com`, port `465`, username `resend`, password = the API key,
   sender email `codes@yourdomain.com`, sender name `HalalPinIt`.
4. **Authentication > Rate Limits**: set emails per hour to something like 100.

## 3. Bot check: Cloudflare Turnstile

1. In the [Cloudflare dashboard](https://dash.cloudflare.com), **Turnstile > Add widget**.
   Add your domain (and `localhost` if you like). Mode: Managed. Copy the **site key** and **secret key**.
2. In Supabase, **Authentication > Attack Protection**: turn on CAPTCHA, provider Turnstile, paste the **secret** key.
3. The **site key** goes into Netlify in the next step. Turn both on together: with only one, sign-up fails.

## 4. Hosting: Netlify

1. Put this folder in a GitHub repository (GitHub Desktop is the easiest way).
2. On [netlify.com](https://netlify.com): **Add new site > Import an existing project**, pick the repository.
   The settings come from `netlify.toml`; leave them as they are.
3. Before the first deploy, **Site configuration > Environment variables**, add:

   | Name | Value |
   |---|---|
   | `SUPABASE_URL` | the Project URL from step 1.6 |
   | `SUPABASE_ANON_KEY` | the publishable / anon key from step 1.6 |
   | `TURNSTILE_SITE_KEY` | the site key from step 3 |

   Optional: `MAP_LAT`, `MAP_LNG`, `MAP_ZOOM` for where the map opens when location is off (default: Singapore).
4. Deploy. Then **Domain management > Add a domain** for your own address. Netlify sets up HTTPS,
   which phones need before they will share their location.
5. Go back to Supabase step 1.5 and set the Site URL to your domain.

## 5. Make yourself the admin

1. Sign up on your live site like any user, and enter the code from the email.
2. In Supabase **SQL Editor**, run (with your email):
   ```sql
   update public.profiles set role = 'admin'
   where id = (select id from auth.users where email = 'you@example.com');
   ```
3. Open `https://yourdomain/admin`. Owner claims, blogger applications and posts are there.
   Before approving an owner, call the shop to check.

## 6. Tell Google

In [Google Search Console](https://search.google.com/search-console), add your domain and submit
`https://yourdomain/sitemap.xml`. Each place (`/food/...`), blog post (`/blog/...`) and blogger (`/b/...`)
is a real page Google can read. You can check one with Google's Rich Results Test.

## Changing the rules later

The numbers live in one database row. For example, in SQL Editor:
```sql
update public.settings set confirm_at = 5, close_at = 5, stale_days = 90, cooldown_days = 30;
```
When you change the database itself, add a new file to `supabase/migrations/` (never edit old ones),
run `npm test`, then run the new file in SQL Editor.
