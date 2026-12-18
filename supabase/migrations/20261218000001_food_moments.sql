-- Food Moments: anyone signed in shares one short moment (one dish or one meal) per place.
-- A dish name, 10 to 50 words and an optional photo. No pen name to pick: the writer record is made
-- quietly from the account name. A new writer's moments still wait for a check until they are trusted.
-- Moments are posts with kind = 'moment', so photos, reports, the admin queue and account deletion keep working.
-- Long blog posts stay readable, but new ones can only be written while settings.blog_open is on (off by default).

alter table public.settings add column blog_open boolean not null default false;

alter table public.posts add column kind text not null default 'blog' check (kind in ('blog', 'moment'));
create unique index posts_one_moment on public.posts (blogger_id, place_id) where kind = 'moment';

/** The caller's writer record, made from their account name the first time ("Aisyah", or "Aisyah 2" if taken). */
create function public._writer(me uuid) returns public.bloggers
language plpgsql security definer set search_path = public as $$
declare b bloggers; v_name text; v_pen text; i int := 1;
begin
  select * into b from bloggers where user_id = me;
  if found then return b; end if;
  select left(_clean(pr.name), 40) into v_name from profiles pr where pr.id = me;
  if coalesce(v_name, '') = '' then v_name := 'Food lover'; end if;
  v_pen := v_name;
  while exists (select 1 from bloggers o where lower(o.pen_name) = lower(v_pen)) loop
    i := i + 1;
    v_pen := v_name || ' ' || i;
  end loop;
  insert into bloggers (user_id, pen_name, status, decided_at) values (me, v_pen, 'approved', now()) returning * into b;
  return b;
end $$;

/**
 * Checks a photo: image = { data: 'data:image/jpeg;base64,…', width, height }. JPEG, PNG or WebP, at most 500 KB,
 * and the bytes must really be that kind of image. No photo gives nulls.
 */
create function public._check_image(image jsonb, out mime text, out bytes bytea, out w int, out h int)
language plpgsql immutable set search_path = public as $$
declare v_url text;
begin
  if image is null or jsonb_typeof(image) <> 'object' or coalesce(image ->> 'data', '') = '' then return; end if;
  v_url := image ->> 'data';
  if length(v_url) > 700000 or v_url !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$' then
    perform _fail('That photo is too big or not an image. Try another one.', 'image');
  end if;
  mime := substring(v_url from '^data:(image/[a-z]+);');
  bytes := decode(substring(v_url from ',(.*)$'), 'base64');
  if length(bytes) > 512000 or not (
       (mime = 'image/jpeg' and substring(bytes from 1 for 3) = '\xffd8ff'::bytea)
    or (mime = 'image/png' and substring(bytes from 1 for 8) = '\x89504e470d0a1a0a'::bytea)
    or (mime = 'image/webp' and substring(bytes from 1 for 4) = '\x52494646'::bytea and substring(bytes from 9 for 4) = '\x57454250'::bytea)) then
    perform _fail('That photo is too big or not an image. Try another one.', 'image');
  end if;
  if coalesce(image ->> 'width', '') !~ '^[0-9]{1,4}$' or coalesce(image ->> 'height', '') !~ '^[0-9]{1,4}$' then
    perform _fail('That photo is too big or not an image. Try another one.', 'image');
  end if;
  w := (image ->> 'width')::int; h := (image ->> 'height')::int;
  if w not between 1 and 4000 or h not between 1 and 4000 then
    perform _fail('That photo is too big or not an image. Try another one.', 'image');
  end if;
end $$;

/**
 * Shares the caller's Food Moment at a place, or changes it: there is one per person per place.
 * A new writer's moment (and a changed one) waits for a check; a trusted writer's goes up at once.
 * remove_image takes the photo off when no new one is given.
 */
