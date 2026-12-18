-- Community photos of the outside of a place (food places, and mosques and musollahs by their key),
-- kept honest by votes:
--   up to 3 photos per place, one per person;
--   a new photo is confirmed at 10 up-votes and deleted for good at 5 down-votes;
--   a confirmed photo is deleted at 15 down-votes;
--   2 "inappropriate" down-votes hide it at once (held) until an admin keeps or deletes it.
-- A down-vote needs a reason. Food Moment photos (already checked when posted) only get flags:
-- 5 flags delete the photo, 2 "inappropriate" hold it for an admin.
-- Mosques and musollahs come from files in the app, so they are named by pray_key, the app's prayKey(): 'name|lat|lng'.

create table public.photos (
  id bigint generated always as identity primary key,
  place_id bigint references public.places (id) on delete cascade,
  pray_key text check (pray_key is null or length(pray_key) between 3 and 200),
  user_id uuid not null references public.profiles (id) on delete cascade,
  data bytea not null,
  mime text not null check (mime in ('image/jpeg', 'image/png', 'image/webp')),
  width int not null check (width between 1 and 4000),
  height int not null check (height between 1 and 4000),
  status text not null default 'new' check (status in ('new', 'confirmed', 'held')),
  created_at timestamptz not null default now(),
  confirmed_at timestamptz,
  check ((place_id is null) <> (pray_key is null))
);
create unique index photos_one_per_place on public.photos (place_id, user_id) where place_id is not null;
create unique index photos_one_per_pray on public.photos (pray_key, user_id) where pray_key is not null;
create index photos_user on public.photos (user_id, created_at);
alter table public.photos enable row level security;
revoke all on public.photos from anon, authenticated;

