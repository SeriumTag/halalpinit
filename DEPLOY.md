# Putting HalalPinIt online

You need free accounts at **Supabase** (database and sign-in), **Netlify** (hosting) and **Google Cloud**
(for "Continue with Google"). Sign-in is Google only, so there is no email service to set up.

Current live setup: site `https://halalpinit.com` (the old `https://halalpinit.netlify.app` forwards to it), Supabase project `cdqrzdssackmndbvljxx` (named halalpinit).

## 1. Database: Supabase

1. Create a project at [supabase.com](https://supabase.com) in the region closest to your users. Use a project of its
   own: the setup locks down every table and function in the project, so never share one with another app.
2. In **SQL Editor**, run `supabase/migrations/20261202000001_schema.sql`, then `20261202000002_rules.sql`.
   Never run anything from `supabase/dev/`: that is for your own computer only.
3. **Authentication > URL Configuration**: Site URL `https://halalpinit.com`, and add
   `https://halalpinit.com/**` (and the old `https://halalpinit.netlify.app/**`) under Redirect URLs.
4. **Project Settings > API Keys**: note the publishable key (starts `sb_publishable_`). The project URL is
   `https://<project id>.supabase.co`. Never use the secret key anywhere in this app.

The free plan pauses a project after 7 days with no visitors. Upgrade before a public launch.

## 2. Google sign-in

1. Go to [console.cloud.google.com](https://console.cloud.google.com) and create a project (name: HalalPinIt).
2. **APIs & Services > OAuth consent screen** (also called **Google Auth Platform > Branding**):
   - App name `HalalPinIt`, your support email, logo optional.
   - Audience: **External**.
   - App home page `https://halalpinit.netlify.app`, privacy policy `https://halalpinit.netlify.app/privacy`.
   - Authorised domain: `netlify.app` (or your own domain later).
   - Data access / scopes: only `email`, `profile` and `openid` (the defaults). These need no Google review.
   - When ready for the public, **Publish app** (Audience > Publish). Until then only test users you list can sign in.
3. **APIs & Services > Credentials > Create credentials > OAuth client ID**, type **Web application**:
   - Authorised JavaScript origins: `https://halalpinit.netlify.app`
   - Authorised redirect URIs: `https://<project id>.supabase.co/auth/v1/callback`
   - Copy the **Client ID** and **Client secret**.
4. In Supabase, **Authentication > Sign In / Providers > Google**: turn it on, paste the Client ID and Client secret, save.
5. In the same page, turn **Email** off, so Google is the only way in.

## 3. Hosting: Netlify

The site deploys from GitHub. The repository keeps the app inside a folder called `upload-to-github`, so in
**Site configuration > Build & deploy > Build settings** the base directory is `upload-to-github`
(publish `upload-to-github/public`, functions `upload-to-github/netlify/functions`).

**Site configuration > Environment variables**:

| Name | Value |
|---|---|
| `SUPABASE_URL` | `https://<project id>.supabase.co` |
| `SUPABASE_ANON_KEY` | the publishable key |
| `SECRETS_SCAN_OMIT_KEYS` | `SUPABASE_URL,SUPABASE_ANON_KEY,TURNSTILE_SITE_KEY` |

To change the live site, upload the changed files on GitHub into the same place inside `upload-to-github`
(**Add file > Upload files**, then **Commit changes**). Netlify rebuilds by itself.

## 4. Make yourself the admin

1. Sign in on the live site with Google.
2. In Supabase **SQL Editor**, run (with your Google email):
   ```sql
   update public.profiles set role = 'admin'
   where id = (select id from auth.users where email = 'you@gmail.com');
   ```
3. Open `https://halalpinit.com/admin` for owner claims, blogger applications and posts.
   Before approving an owner, call the shop to check.

## 5. Tell Google Search

In [Google Search Console](https://search.google.com/search-console) add the site and submit
`https://halalpinit.com/sitemap.xml`.

## Changing the rules later

The numbers live in one database row:
```sql
update public.settings set confirm_at = 5, close_at = 5, stale_days = 90, cooldown_days = 30;
```
For other database changes, add a new file to `supabase/migrations/` (never edit old ones), run `npm test`,
then run the new file in the SQL Editor.
