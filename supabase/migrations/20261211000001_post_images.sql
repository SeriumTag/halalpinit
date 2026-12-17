-- One photo per blog post, and simple formatting (**bold**, ## headings, lists, quotes, [links](https://…)).
-- The photo is shrunk on the writer's device and kept in its own table, so lists of posts stay small.
-- It is served at /img/post/<id>.<ext> only while the post is up; a new writer's photo waits for review with the post.

create table public.post_images (
  post_id bigint primary key references public.posts (id) on delete cascade,
  data bytea not null,
  mime text not null check (mime in ('image/jpeg', 'image/png', 'image/webp')),
  width int not null check (width between 1 and 4000),
  height int not null check (height between 1 and 4000),
  caption text not null default '',
  created_at timestamptz not null default now()
);
alter table public.post_images enable row level security;
revoke all on public.post_images from anon, authenticated;

/** Post text without the formatting marks, for excerpts and page descriptions. */
create function public._post_plain(body text) returns text
language sql immutable set search_path = public as $$
  select btrim(regexp_replace(
    regexp_replace(
      regexp_replace(
        regexp_replace(coalesce(body, ''), '\[([^\]\n]*)\]\([^)\s]*\)', '\1', 'g'),   -- [text](url) -> text
        '(^|\n)[ \t]*(#{1,3}|>|[-*]|[0-9]{1,3}[.)])[ \t]+', '\1', 'g'),                -- heading, quote and list marks
      '\*{1,2}([^*\n]+)\*{1,2}', '\1', 'g'),                                             -- **bold**, *italic*
    '\s+', ' ', 'g'))
$$;

-- Same as before, with the excerpt free of formatting marks, plus the photo's size and caption (or null).
create or replace function public._post_json(po public.posts) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', po.id, 'slug', po.slug, 'title', po.title,
    'excerpt', left(_post_plain(po.body), 180),
    'penName', b.pen_name, 'placeId', pl.id, 'placeName', pl.name, 'placeSlug', pl.slug,
    'image', (select jsonb_build_object('w', i.width, 'h', i.height, 'caption', i.caption,
                'src', format('/img/post/%s.%s', po.id, case i.mime when 'image/png' then 'png' when 'image/webp' then 'webp' else 'jpg' end))
              from post_images i where i.post_id = po.id),
    'createdAt', po.created_at)
  from bloggers b, places pl where b.user_id = po.blogger_id and pl.id = po.place_id
$$;

/**
 * Same as before, plus an optional photo: image = { data: 'data:image/jpeg;base64,…', width, height, caption }.
 * Only JPEG, PNG or WebP, at most 500 KB, and the bytes must really be that kind of image.
 */
drop function public.create_post(bigint, text, text);
create function public.create_post(place_id bigint, title text, body text, image jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := _me(); p places := _live(place_id); s settings := _settings(); b bloggers;
  v_title text := _clean(title);
  v_body text := btrim(regexp_replace(replace(coalesce(body, ''), E'\r', ''), E'\n{3,}', E'\n\n', 'g'));
  v_all text; v_key text; v_links int; v_bad text; po posts;
  v_url text; v_mime text; v_bytes bytea; v_w int; v_h int; v_caption text;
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

  if image is not null and jsonb_typeof(image) = 'object' and coalesce(image ->> 'data', '') <> '' then
    v_url := image ->> 'data';
    if length(v_url) > 700000 or v_url !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$' then
      perform _fail('That photo is too big or not an image. Try another one.', 'image');
    end if;
    v_mime := substring(v_url from '^data:(image/[a-z]+);');
    v_bytes := decode(substring(v_url from ',(.*)$'), 'base64');
    if length(v_bytes) > 512000 or not (
         (v_mime = 'image/jpeg' and substring(v_bytes from 1 for 3) = '\xffd8ff'::bytea)
      or (v_mime = 'image/png' and substring(v_bytes from 1 for 8) = '\x89504e470d0a1a0a'::bytea)
      or (v_mime = 'image/webp' and substring(v_bytes from 1 for 4) = '\x52494646'::bytea and substring(v_bytes from 9 for 4) = '\x57454250'::bytea)) then
      perform _fail('That photo is too big or not an image. Try another one.', 'image');
    end if;
    if coalesce(image ->> 'width', '') !~ '^[0-9]{1,4}$' or coalesce(image ->> 'height', '') !~ '^[0-9]{1,4}$' then
      perform _fail('That photo is too big or not an image. Try another one.', 'image');
    end if;
    v_w := (image ->> 'width')::int; v_h := (image ->> 'height')::int;
    if v_w not between 1 and 4000 or v_h not between 1 and 4000 then
      perform _fail('That photo is too big or not an image. Try another one.', 'image');
    end if;
    v_caption := _clean(image ->> 'caption');
    if length(v_caption) > 120 then perform _fail('Keep the photo caption under 120 characters.', 'caption'); end if;
  end if;

  if not b.trusted and (select count(*) from posts o where o.blogger_id = me and o.review = 'waiting') >= s.waiting_max then
    perform _fail(format('You have %s posts waiting for a check. You can write more once they are looked at.', s.waiting_max));
  end if;
  insert into posts (blogger_id, place_id, title, body, review, hidden)
  values (me, p.id, v_title, v_body, case when b.trusted then 'live' else 'waiting' end, not b.trusted) returning * into po;
  update posts set slug = _slug(v_title) || '-' || po.id where id = po.id returning * into po;
  if v_bytes is not null then
    insert into post_images (post_id, data, mime, width, height, caption) values (po.id, v_bytes, v_mime, v_w, v_h, coalesce(v_caption, ''));
  end if;
  if b.trusted then update places set active_at = now() where id = p.id; end if;
  return _post_json(po) || jsonb_build_object('review', po.review);
end $$;

/** The photo of a post that is up, for /img/post/<id>: { mime, data (base64) }, or null. */
create function public.post_image(post_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('mime', i.mime, 'data', translate(encode(i.data, 'base64'), chr(10), ''))
  from posts po join post_images i on i.post_id = po.id
  where po.id = post_image.post_id and _post_visible(po)
$$;

/** Admin: the photo of any post (also one waiting for a check), as a data URL. */
create function public.admin_post_image(post_id bigint) returns text
language plpgsql stable security definer set search_path = public as $$
declare me uuid := _me(); v text;
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  select 'data:' || i.mime || ';base64,' || translate(encode(i.data, 'base64'), chr(10), '') into v from post_images i where i.post_id = admin_post_image.post_id;
  return v;
end $$;

revoke execute on function public._post_plain(text), public.create_post(bigint, text, text, jsonb),
  public.post_image(bigint), public.admin_post_image(bigint) from public, anon, authenticated;
grant execute on function public.post_image(bigint) to anon, authenticated;
grant execute on function public.create_post(bigint, text, text, jsonb), public.admin_post_image(bigint) to authenticated;