create table public.photo_votes (
  photo_id bigint not null references public.photos (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  up boolean not null,
  reason text check (reason in ('wrong_place', 'not_outside', 'unclear', 'inappropriate', 'other')),
  created_at timestamptz not null default now(),
  primary key (photo_id, user_id),
  check (up or reason is not null)
);
create index photo_votes_user on public.photo_votes (user_id, created_at);
alter table public.photo_votes enable row level security;
revoke all on public.photo_votes from anon, authenticated;

alter table public.post_images add column held boolean not null default false;
create table public.post_image_flags (
  post_id bigint not null references public.posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  reason text not null check (reason in ('wrong_place', 'not_outside', 'unclear', 'inappropriate', 'other')),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index post_image_flags_user on public.post_image_flags (user_id, created_at);
alter table public.post_image_flags enable row level security;
revoke all on public.post_image_flags from anon, authenticated;

/** The photos shown at a place (never held ones): confirmed first, then the newest. */
create function public.photos_for(place_id bigint default null, pray_key text default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'photos', coalesce((select jsonb_agg(jsonb_build_object(
        'id', ph.id, 'w', ph.width, 'h', ph.height, 'status', ph.status,
        'src', format('/img/photo/%s.%s', ph.id, case ph.mime when 'image/png' then 'png' when 'image/webp' then 'webp' else 'jpg' end),
        'ups', (select count(*) from photo_votes v where v.photo_id = ph.id and v.up),
        'downs', (select count(*) from photo_votes v where v.photo_id = ph.id and not v.up),
        'need', case when ph.status = 'confirmed' then 15 else 10 end,
        'mine', auth.uid() is not null and ph.user_id = auth.uid(),
        'myVote', (select case when v.up then 'up' else 'down' end from photo_votes v where v.photo_id = ph.id and v.user_id = auth.uid()),
        'createdAt', ph.created_at)
      order by (ph.status = 'confirmed') desc, ph.id desc)
      from photos ph
      where ph.status <> 'held'
        and (ph.place_id = photos_for.place_id or ph.pray_key = photos_for.pray_key)), '[]'::jsonb),
    'canAdd', (select count(*) < 3 from photos ph where ph.place_id = photos_for.place_id or ph.pray_key = photos_for.pray_key)
      and not exists (select 1 from photos ph where (ph.place_id = photos_for.place_id or ph.pray_key = photos_for.pray_key)
                        and auth.uid() is not null and ph.user_id = auth.uid()))
$$;

/** Adds the caller's outside photo of a food place (place_id) or a mosque or musollah (pray_key). */
create function public.add_photo(place_id bigint default null, pray_key text default null, image jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); v_key text := nullif(btrim(coalesce(pray_key, '')), ''); v_mime text; v_bytes bytea; v_w int; v_h int;
begin
  if (add_photo.place_id is null) = (v_key is null) then perform _fail('Choose one place for the photo.'); end if;
  if add_photo.place_id is not null then perform _live(add_photo.place_id); end if;
  if v_key is not null and length(v_key) not between 3 and 200 then perform _fail('That place could not be found.'); end if;
  if image is null or coalesce(image ->> 'data', '') = '' then perform _fail('Take or choose a photo first.', 'image'); end if;
  perform pg_advisory_xact_lock(hashtext(coalesce(add_photo.place_id::text, v_key)));
  if exists (select 1 from photos ph where (ph.place_id = add_photo.place_id or ph.pray_key = v_key) and ph.user_id = me) then
    perform _fail('You have already added a photo here. Others can add theirs.');
  end if;
  if (select count(*) from photos ph where ph.place_id = add_photo.place_id or ph.pray_key = v_key) >= 3 then
    perform _fail('This place already has 3 photos. If one is wrong, vote it down.');
  end if;
  perform _rate(me, 'photo');
  select c.mime, c.bytes, c.w, c.h into v_mime, v_bytes, v_w, v_h from _check_image(image) c;
  insert into photos (place_id, pray_key, user_id, data, mime, width, height) values (add_photo.place_id, v_key, me, v_bytes, v_mime, v_w, v_h);
  return photos_for(add_photo.place_id, v_key);
end $$;

/** Up or down on someone else's photo (a down needs a reason), then the rules above. */
create function public.vote_photo(photo_id bigint, up boolean, reason text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); ph photos; v_ups int; v_downs int; v_rude int;
begin
  select * into ph from photos where id = vote_photo.photo_id for update;
  if not found or ph.status = 'held' then perform _fail('That photo is not shown any more.', 'gone'); end if;
  if ph.user_id = me then perform _fail('You cannot vote on your own photo.'); end if;
  if up is null then perform _fail('Choose up or down.'); end if;
  if not up and (reason is null or reason not in ('wrong_place', 'not_outside', 'unclear', 'inappropriate', 'other')) then
    perform _fail('Tell us what is wrong with the photo.', 'reason');
  end if;
  if not exists (select 1 from photo_votes v where v.photo_id = ph.id and v.user_id = me) then perform _rate(me, 'vote'); end if;
  insert into photo_votes (photo_id, user_id, up, reason) values (ph.id, me, up, case when up then null else reason end)
  on conflict on constraint photo_votes_pkey do update set up = excluded.up, reason = excluded.reason, created_at = now();
  select count(*) filter (where v.up), count(*) filter (where not v.up), count(*) filter (where v.reason = 'inappropriate')
    into v_ups, v_downs, v_rude from photo_votes v where v.photo_id = ph.id;
  if v_rude >= 2 then
    update photos set status = 'held' where id = ph.id;
  elsif (ph.status = 'new' and v_downs >= 5) or (ph.status = 'confirmed' and v_downs >= 15) then
    delete from photos where id = ph.id;
  elsif ph.status = 'new' and v_ups >= 10 then
    update photos set status = 'confirmed', confirmed_at = now() where id = ph.id;
  end if;
  return photos_for(ph.place_id, ph.pray_key);
end $$;

/** One photo's bytes, for /img/photo/<id>.<ext>: only while it is shown. */
create function public.photo_image(photo_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('mime', ph.mime, 'data', translate(encode(ph.data, 'base64'), chr(10), ''))
  from photos ph where ph.id = photo_image.photo_id and ph.status <> 'held'
$$;

/** Flags a Food Moment's (or blog post's) photo: 5 flags delete it, 2 "inappropriate" hold it for an admin. */
create function public.flag_post_image(post_id bigint, reason text) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); po posts; v_all int; v_rude int;
begin
  select * into po from posts where id = flag_post_image.post_id;
  if not found or not exists (select 1 from post_images i where i.post_id = po.id and not i.held) then
    perform _fail('That photo is not shown any more.', 'gone');
  end if;
  if po.blogger_id = me then perform _fail('You cannot flag your own photo. You can change it instead.'); end if;
  if reason is null or reason not in ('wrong_place', 'not_outside', 'unclear', 'inappropriate', 'other') then
    perform _fail('Tell us what is wrong with the photo.', 'reason');
  end if;
  if not exists (select 1 from post_image_flags f where f.post_id = po.id and f.user_id = me) then perform _rate(me, 'vote'); end if;
  insert into post_image_flags (post_id, user_id, reason) values (po.id, me, reason)
  on conflict on constraint post_image_flags_pkey do update set reason = excluded.reason, created_at = now();
  select count(*), count(*) filter (where f.reason = 'inappropriate') into v_all, v_rude from post_image_flags f where f.post_id = po.id;
  if v_rude >= 2 then
    update post_images set held = true where post_images.post_id = po.id;
  elsif v_all >= 5 then
    delete from post_images where post_images.post_id = po.id;
    delete from post_image_flags where post_image_flags.post_id = po.id;
  end if;
end $$;

-- A held photo is not served, and posts leave it out.
create or replace function public.post_image(post_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('mime', i.mime, 'data', translate(encode(i.data, 'base64'), chr(10), ''))
  from posts po join post_images i on i.post_id = po.id
  where po.id = post_image.post_id and _post_visible(po) and not i.held
$$;

create or replace function public._post_json(po public.posts) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', po.id, 'slug', po.slug, 'title', po.title, 'kind', po.kind,
    'excerpt', left(_post_plain(po.body), 180),
    'body', case when po.kind = 'moment' then po.body end,
    'penName', b.pen_name, 'placeId', pl.id, 'placeName', pl.name, 'placeSlug', pl.slug,
    'image', (select jsonb_build_object('w', i.width, 'h', i.height, 'caption', i.caption,
                'src', format('/img/post/%s.%s', po.id, case i.mime when 'image/png' then 'png' when 'image/webp' then 'webp' else 'jpg' end))
              from post_images i where i.post_id = po.id and not i.held),
    'createdAt', po.created_at)
  from bloggers b, places pl where b.user_id = po.blogger_id and pl.id = po.place_id
$$;

-- Admin: photos held as inappropriate, to keep or delete.
create function public.admin_photos() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not _is_admin(_me()) then perform _fail('Admins only.'); end if;
  return jsonb_build_object(
    'photos', coalesce((select jsonb_agg(jsonb_build_object(
        'id', ph.id, 'placeId', ph.place_id, 'placeName', pl.name, 'prayKey', ph.pray_key,
        'by', (select name from profiles where id = ph.user_id), 'createdAt', ph.created_at,
        'reasons', (select jsonb_object_agg(r, n) from (select coalesce(v.reason, 'up') as r, count(*) as n from photo_votes v where v.photo_id = ph.id group by 1) z),
        'src', 'data:' || ph.mime || ';base64,' || translate(encode(ph.data, 'base64'), chr(10), '')) order by ph.id)
      from photos ph left join places pl on pl.id = ph.place_id where ph.status = 'held'), '[]'::jsonb),
    'postImages', coalesce((select jsonb_agg(jsonb_build_object(
        'postId', po.id, 'title', po.title, 'placeName', pl.name, 'by', b.pen_name,
        'reasons', (select jsonb_object_agg(f.reason, n) from (select reason, count(*) as n from post_image_flags where post_id = po.id group by 1) f),
        'src', 'data:' || i.mime || ';base64,' || translate(encode(i.data, 'base64'), chr(10), '')) order by po.id)
      from post_images i join posts po on po.id = i.post_id join places pl on pl.id = po.place_id join bloggers b on b.user_id = po.blogger_id
      where i.held), '[]'::jsonb));
end $$;

/** Admin: keep a held photo (its "inappropriate" votes are cleared) or delete it. Delete works on any photo. */
create function public.admin_photo(photo_id bigint, keep boolean) returns void
language plpgsql security definer set search_path = public as $$
declare ph photos;
begin
  if not _is_admin(_me()) then perform _fail('Admins only.'); end if;
  select * into ph from photos where id = admin_photo.photo_id;
  if not found then perform _fail('That photo has already gone.', 'gone'); end if;
  if keep then
    delete from photo_votes v where v.photo_id = ph.id and v.reason = 'inappropriate';
    update photos set status = case when confirmed_at is null then 'new' else 'confirmed' end where id = ph.id;
  else
    delete from photos where id = ph.id;
  end if;
end $$;

create function public.admin_keep_post_image(post_id bigint, keep boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not _is_admin(_me()) then perform _fail('Admins only.'); end if;
  if keep then
    delete from post_image_flags f where f.post_id = admin_keep_post_image.post_id;
    update post_images set held = false where post_images.post_id = admin_keep_post_image.post_id;
  else
    delete from post_images where post_images.post_id = admin_keep_post_image.post_id;
    delete from post_image_flags f where f.post_id = admin_keep_post_image.post_id;
  end if;
end $$;

-- Daily limits: 10 photos a day; photo votes and flags count toward votes.
create or replace function public._rate(me uuid, what text) returns void
language plpgsql security definer set search_path = public as $$
declare s settings := _settings(); n int;
begin
  if what = 'pin' then
    if not _is_admin(me) then -- admins can pin without a limit
      select count(*) into n from places where created_by = me and created_at > now() - interval '1 day';
      if n >= s.pins_per_day then perform _fail(format('You can pin up to %s places a day. Come back tomorrow!', s.pins_per_day)); end if;
    end if;
  elsif what = 'vote' then
    select (select count(*) from badge_votes where user_id = me and created_at > now() - interval '1 day')
         + (select count(*) from worth where user_id = me and created_at > now() - interval '1 day')
         + (select count(*) from closed_reports where user_id = me and created_at > now() - interval '1 day')
         + (select count(*) from place_kinds where user_id = me and created_at > now() - interval '1 day')
         + (select count(*) from photo_votes where user_id = me and created_at > now() - interval '1 day')
         + (select count(*) from post_image_flags where user_id = me and created_at > now() - interval '1 day') into n;
    if n >= s.votes_per_day then perform _fail('That is a lot of votes for one day. Come back tomorrow!'); end if;
  elsif what = 'post' then
    select count(*) into n from posts where blogger_id = me and created_at > now() - interval '1 day';
    if n >= s.posts_per_day then perform _fail('That is enough posts for today. Come back tomorrow!'); end if;
  elsif what = 'photo' then
    select count(*) into n from photos where user_id = me and created_at > now() - interval '1 day';
    if n >= 10 then perform _fail('You can add up to 10 photos a day. Come back tomorrow!'); end if;
  end if;
end $$;

-- Merging a place listed twice also moves its photos (someone with one at both keeps the kept place's).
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
  -- "What kind of place is this?": one answer per person; someone who answered at both keeps the kept place's.
  insert into place_kinds (place_id, user_id, kinds, created_at) select k.id, x.user_id, x.kinds, x.created_at from place_kinds x where x.place_id = d.id
    on conflict do nothing;
  delete from place_kinds where place_id = d.id;
  -- Outside photos: one per person per place.
  delete from photos ph where ph.place_id = d.id and exists (select 1 from photos x where x.place_id = k.id and x.user_id = ph.user_id);
  update photos set place_id = k.id where place_id = d.id;
  -- One Food Moment per person per place: someone with one at both keeps the one at the kept place.
  delete from posts o where o.place_id = d.id and o.kind = 'moment'
    and exists (select 1 from posts x where x.place_id = k.id and x.kind = 'moment' and x.blogger_id = o.blogger_id);
  update posts set place_id = k.id where place_id = d.id;
  update flags set status = 'done', decided_at = now() where place_id = d.id and status in ('open', 'admin');
  update places set merged_into = k.id, active_at = now() where id = d.id;
  update places set active_at = now() where id = k.id;
  perform _remove(d.id, 'duplicate', format('Listed twice: same as %s', k.name));
end $$;

revoke execute on function public.photos_for(bigint, text), public.add_photo(bigint, text, jsonb), public.vote_photo(bigint, boolean, text),
  public.photo_image(bigint), public.flag_post_image(bigint, text), public.admin_photos(), public.admin_photo(bigint, boolean),
  public.admin_keep_post_image(bigint, boolean) from public, anon, authenticated;
grant execute on function public.photos_for(bigint, text), public.photo_image(bigint) to anon, authenticated;
grant execute on function public.add_photo(bigint, text, jsonb), public.vote_photo(bigint, boolean, text), public.flag_post_image(bigint, text),
  public.admin_photos(), public.admin_photo(bigint, boolean), public.admin_keep_post_image(bigint, boolean) to authenticated;
