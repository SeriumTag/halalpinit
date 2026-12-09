-- Community blogging with a trust ladder.
-- Anyone signed in can pick a pen name and write. A new writer's posts wait for an admin to check them;
-- after trust_after approved posts the writer is trusted and posts go live at once.
-- Readers can report a post; report_hide reports from different people hide it until an admin looks.
-- Junk is refused before it is saved: too many links, banned words, the same text twice.
-- A hidden post (waiting, reported, rejected or hidden by an admin) has posts.hidden = true, so every page,
-- list, count and the sitemap that already skip hidden posts keep spam away from readers and search engines.

alter table public.settings
  add column trust_after int not null default 3,   -- approved posts before a writer is trusted
  add column report_hide int not null default 3,   -- reports from different people that hide a post
  add column max_links int not null default 2,     -- web links allowed in one post
  add column waiting_max int not null default 3;   -- posts a new writer can have waiting at once

alter table public.bloggers add column trusted boolean not null default false;

alter table public.posts add column review text not null default 'live'
  check (review in ('live', 'waiting', 'reported', 'rejected', 'hidden'));

create table public.post_reports (
  post_id bigint not null references public.posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  reason text not null,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index post_reports_user on public.post_reports (user_id, created_at desc);

create table public.banned_words (word text primary key);

alter table public.post_reports enable row level security;
alter table public.banned_words enable row level security;
revoke all on public.post_reports, public.banned_words from anon, authenticated;

-- Everyone approved so far was checked by hand: they are trusted. Waiting applications can write now.
update public.bloggers set trusted = true where status = 'approved';
update public.bloggers set status = 'approved', decided_at = now() where status = 'pending';
update public.posts set review = 'hidden' where hidden;

-- ---------- writers ----------

-- Picking a pen name is all it takes to start. A writer an admin stopped ("rejected") stays stopped.
create or replace function public.apply_blogger(pen_name text, bio text, site_url text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); v_pen text := _clean(pen_name); v_bio text := btrim(coalesce(bio, '')); v_site text := btrim(coalesce(site_url, ''));
begin
  if exists (select 1 from bloggers b where b.user_id = me and b.status = 'rejected') then
    perform _fail('Your writing on HalalPinIt has been paused.');
  end if;
  if v_pen !~ '^[[:alnum:]][[:alnum:] ._-]{1,29}$' then
    perform _fail('Pen name: 2 to 30 letters, numbers, spaces, dots, dashes or underscores.', 'penName');
  end if;
  if length(v_bio) > 300 then perform _fail('Keep your bio under 300 characters.', 'bio'); end if;
  if v_site <> '' and (v_site !~* '^https?://[^\s/$.?#].[^\s]*$' or length(v_site) > 200) then
    perform _fail('Enter a full web address starting with https://', 'site');
  end if;
  if exists (select 1 from bloggers b where lower(b.pen_name) = lower(v_pen) and b.user_id <> me) then
    perform _fail('That pen name is taken.', 'penName');
  end if;
  insert into bloggers (user_id, pen_name, bio, site_url, status, decided_at) values (me, v_pen, v_bio, v_site, 'approved', now())
  on conflict (user_id) do update set pen_name = excluded.pen_name, bio = excluded.bio, site_url = excluded.site_url;
  return my_profile();
end $$;

create or replace function public.my_profile() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := _me();
begin
  return (select jsonb_build_object(
    'name', pr.name, 'role', pr.role,
    'blogger', (select jsonb_build_object('penName', b.pen_name, 'bio', b.bio, 'site', b.site_url, 'status', b.status,
                  'trusted', b.trusted, 'trustAfter', (_settings()).trust_after)
                from bloggers b where b.user_id = me),
    'claims', coalesce((select jsonb_agg(jsonb_build_object('placeId', c.place_id, 'status', c.status)) from owner_claims c
                        where c.user_id = me), '[]'::jsonb),
    'posts', coalesce((select jsonb_agg(_post_json(po) || jsonb_build_object('hidden', po.hidden, 'review', po.review) order by po.id desc)
                       from posts po where po.blogger_id = me), '[]'::jsonb))
    from profiles pr where pr.id = me);
end $$;

create or replace function public.create_post(place_id bigint, title text, body text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := _me(); p places := _live(place_id); s settings := _settings(); b bloggers;
  v_title text := _clean(title);
  v_body text := btrim(regexp_replace(replace(coalesce(body, ''), E'\r', ''), E'\n{3,}', E'\n\n', 'g'));
  v_all text; v_key text; v_links int; v_bad text; po posts;
begin
  select * into b from bloggers where user_id = me;
  if not found then perform _fail('Choose a pen name first.'); end if;
  if b.status = 'rejected' then perform _fail('Your writing on HalalPinIt has been paused.'); end if;
  perform _rate(me, 'post');
  if length(v_title) not between 5 and 100 then perform _fail('Give it a title of 5 to 100 characters.', 'title'); end if;
  if length(v_body) not between 300 and 5000 then
    perform _fail(format('Write between 300 and 5,000 characters (now %s).', length(v_body)), 'body');
  end if;
  v_all := v_title || E'\n' || v_body;
  select count(*) into v_links from regexp_matches(v_all, '(https?://|www\.)', 'gi');
  if v_links > s.max_links then
    perform _fail(format('Please keep it to %s web links or fewer.', s.max_links), 'body');
  end if;
  -- Whole words only, ignoring case and punctuation: "scam" is caught, "scampi" is not.
  select w.word into v_bad from banned_words w
  where ' ' || btrim(lower(regexp_replace(v_all, '[^[:alnum:]]+', ' ', 'g'))) || ' '
        like '% ' || btrim(lower(regexp_replace(w.word, '[^[:alnum:]]+', ' ', 'g'))) || ' %'
  limit 1;
  if v_bad is not null then perform _fail('Please keep it friendly: your post has a word we do not allow.', 'body'); end if;
  v_key := md5(lower(regexp_replace(v_body, '\s+', ' ', 'g')));
  if exists (select 1 from posts o where md5(lower(regexp_replace(o.body, '\s+', ' ', 'g'))) = v_key) then
    perform _fail('This post is already on HalalPinIt.', 'body');
  end if;
  if not b.trusted and (select count(*) from posts o where o.blogger_id = me and o.review = 'waiting') >= s.waiting_max then
    perform _fail(format('You have %s posts waiting for a check. You can write more once they are looked at.', s.waiting_max));
  end if;
  insert into posts (blogger_id, place_id, title, body, review, hidden)
  values (me, p.id, v_title, v_body, case when b.trusted then 'live' else 'waiting' end, not b.trusted) returning * into po;
  update posts set slug = _slug(v_title) || '-' || po.id where id = po.id returning * into po;
  if b.trusted then update places set active_at = now() where id = p.id; end if;
  return _post_json(po) || jsonb_build_object('review', po.review);
end $$;

-- ---------- readers ----------

create function public.report_post(post_id bigint, reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); po posts; s settings := _settings(); v_reason text := left(btrim(coalesce(reason, '')), 300); n int;
begin
  select * into po from posts where id = post_id for update;
  if not found or po.hidden then perform _fail('That post is not up any more.', 'gone'); end if;
  if po.blogger_id = me then perform _fail('That is your own post.'); end if;
  if v_reason = '' then perform _fail('Tell us what is wrong.', 'reason'); end if;
  select count(*) into n from post_reports where user_id = me and created_at > now() - interval '1 day';
  if n >= 20 then perform _fail('That is a lot of reports for one day. Thank you! Come back tomorrow.'); end if;
  insert into post_reports (post_id, user_id, reason) values (po.id, me, v_reason) on conflict do nothing;
  select count(*) into n from post_reports r where r.post_id = po.id;
  if n >= s.report_hide then update posts set review = 'reported', hidden = true where id = po.id; end if;
  return jsonb_build_object('hidden', n >= s.report_hide);
end $$;

-- Only writers with at least one post up get a public page (and a place in the sitemap),
-- so a spammer's bio and link are never shown before an admin has seen their work.
create or replace function public.blogger_page(pen text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'penName', b.pen_name, 'bio', b.bio, 'site', b.site_url,
    'posts', coalesce((select jsonb_agg(_post_json(x.o) order by (x.o).id desc) from
      (select o from posts o where o.blogger_id = b.user_id and not o.hidden order by o.id desc limit 100) x), '[]'::jsonb))
  from bloggers b where lower(b.pen_name) = lower(pen) and b.status = 'approved'
    and exists (select 1 from posts o where o.blogger_id = b.user_id and not o.hidden)
$$;

create or replace function public.sitemap_entries() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'places', coalesce((select jsonb_agg(jsonb_build_object('slug', p.slug, 'at', p.active_at)) from places p
                        where p.status = 'confirmed'), '[]'::jsonb),
    'posts', coalesce((select jsonb_agg(jsonb_build_object('slug', po.slug, 'at', po.created_at)) from posts po
                       where _post_visible(po)), '[]'::jsonb),
    'bloggers', coalesce((select jsonb_agg(jsonb_build_object('pen', b.pen_name)) from bloggers b
                          where b.status = 'approved' and exists (select 1 from posts o where o.blogger_id = b.user_id and not o.hidden)), '[]'::jsonb))
$$;

-- ---------- admin ----------

/** Approve: the post goes up, its reports are cleared, and the writer may become trusted. Reject: it stays down. */
create function public.admin_review_post(post_id bigint, approve boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); po posts; s settings := _settings(); n int;
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  select * into po from posts where id = post_id for update;
  if not found then perform _fail('That post is gone.'); end if;
  if approve then
    update posts set review = 'live', hidden = false where id = po.id;
    delete from post_reports r where r.post_id = po.id;
    update places set active_at = now() where id = po.place_id;
    select count(*) into n from posts o where o.blogger_id = po.blogger_id and o.review = 'live';
    if n >= s.trust_after then update bloggers set trusted = true where user_id = po.blogger_id; end if;
  else
    update posts set review = case when po.review = 'waiting' then 'rejected' else 'hidden' end, hidden = true where id = po.id;
  end if;
  return jsonb_build_object('slug', po.slug);
end $$;

create or replace function public.admin_set_post_hidden(post_id bigint, hidden boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := _me();
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  update posts set hidden = admin_set_post_hidden.hidden, review = case when admin_set_post_hidden.hidden then 'hidden' else 'live' end
  where id = post_id;
  if not admin_set_post_hidden.hidden then delete from post_reports r where r.post_id = admin_set_post_hidden.post_id; end if;
end $$;

create function public.admin_set_trusted(user_id uuid, trusted boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := _me();
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  update bloggers b set trusted = admin_set_trusted.trusted where b.user_id = admin_set_trusted.user_id;
  if not found then perform _fail('No such writer.'); end if;
end $$;

/** One word or phrase per line (or comma). Replaces the whole list. */
create function public.admin_set_banned_words(words text) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := _me();
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  delete from banned_words where true;
  insert into banned_words (word)
  select distinct lower(btrim(w)) from regexp_split_to_table(coalesce(words, ''), E'[\n,]') w where btrim(w) <> ''
  on conflict do nothing;
end $$;

create or replace function public.admin_queue() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := _me();
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  return jsonb_build_object(
    'claims', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'note', c.note, 'phone', c.phone, 'createdAt', c.created_at,
        'user', pr.name, 'email', u.email, 'placeId', p.id, 'placeName', p.name, 'placeSlug', p.slug, 'address', p.address,
        'proof', c.proof)
        order by c.created_at)
      from owner_claims c join profiles pr on pr.id = c.user_id join auth.users u on u.id = c.user_id join places p on p.id = c.place_id
      where c.status = 'pending'), '[]'::jsonb),
    'bloggers', coalesce((select jsonb_agg(jsonb_build_object('userId', b.user_id, 'penName', b.pen_name, 'bio', b.bio,
        'site', b.site_url, 'status', b.status, 'trusted', b.trusted, 'user', pr.name, 'email', u.email, 'createdAt', b.created_at,
        'live', (select count(*) from posts o where o.blogger_id = b.user_id and o.review = 'live'),
        'waiting', (select count(*) from posts o where o.blogger_id = b.user_id and o.review = 'waiting'))
        order by b.created_at desc)
      from bloggers b join profiles pr on pr.id = b.user_id join auth.users u on u.id = b.user_id), '[]'::jsonb),
    'review', coalesce((select jsonb_agg(_post_json(po) || jsonb_build_object('review', po.review, 'body', po.body, 'trusted', b.trusted,
        'reports', coalesce((select jsonb_agg(r.reason order by r.created_at) from post_reports r where r.post_id = po.id), '[]'::jsonb))
        order by po.id)
      from posts po join bloggers b on b.user_id = po.blogger_id where po.review in ('waiting', 'reported')), '[]'::jsonb),
    'posts', coalesce((select jsonb_agg(_post_json(x.po) || jsonb_build_object('hidden', (x.po).hidden, 'review', (x.po).review,
        'reports', (select count(*) from post_reports r where r.post_id = (x.po).id)) order by (x.po).id desc)
      from (select po from posts po order by po.id desc limit 100) x), '[]'::jsonb),
    'bannedWords', coalesce((select string_agg(w.word, E'\n' order by w.word) from banned_words w), ''),
    'settings', (select jsonb_build_object('trustAfter', s.trust_after, 'reportHide', s.report_hide, 'maxLinks', s.max_links) from settings s));
end $$;

revoke execute on function public.report_post(bigint, text), public.admin_review_post(bigint, boolean),
  public.admin_set_trusted(uuid, boolean), public.admin_set_banned_words(text) from public, anon, authenticated;
grant execute on function public.report_post(bigint, text), public.admin_review_post(bigint, boolean),
  public.admin_set_trusted(uuid, boolean), public.admin_set_banned_words(text) to authenticated;