create function public.save_moment(place_id bigint, dish text, body text, image jsonb default null, remove_image boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := _me(); p places := _live(place_id); s settings := _settings(); b bloggers; mine posts; po posts;
  v_dish text := _clean(dish); v_body text := _clean(body); v_words int; v_bad text; v_key text;
  v_mime text; v_bytes bytea; v_w int; v_h int;
begin
  b := _writer(me);
  if b.status = 'rejected' then perform _fail('Your writing on HalalPinIt has been paused.'); end if;
  if length(v_dish) not between 2 and 60 then perform _fail('Name the dish or meal (2 to 60 characters).', 'dish'); end if;
  v_words := coalesce(array_length(regexp_split_to_array(nullif(v_body, ''), ' '), 1), 0);
  if v_words not between 10 and 50 then perform _fail(format('Write 10 to 50 words (now %s).', v_words), 'body'); end if;
  if (v_dish || ' ' || v_body) ~* '(https?://|www\.)' then perform _fail('Please leave out web links.', 'body'); end if;
  -- Whole words only, ignoring case and punctuation: "scam" is caught, "scampi" is not.
  select w.word into v_bad from banned_words w
  where ' ' || btrim(lower(regexp_replace(v_dish || ' ' || v_body, '[^[:alnum:]]+', ' ', 'g'))) || ' '
        like '% ' || btrim(lower(regexp_replace(w.word, '[^[:alnum:]]+', ' ', 'g'))) || ' %'
  limit 1;
  if v_bad is not null then perform _fail('Please keep it friendly: your Food Moment has a word we do not allow.', 'body'); end if;

  select * into mine from posts o where o.blogger_id = me and o.place_id = p.id and o.kind = 'moment' for update;
  v_key := md5(lower(v_body));
  if exists (select 1 from posts o where (mine.id is null or o.id <> mine.id)
             and md5(lower(regexp_replace(o.body, '\s+', ' ', 'g'))) = v_key) then
    perform _fail('This Food Moment is already on HalalPinIt.', 'body');
  end if;
  select c.mime, c.bytes, c.w, c.h into v_mime, v_bytes, v_w, v_h from _check_image(image) c;

  if mine.id is null then
    perform _rate(me, 'post');
    if not b.trusted and (select count(*) from posts o where o.blogger_id = me and o.review = 'waiting') >= s.waiting_max then
      perform _fail(format('You have %s Food Moments waiting for a check. You can share more once they are looked at.', s.waiting_max));
    end if;
    insert into posts (blogger_id, place_id, title, body, kind, review, hidden)
    values (me, p.id, v_dish, v_body, 'moment', case when b.trusted then 'live' else 'waiting' end, not b.trusted) returning * into po;
    update posts set slug = _slug(v_dish) || '-' || po.id where id = po.id returning * into po;
  else
    -- A trusted writer's live moment stays up when changed; anything else goes (back) to a check.
    update posts set title = v_dish, body = v_body,
      review = case when b.trusted and mine.review = 'live' then 'live' else 'waiting' end,
      hidden = not (b.trusted and mine.review = 'live')
    where id = mine.id returning * into po;
  end if;
  if v_bytes is not null then
    insert into post_images (post_id, data, mime, width, height, caption) values (po.id, v_bytes, v_mime, v_w, v_h, '')
    on conflict (post_id) do update set data = excluded.data, mime = excluded.mime, width = excluded.width,
      height = excluded.height, caption = '', created_at = now();
  elsif coalesce(remove_image, false) then
    delete from post_images i where i.post_id = po.id;
  end if;
  if po.review = 'live' then update places set active_at = now() where id = p.id; end if;
  return _post_json(po) || jsonb_build_object('review', po.review);
end $$;

-- Long blog posts: only while blog_open is on. The old function stays, under another name, for that.
alter function public.create_post(bigint, text, text, jsonb) rename to _create_blog_post;
revoke execute on function public._create_blog_post(bigint, text, text, jsonb) from public, anon, authenticated;

create function public.create_post(place_id bigint, title text, body text, image jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform _me();
  if not (_settings()).blog_open then
    perform _fail('Blog posts have become Food Moments: share one dish or meal at the place instead.');
  end if;
  return _create_blog_post(place_id, title, body, image);
end $$;

-- Posts as before, plus their kind; a moment carries its whole (short) text.
create or replace function public._post_json(po public.posts) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', po.id, 'slug', po.slug, 'title', po.title, 'kind', po.kind,
    'excerpt', left(_post_plain(po.body), 180),
    'body', case when po.kind = 'moment' then po.body end,
    'penName', b.pen_name, 'placeId', pl.id, 'placeName', pl.name, 'placeSlug', pl.slug,
    'image', (select jsonb_build_object('w', i.width, 'h', i.height, 'caption', i.caption,
                'src', format('/img/post/%s.%s', po.id, case i.mime when 'image/png' then 'png' when 'image/webp' then 'webp' else 'jpg' end))
              from post_images i where i.post_id = po.id),
    'createdAt', po.created_at)
  from bloggers b, places pl where b.user_id = po.blogger_id and pl.id = po.place_id
$$;

-- A place's Food Moments first (newest first), then its older blog posts.
create or replace function public.posts_for_place(place_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(_post_json(x.po) order by ((x.po).kind = 'moment') desc, (x.po).id desc), '[]'::jsonb)
  from (select po from posts po where po.place_id = posts_for_place.place_id and _post_visible(po)
        order by (po.kind = 'moment') desc, po.id desc limit 50) x
$$;

-- Moments are too short to stand alone in search: their place pages carry them instead.
create or replace function public.sitemap_entries() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'places', coalesce((select jsonb_agg(jsonb_build_object('slug', p.slug, 'at', p.active_at)) from places p
                        where p.status = 'confirmed'), '[]'::jsonb),
    'posts', coalesce((select jsonb_agg(jsonb_build_object('slug', po.slug, 'at', po.created_at)) from posts po
                       where po.kind = 'blog' and _post_visible(po)), '[]'::jsonb),
    'bloggers', coalesce((select jsonb_agg(jsonb_build_object('pen', b.pen_name)) from bloggers b
                          where b.status = 'approved' and exists (select 1 from posts o where o.blogger_id = b.user_id
                            and o.kind = 'blog' and not o.hidden)), '[]'::jsonb))
$$;

-- Merging a place listed twice: keep to one Food Moment per person.
create or replace function public.admin_merge_place(keep_id bigint, drop_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); k places; d places;
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  if keep_id = drop_id then perform _fail('Choose two different places.'); end if;
  k := _live(keep_id);
  d := _live(drop_id);
  insert into favourites (user_id, place_id, created_at) select f.user_id, k.id, f.created_at from favourites f where f.place_id = d.id
    on conflict do nothing;
  delete from favourites where place_id = d.id;
  insert into worth (place_id, user_id, level, created_at) select k.id, w.user_id, w.level, w.created_at from worth w where w.place_id = d.id
    on conflict do nothing;
  delete from worth where place_id = d.id;
  -- One Food Moment per person per place: someone with one at both keeps the one at the kept place.
  delete from posts o where o.place_id = d.id and o.kind = 'moment'
    and exists (select 1 from posts x where x.place_id = k.id and x.kind = 'moment' and x.blogger_id = o.blogger_id);
  update posts set place_id = k.id where place_id = d.id;
  update flags set status = 'done', decided_at = now() where place_id = d.id and status in ('open', 'admin');
  update places set merged_into = k.id, active_at = now() where id = d.id;
  update places set active_at = now() where id = k.id;
  perform _remove(d.id, 'duplicate', format('Listed twice: same as %s', k.name));
end $$;

revoke execute on function public._writer(uuid), public._check_image(jsonb),
  public.save_moment(bigint, text, text, jsonb, boolean), public.create_post(bigint, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.save_moment(bigint, text, text, jsonb, boolean), public.create_post(bigint, text, text, jsonb) to authenticated;
