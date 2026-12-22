-- Branches of one chain, in the same country, share their outside photos, Food Moments and thumbs (worth it).
-- Nothing is copied: each photo, moment and thumb stays on the branch it was given at, and is shown (or added up) over
-- the chain when read. Halal status, closed reports, owner and details stay each branch's own.
-- A place's chain comes from its name (_chain_key); the pinner can choose another, and 5 matching flags correct it.

/** Singapore or Malaysia: the same rule as inSingapore() in public/shared.js (a 6-digit postal code, else south of the strait). */
create function public._country(lat float8, lng float8, address text) returns text
language sql immutable parallel safe as $$
  select case
    when btrim(coalesce(address, '')) ~ '(^|[^[:alnum:]_])[0-9]{6}$' then 'SG'
    when lat between 1.15 and 1.48 and lng between 103.59 and 104.1 and lat < (
      select s.y0 + (s.y1 - s.y0) * (lng - s.x0) / (s.x1 - s.x0)
      from (values (103.55, 1.25, 103.6, 1.32), (103.6, 1.32, 103.635, 1.355), (103.635, 1.355, 103.66, 1.385), (103.66, 1.385, 103.68, 1.42),
        (103.68, 1.42, 103.7, 1.44), (103.7, 1.44, 103.72, 1.45), (103.72, 1.45, 103.75, 1.455), (103.75, 1.455, 103.77, 1.456),
        (103.77, 1.456, 103.8, 1.465), (103.8, 1.465, 103.82, 1.47), (103.82, 1.47, 103.85, 1.455), (103.85, 1.455, 103.88, 1.425),
        (103.88, 1.425, 103.92, 1.425), (103.92, 1.425, 103.96, 1.42), (103.96, 1.42, 104, 1.415), (104, 1.415, 104.05, 1.39),
        (104.05, 1.39, 104.1, 1.37)) s (x0, y0, x1, y1)
      where lng <= s.x1 order by s.x1 limit 1) then 'SG'
    else 'MY' end
$$;

-- What an admin (or this file) says about a chain name: 'none' = not a chain, 'same' = another spelling of value,
-- 'label' = the name to show for it.
create table public.chain_rules (
  key text primary key,
  kind text not null check (kind in ('none', 'same', 'label')),
  value text not null default '',
  check (kind = 'none' or value <> '')
);
alter table public.chain_rules enable row level security;
revoke all on public.chain_rules from anon, authenticated;
insert into public.chain_rules (key, kind, value) values
  ('kfc', 'same', 'kentucky fried chicken'),
  ('bakeinc', 'same', 'bake inc'),
  ('the soup spoon union', 'same', 'the soup spoon'),
  ('pastamania pronto', 'same', 'pastamania'),
  ('pepper lunch express', 'same', 'pepper lunch'),
  ('5 western', 'none', ''),
  ('swee heng', 'same', 'swee heng bakery'),
  ('swee heng 1989 classic', 'same', 'swee heng bakery'),
  ('swee heng 1989 express', 'same', 'swee heng bakery'),
  ('swee heng 1989 signature', 'same', 'swee heng bakery'),
  ('swee heng 1989 classic bae gal', 'same', 'swee heng bakery'),
  ('crolo by swee heng', 'same', 'crolo'),
  ('polar cafe', 'same', 'polar puffs cakes'),
  ('kenny rogers roasters express', 'same', 'kenny rogers roasters'),
  ('swensens un', 'same', 'swensens'),
  ('fish co', 'same', 'fish co restaurants'),
  ('ha jun', 'same', 'ha jun korean'),
  ('haus ban mian fish soup', 'same', 'haus ban mian'),
  ('haus ban mian spinach', 'same', 'haus ban mian'),
  ('haus fish spinach soup', 'same', 'haus ban mian'),
  ('haus spinach noodles', 'same', 'haus ban mian'),
  ('kubis authentic korean cuisine', 'same', 'kubis authentic korean food'),
  ('mr teh tarik deli', 'same', 'mr teh tarik express'),
  ('mr teh tarik cafe', 'same', 'mr teh tarik express'),
  ('mr teh tarik cartel', 'same', 'mr teh tarik express'),
  ('beradik western', 'same', 'beradik'),
  ('beradik western cuisine', 'same', 'beradik'),
  ('fatty bom bom sizzle', 'same', 'fatty bom bom'),
  ('seabay delight', 'same', 'seabay delight wok delight'),
  ('seabay wok delight', 'same', 'seabay delight wok delight'),
  ('my saap saap thai', 'same', 'saap saap thai'),
  ('kaffe toast to go', 'same', 'kaffe toast'),
  ('syed cafe exclusive', 'same', 'syed cafe'),
  ('xw plus western grill', 'same', 'xw western grill'),
  ('hjh maimunah mini', 'same', 'hjh maimunah'),
  ('fitra hainanese chicken rice', 'same', 'fitra chicken rice'),
  ('taste of indonesia express', 'same', 'taste of indonesia'),
  ('alis fry grill western', 'same', 'alis fry grill'),
  ('toast roll and bae gal', 'same', 'toast roll'),
  ('6 western', 'none', ''),
  ('fusion western cuisine s5', 'none', ''),
  ('carrot cake', 'none', ''),
  ('vietnam food', 'none', ''),
  ('nasi kandar', 'none', ''),
  ('swee heng bakery', 'label', 'Swee Heng'),
  ('mr teh tarik express', 'label', 'Mr Teh Tarik'),
  ('kentucky fried chicken', 'label', 'KFC'),
  ('popeyes famous louisiana chicken', 'label', 'Popeyes'),
  ('a w', 'label', 'A&W');

/** A name made only of everyday food and place words ("Chicken Rice", "Halal Section") is no chain. */
create function public._common_name(k text) returns boolean
language sql immutable parallel safe as $$
  select not exists (select 1 from unnest(string_to_array(k, ' ')) w where w <> '' and w <> all (array[
    'the', 'and', 'to', 'of', 'n', 'halal', 'section', 'corner', 'stall', 'stalls', 'kiosk', 'canteen', 'court', 'kitchen', 'cafe', 'cafeteria', 'bakery', 'express', 'mini',
    'food', 'foods', 'ready', 'eat', 'local', 'delight', 'delights', 'cuisine', 'dishes', 'snack', 'snacks', 'fusion', 'traditional', 'authentic',
    'western', 'indian', 'muslim', 'malay', 'chinese', 'thai', 'korean', 'japanese', 'indonesian', 'vietnamese', 'asian', 'nyonya', 'peranakan',
    'drink', 'drinks', 'beverage', 'beverages', 'coffee', 'tea', 'kopi', 'teh', 'tarik', 'juice', 'fruit', 'fruits', 'dessert', 'desserts', 'ice', 'cream', 'waffle', 'waffles',
    'chicken', 'duck', 'beef', 'mutton', 'fish', 'prawn', 'seafood', 'vegetarian', 'rice', 'noodle', 'noodles', 'soup', 'porridge', 'hainanese', 'fried', 'roasted',
    'nasi', 'lemak', 'padang', 'ayam', 'penyet', 'goreng', 'campur', 'briyani', 'biryani', 'mee', 'mi', 'bee', 'hoon', 'ban', 'mian', 'laksa', 'rebus', 'soto', 'bakso',
    'yong', 'tau', 'foo', 'economy', 'economic', 'economical', 'claypot', 'mala', 'hot', 'pot', 'hotpot', 'teppan', 'teppanyaki', 'yaki', 'wok', 'prata', 'roti', 'satay', 'rojak', 'popiah',
    'burger', 'burgers', 'pizza', 'pasta', 'steak', 'grill', 'bbq', 'kebab', 'kebabs', 'sushi', 'ramen', 'warung', 'gerai', 'kedai', 'makan', 'makanan']))
$$;

/** What a chain name stands for once the rules are applied: another spelling's chain, or null for no chain. */
create function public._chain_resolve(k text) returns text
language sql stable security definer set search_path = public as $$
  select case when k is null then null
    when r.kind = 'none' then null
    when r.kind = 'same' then r.value
    when r.kind is null and _common_name(k) then null
    else k end
  from (select 1) one left join chain_rules r on r.key = k
$$;
create function public._chain_key(name text) returns text
language sql stable security definer set search_path = public as $$ select _chain_resolve(_brand_key(name)) $$;

alter table public.places add column country text not null default 'SG' check (country in ('SG', 'MY'));
alter table public.places add column chain_key text;
alter table public.places add column chain_by text not null default 'auto' check (chain_by in ('auto', 'people'));

/** Keeps country and chain right when a place is added, renamed or moved. A chain people chose is never overwritten. */
create function public._place_chain() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.country := _country(new.lat, new.lng, new.address);
  if new.chain_by = 'auto' then new.chain_key := _chain_key(new.name); end if;
  return new;
end $$;
create trigger places_chain before insert or update of name, lat, lng, address, chain_key, chain_by on public.places
  for each row execute function public._place_chain();
update public.places set chain_by = 'auto';
create index places_chain_key on public.places (country, chain_key) where status <> 'removed' and chain_key is not null;
drop index if exists public.places_brand;

/** A place and the other branches of its chain in its country. Just the place itself when it has no chain. */
create function public._branches(pid bigint) returns setof bigint
language sql stable security definer set search_path = public as $$
  select pid where pid is not null
  union
  select b.id from places p join places b on b.country = p.country and b.chain_key = p.chain_key and b.status <> 'removed' and b.chain_key is not null
  where p.id = pid
$$;

/** Which branch something came from, for its small tag. */
create function public._branch_tag(pid bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', p.id, 'name', p.name, 'address', p.address, 'level', p.level, 'lat', p.lat, 'lng', p.lng) from places p where p.id = pid
$$;

/** The name to show for a chain: its label, else the name most branches use, without the "@ mall" and "Pte Ltd" parts. */
create function public._chain_name(k text, c text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select r.value from chain_rules r where r.key = k and r.kind = 'label'),
    (select mode() within group (order by regexp_replace(regexp_replace(p.name, '(\s*@|\s+\(|\s+-\s+|\s+\|\s+).*$', ''), '\s+(management\s+)?(pte\.?\s*ltd\.?|sdn\.?\s*bhd\.?)$', '', 'i'))
       from places p where p.chain_key = k and p.country = c and p.status <> 'removed'),
    initcap(k))
$$;

/** { key, name, branches } of a place's chain, or null when it has no other branch. */
create function public._chain_json(p public.places) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when n > 1 then jsonb_build_object('key', p.chain_key, 'name', _chain_name(p.chain_key, p.country), 'branches', n, 'country', p.country) end
  from (select count(*) as n from places b where b.country = p.country and b.chain_key = p.chain_key and b.status <> 'removed') x
$$;

/** Chains on the map in the country of a spot, for the pin form and the flag. exact = the chain this name is. */
create function public.find_chains(q text, lat float8, lng float8, address text default '') returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_key text := _brand_key(left(q, 200)); v_chain text := _chain_key(left(q, 200)); c text := _country(lat, lng, address);
begin
  if length(coalesce(v_key, '')) < 2 then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('key', x.k, 'name', _chain_name(x.k, c), 'branches', x.n, 'country', c,
      'exact', x.exact, 'near', x.near) order by x.exact desc, x.near desc, x.n desc, x.k)
    from (
      select g.k, g.n, coalesce(g.k = v_chain, false) as exact, (g.near or (g.n > 1 and starts_with(v_key || ' ', g.k || ' '))) as near
      from (select p.chain_key as k, count(*) as n,
              -- Another spelling first in the name: "KFC Beach Road" may be a branch of Kentucky Fried Chicken.
              p.chain_key in (select r.value from chain_rules r where r.kind = 'same' and starts_with(v_key || ' ', r.key || ' ')) as near
            from places p
            where p.country = c and p.status <> 'removed' and p.chain_key is not null group by 1) g
      where g.k = v_chain or g.near or strpos(g.k, v_key) > 0 or (g.n > 1 and starts_with(v_key || ' ', g.k || ' '))
        or exists (select 1 from chain_rules r where r.key = g.k and r.kind = 'label' and lower(r.value) like '%' || v_key || '%')
      order by 3 desc, 4 desc, g.n desc, g.k limit 8) x), '[]'::jsonb);
end $$;

-- ---------- photos ----------

/** The photos shown at a place (never held ones), from all its branches: confirmed first, then the newest. */
create or replace function public.photos_for(place_id bigint default null, pray_key text default null) returns jsonb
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
        'from', case when ph.place_id <> photos_for.place_id then _branch_tag(ph.place_id) end,
        'createdAt', ph.created_at)
      order by (ph.status = 'confirmed') desc, ph.id desc)
      from photos ph
      where ph.status <> 'held'
        and (ph.place_id in (select _branches(photos_for.place_id)) or ph.pray_key = photos_for.pray_key)), '[]'::jsonb),
    'canAdd', (select count(*) < 3 from photos ph where ph.place_id in (select _branches(photos_for.place_id)) or ph.pray_key = photos_for.pray_key)
      and not exists (select 1 from photos ph where (ph.place_id in (select _branches(photos_for.place_id)) or ph.pray_key = photos_for.pray_key)
                        and auth.uid() is not null and ph.user_id = auth.uid()))
$$;

/** Adds the caller's outside photo. A chain has 3 in all, one per person, whichever branch they were taken at. */
create or replace function public.add_photo(place_id bigint default null, pray_key text default null, image jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); v_key text := nullif(btrim(coalesce(pray_key, '')), ''); v_mime text; v_bytes bytea; v_w int; v_h int; p places; v_ids bigint[] := '{}';
begin
  if (add_photo.place_id is null) = (v_key is null) then perform _fail('Choose one place for the photo.'); end if;
  if add_photo.place_id is not null then p := _live(add_photo.place_id); end if;
  if v_key is not null and length(v_key) not between 3 and 200 then perform _fail('That place could not be found.'); end if;
  if image is null or coalesce(image ->> 'data', '') = '' then perform _fail('Take or choose a photo first.', 'image'); end if;
  perform pg_advisory_xact_lock(hashtext(coalesce(p.country || ':' || p.chain_key, add_photo.place_id::text, v_key)));
  if p.id is not null then v_ids := array(select _branches(p.id)); end if;
  if exists (select 1 from photos ph where (ph.place_id = any (v_ids) or ph.pray_key = v_key) and ph.user_id = me) then
    perform _fail(case when cardinality(v_ids) > 1 then 'You have already added a photo for this chain. Others can add theirs.' else 'You have already added a photo here. Others can add theirs.' end);
  end if;
  if (select count(*) from photos ph where ph.place_id = any (v_ids) or ph.pray_key = v_key) >= 3 then
    perform _fail(case when cardinality(v_ids) > 1 then 'This chain already has 3 photos. If one is wrong, vote it down.' else 'This place already has 3 photos. If one is wrong, vote it down.' end);
  end if;
  perform _rate(me, 'photo');
  select c.mime, c.bytes, c.w, c.h into v_mime, v_bytes, v_w, v_h from _check_image(image) c;
  insert into photos (place_id, pray_key, user_id, data, mime, width, height) values (add_photo.place_id, v_key, me, v_bytes, v_mime, v_w, v_h);
  return photos_for(add_photo.place_id, v_key);
end $$;

-- at_place: the branch whose photos to send back (the photo may be from another one).
drop function public.vote_photo(bigint, boolean, text);
create function public.vote_photo(photo_id bigint, up boolean, reason text default null, at_place bigint default null) returns jsonb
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
  return photos_for(case when ph.place_id is not null then coalesce(at_place, ph.place_id) end, ph.pray_key);
end $$;

create or replace function public._cover_src(p_place bigint, p_key text) returns text
language sql stable security definer set search_path = public as $$
  select format('/img/photo/%s.%s', ph.id, case ph.mime when 'image/png' then 'png' when 'image/webp' then 'webp' else 'jpg' end)
  from photos ph
  left join lateral (
    select count(*) filter (where v.up) - count(*) filter (where not v.up) as score from photo_votes v where v.photo_id = ph.id
  ) s on true
  where ph.status <> 'held' and (ph.place_id in (select _branches(p_place)) or ph.pray_key = p_key)
  order by s.score desc, (ph.status = 'confirmed') desc, ph.id
  limit 1
$$;

-- ---------- Food Moments ----------

-- Every branch's Food Moments, this branch's first, then the newest; older blog posts only where they were written.
create or replace function public.posts_for_place(place_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(_post_json(x.po) || case when (x.po).place_id <> posts_for_place.place_id
      then jsonb_build_object('from', _branch_tag((x.po).place_id)) else '{}'::jsonb end
    order by ((x.po).kind = 'moment') desc, ((x.po).place_id = posts_for_place.place_id) desc, (x.po).id desc), '[]'::jsonb)
  from (select po from posts po
        where (po.place_id = posts_for_place.place_id or (po.kind = 'moment' and po.place_id in (select _branches(posts_for_place.place_id)))) and _post_visible(po)
        order by (po.kind = 'moment') desc, (po.place_id = posts_for_place.place_id) desc, po.id desc limit 50) x
$$;

-- chain: also the photos from the other branches of the one place asked for (its card). The List asks without it.
drop function public.moment_photos(jsonb);
create function public.moment_photos(ids jsonb, chain boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s settings := _settings(); v_ids bigint[]; v_here bigint;
begin
  select array(select distinct x::bigint from _texts(ids) x where x ~ '^[0-9]{1,12}$') into v_ids;
  if cardinality(v_ids) > 150 then perform _fail('Ask for at most 150 places at a time.'); end if;
  if chain and cardinality(v_ids) = 1 then v_here := v_ids[1]; v_ids := array(select _branches(v_here)); end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'placeId', po.place_id, 'postId', po.id, 'dish', po.title, 'w', i.width, 'h', i.height,
      'src', format('/img/post/%s.%s', po.id, case i.mime when 'image/png' then 'png' when 'image/webp' then 'webp' else 'jpg' end),
      'stars', case w.level when 2 then 5 when 1 then 4 end,
      -- The place's rating out of 5 (👎 2, 👍 4, 👍👍 5), once 3 people answered: used when the writer did not.
      'placeRating', (select case when count(*) >= 3 then round(avg(case x.level when 2 then 5 when 1 then 4 else 2 end), 1) end
                        from worth x where x.place_id in (select _branches(po.place_id))),
      'from', case when v_here is not null and po.place_id <> v_here then _branch_tag(po.place_id) end)
      order by coalesce(po.place_id = v_here, false) desc, po.id desc)
    from posts po
    join post_images i on i.post_id = po.id and not i.held
    join places p on p.id = po.place_id and p.status <> 'removed' and _visible(p, s)
    left join worth w on w.place_id = po.place_id and w.user_id = po.blogger_id
    where po.place_id = any (v_ids) and po.kind = 'moment' and _post_visible(po)
      and (w.level is null or w.level > 0)), '[]'::jsonb);
end $$;

-- ---------- the place, its thumbs and its logo ----------

-- worth: added up over the chain. worthHere: only this branch's. A flag about the chain says nothing about halal, so it does not mark the place.
create or replace function public._place_json_base(p public.places, me uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', p.id, 'slug', p.slug, 'name', p.name, 'type', p.type, 'lat', p.lat, 'lng', p.lng,
    'address', p.address, 'level', p.level, 'unit', p.unit, 'note', p.note,
    'status', p.status, 'removedReason', p.removed_reason,
    'certified', p.certified, 'certifiedConfirmed', p.certified_confirmed, 'certBody', p.cert_body,
    'muslimOwned', p.muslim_owned, 'muslimConfirmed', p.muslim_confirmed,
    'ownerConfirmed', p.owner_set_at is not null, 'hasOwner', p.owner_id is not null,
    'isOwner', me is not null and p.owner_id = me,
    'votes', coalesce((select jsonb_object_agg(claim, n) from
      (select claim, count(*) as n from badge_votes where place_id = p.id group by claim) v), '{}'::jsonb),
    'myVotes', coalesce((select jsonb_agg(claim) from badge_votes where place_id = p.id and user_id = me), '[]'::jsonb),
    'worth', (select jsonb_build_object('one', count(*) filter (where w.level = 1), 'two', count(*) filter (where w.level = 2))
      from worth w where w.place_id in (select _branches(p.id))),
    'worthHere', (select jsonb_build_object('one', count(*) filter (where w.level = 1), 'two', count(*) filter (where w.level = 2))
      from worth w where w.place_id = p.id),
    'chainKey', p.chain_key,
    'myWorth', coalesce((select level from worth where place_id = p.id and user_id = me), 0),
    'closedNet', greatest(0, coalesce((select sum(value) from closed_reports where place_id = p.id), 0)),
    'myClosed', coalesce((select value from closed_reports where place_id = p.id and user_id = me), 0),
    'mine', me is not null and p.created_by = me,
    'by', (select name from profiles where id = p.created_by),
    'muis', p.muis_cert is not null,
    'myFavourite', me is not null and exists (select 1 from favourites f where f.place_id = p.id and f.user_id = me),
    'flagged', exists (select 1 from flags f where f.place_id = p.id and f.kind <> 'branch' and f.status in ('open', 'admin'))
      or exists (select 1 from badge_votes b where b.place_id = p.id and b.claim in ('lost_certified', 'lost_muslim_owned', 'not_halal'))
      or coalesce((select sum(value) from closed_reports where place_id = p.id), 0) > 0,
    'posts', (select count(*) from posts po join bloggers b on b.user_id = po.blogger_id
              where po.place_id = p.id and not po.hidden and b.status = 'approved'),
    'kindTop', _kind_top(p.id),
    'kinds', coalesce((select jsonb_object_agg(k, n) from
      (select k, count(*) as n from place_kinds pk, unnest(pk.kinds) k where pk.place_id = p.id group by k) z), '{}'::jsonb),
    'myKinds', (select to_jsonb(pk.kinds) from place_kinds pk where pk.place_id = p.id and pk.user_id = me),
    'createdAt', p.created_at)
$$;

create or replace function public._place_json(p public.places, me uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select _place_json_base(p, me) || jsonb_build_object(
    'byAvatar', (select jsonb_build_object('avatar', pr.avatar, 'colour', pr.colour) from profiles pr where pr.id = p.created_by and pr.avatar is not null),
    'cover', _cover_src(p.id, null),
    'logo', _logo_src(p.id))
  || coalesce((select jsonb_build_object(
      'logoBy', case when l.user_id is not null and l.user_id = p.owner_id then 'the owner' else coalesce((select pr.name from profiles pr where pr.id = l.user_id), 'someone') end,
      'logoMine', me is not null and l.user_id = me,
      'logoFlagged', me is not null and exists (select 1 from logo_flags f where f.place_id = p.id and f.user_id = me))
    from place_logos l where l.place_id = p.id and not l.held),
    (select jsonb_build_object('logoBrand', true, 'logoBy', 'HalalPinIt', 'logoMine', false, 'logoFlagged', false)
     from brand_logos b where b.brand_key = p.chain_key),
    '{}'::jsonb)
$$;

create or replace function public._logo_src(p_place bigint) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select format('/img/logo/%s.%s?v=%s', l.place_id, case l.mime when 'image/png' then 'png' when 'image/webp' then 'webp' else 'jpg' end,
       extract(epoch from l.updated_at)::bigint)
     from place_logos l where l.place_id = p_place and not l.held),
    (select format('/img/logo/%s.%s?v=%s', p.id, case b.mime when 'image/png' then 'png' when 'image/webp' then 'webp' else 'jpg' end,
       extract(epoch from b.updated_at)::bigint)
     from places p join brand_logos b on b.brand_key = p.chain_key where p.id = p_place))
$$;

create or replace function public.logo_image(place_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select jsonb_build_object('mime', l.mime, 'data', translate(encode(l.data, 'base64'), chr(10), ''))
     from place_logos l join places p on p.id = l.place_id
     where l.place_id = logo_image.place_id and p.status <> 'removed' and not l.held),
    (select jsonb_build_object('mime', b.mime, 'data', translate(encode(b.data, 'base64'), chr(10), ''))
     from places p join brand_logos b on b.brand_key = p.chain_key
     where p.id = logo_image.place_id and p.status <> 'removed'))
$$;

create or replace function public.set_logo(place_id bigint, image jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places; l place_logos; v_mime text; v_bytes bytea; v_w int; v_h int;
begin
  p := _live(set_logo.place_id);
  select * into l from place_logos x where x.place_id = p.id;
  -- Who may: anyone when there is none yet; else the person who added it, the confirmed owner, or an admin.
  if found and l.user_id is distinct from me and p.owner_id is distinct from me and not _is_admin(me) then
    perform _fail('This place already has a logo. If it is wrong, flag it.', 'taken');
  end if;
  -- A branch showing its chain's logo: only the owner (or an admin) puts its own logo over it.
  if not found and image is not null and exists (select 1 from brand_logos b where b.brand_key = p.chain_key)
     and p.owner_id is distinct from me and not _is_admin(me) then
    perform _fail('This place shows its chain''s logo. If it is wrong here, report it with "Something else".', 'brand');
  end if;
  if image is null then
    if not found then perform _fail('There is no logo to remove.', 'gone'); end if;
    delete from place_logos x where x.place_id = p.id;
  else
    perform _rate(me, 'photo');
    select c.mime, c.bytes, c.w, c.h into v_mime, v_bytes, v_w, v_h from _check_image(image) c;
    if v_bytes is null then perform _fail('Take or choose a photo first.', 'image'); end if;
    delete from logo_flags f where f.place_id = p.id;
    insert into place_logos (place_id, data, mime, width, height, user_id, held) values (p.id, v_bytes, v_mime, v_w, v_h, me, false)
    on conflict on constraint place_logos_pkey do update set data = excluded.data, mime = excluded.mime,
      width = excluded.width, height = excluded.height, user_id = excluded.user_id, held = false, updated_at = now();
  end if;
  return _place_json(p, me);
end $$;

create or replace function public.flag_logo(place_id bigint, reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places; l place_logos; v_all int; v_rude int;
begin
  p := _live(flag_logo.place_id);
  select * into l from place_logos x where x.place_id = p.id and not x.held;
  if not found then
    if exists (select 1 from brand_logos b where b.brand_key = p.chain_key) then
      perform _fail('This is the chain''s logo. If it is wrong here, report it with "Something else".', 'brand');
    end if;
    perform _fail('That logo is not shown any more.', 'gone');
  end if;
  if l.user_id = me then perform _fail('You cannot flag your own logo. You can change it instead.'); end if;
  if reason is null or reason not in ('wrong_shop', 'not_logo', 'unclear', 'inappropriate') then
    perform _fail('Tell us what is wrong with the logo.', 'reason');
  end if;
  if not exists (select 1 from logo_flags f where f.place_id = p.id and f.user_id = me) then perform _rate(me, 'vote'); end if;
  insert into logo_flags (place_id, user_id, reason) values (p.id, me, reason)
  on conflict on constraint logo_flags_pkey do update set reason = excluded.reason, created_at = now();
  select count(*), count(*) filter (where f.reason = 'inappropriate') into v_all, v_rude from logo_flags f where f.place_id = p.id;
  if v_rude >= 2 or (v_all >= 3 and l.user_id is not distinct from p.owner_id and p.owner_id is not null) then
    update place_logos set held = true where place_logos.place_id = p.id;
  elsif v_all >= 3 then
    delete from place_logos x where x.place_id = p.id;
  end if;
  return _place_json(p, me);
end $$;

create or replace function public.place_detail(place_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p places; k places;
begin
  select * into p from places where id = place_id;
  if found and p.status = 'removed' then
    k := _moved_to(p);
    if k.id is not null then perform _fail('This place was listed twice. Here is the one on the map.', 'moved', k.id::text); end if;
  end if;
  if not found or p.status = 'removed' then perform _fail('That spot is not on the map any more.', 'gone'); end if;
  return _place_json(p, auth.uid()) || jsonb_build_object('chain', _chain_json(p));
end $$;

create or replace function public.place_page(slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when p.status <> 'removed' then jsonb_build_object('place', _place_json(p, null) || jsonb_build_object('chain', _chain_json(p)), 'posts', posts_for_place(p.id))
              when (_moved_to(p)).slug is not null then jsonb_build_object('moved', (_moved_to(p)).slug) end
  from places p where p.slug = place_page.slug
$$;

-- The photo, top dish and "Not for me" over the chain (topDishHere, nopeHere: only this branch). The halal check stays the branch's own.
create or replace function public.pick_info(ids jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s settings := _settings(); v_ids bigint[];
begin
  select array(select distinct x::bigint from _texts(ids) x where x ~ '^[0-9]{1,12}$') into v_ids;
  if cardinality(v_ids) > 30 then perform _fail('Ask for at most 30 places at a time.'); end if;
  return coalesce((select jsonb_object_agg(p.id::text, jsonb_build_object(
      'photo', coalesce(
        (select format('/img/photo/%s.%s', ph.id, case ph.mime when 'image/png' then 'png' when 'image/webp' then 'webp' else 'jpg' end)
           from photos ph where ph.place_id in (select _branches(p.id)) and ph.status <> 'held' order by (ph.place_id = p.id) desc, (ph.status = 'confirmed') desc, ph.id limit 1),
        (select format('/img/post/%s.%s', po.id, case i.mime when 'image/png' then 'png' when 'image/webp' then 'webp' else 'jpg' end)
           from posts po join post_images i on i.post_id = po.id
           where po.place_id in (select _branches(p.id)) and po.kind = 'moment' and _post_visible(po) and not i.held order by (po.place_id = p.id) desc, po.id desc limit 1)),
      'topDishHere', (select jsonb_build_object('name', d.name, 'n', d.n) from (
          select min(btrim(po.title)) as name, count(*) as n from posts po
          where po.place_id = p.id and po.kind = 'moment' and _post_visible(po)
          group by lower(btrim(po.title)) order by count(*) desc, max(po.id) desc limit 1) d),
      'topDish', (select jsonb_build_object('name', d.name, 'n', d.n) from (
          select min(btrim(po.title)) as name, count(*) as n from posts po
          where po.place_id in (select _branches(p.id)) and po.kind = 'moment' and _post_visible(po)
          group by lower(btrim(po.title)) order by count(*) desc, max(po.id) desc limit 1) d),
      'checkedAt', greatest(
        (select max(created_at) from badge_votes b where b.place_id = p.id and b.claim in ('certified', 'muslim_owned')),
        (select max(created_at) from worth w where w.place_id = p.id),
        (select max(created_at) from place_kinds k where k.place_id = p.id),
        (select max(v.created_at) from photo_votes v join photos ph on ph.id = v.photo_id where ph.place_id = p.id)),
      'confirmers', (select count(distinct user_id) from badge_votes b where b.place_id = p.id and b.claim in ('certified', 'muslim_owned')),
      'nopeHere', (select count(*) from worth w where w.place_id = p.id and w.level = -1),
      'nope', (select count(*) from worth w where w.place_id in (select _branches(p.id)) and w.level = -1)))
    from places p where p.id = any (v_ids) and p.status <> 'removed' and _visible(p, s)), '{}'::jsonb);
end $$;

-- ---------- pinning ----------

-- Same as before, plus place.chain: a chain's key the pinner chose, or null for "not a branch". Left out: from the name.
create or replace function public.create_place(place jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := _me();
  s settings := _settings();
  v_name text := left(_clean(place ->> 'name'), 200);
  v_key text;
  v_lat float8; v_lng float8; v_level int;
  v_address text := _clean(place ->> 'address');
  v_unit text := _clean(place ->> 'unit');
  v_note text := _clean(place ->> 'note');
  v_type text := place ->> 'type';
  v_cert boolean := coalesce(place -> 'certified' = 'true'::jsonb, false);
  v_muslim boolean := coalesce(place -> 'muslimOwned' = 'true'::jsonb, false);
  v_body text := place ->> 'certBody';
  dup bigint;
  v_chain text;
  p places;
begin
  perform _rate(me, 'pin');
  if jsonb_typeof(place -> 'lat') is distinct from 'number' or jsonb_typeof(place -> 'lng') is distinct from 'number'
     or abs((place ->> 'lat')::float8) > 90 or abs((place ->> 'lng')::float8) > 180 then
    perform _fail('Drop the pin on the map first.', 'location');
  end if;
  v_lat := (place ->> 'lat')::float8; v_lng := (place ->> 'lng')::float8;
  if length(v_name) < 2 or length(v_name) > 80 then perform _fail('What is the place called?', 'name'); end if;
  if v_name ~* '\m(catering|caterers?|factory|factories|central kitchen|cloud kitchen|wholesalers?|wholesale)\M' then
    perform _fail('Only places where you can sit down and eat. No catering or factories.', 'name');
  end if;
  v_key := regexp_replace(lower(v_name), '[^[:alnum:]]+', '', 'g');
  if v_key = '' then perform _fail('What is the place called?', 'name'); end if;
  if length(v_address) < 3 or length(v_address) > 200 then perform _fail('Add the address.', 'address'); end if;
  if coalesce(place ->> 'level', '') !~ '^-?[0-9]{1,3}$' or (place ->> 'level')::int not between -9 and 120 then
    perform _fail('Choose the level.', 'level');
  end if;
  v_level := (place ->> 'level')::int;
  if length(v_unit) > 16 then perform _fail('Unit number is too long.', 'unit'); end if;
  if v_type is null or v_type not in ('restaurant', 'stall', 'cafe', 'fastfood', 'grill', 'seafood', 'dessert', 'bakery') then
    perform _fail('Choose what kind of place it is.', 'type');
  end if;
  if not v_cert and not v_muslim then perform _fail('Choose Halal certified, Muslim-owned, or both.', 'halal'); end if;
  if v_cert and (v_body is null or v_body not in ('MUIS', 'JAKIM', 'Other')) then
    perform _fail('Who issued the halal certificate?', 'certBody');
  end if;
  if length(v_note) > 200 then perform _fail('Keep the note under 200 characters.', 'note'); end if;
  if place -> 'dineIn' is distinct from 'true'::jsonb then perform _fail('Only places where you can sit down and eat.', 'dineIn'); end if;
  if place -> 'confident' is distinct from 'true'::jsonb then
    perform _fail('Only pin places a Muslim can eat at without doubt.', 'confident');
  end if;

  if jsonb_typeof(place -> 'chain') = 'string' then
    v_chain := _chain_resolve(place ->> 'chain');
    if v_chain is null or not exists (select 1 from places x where x.chain_key = v_chain and x.status <> 'removed'
        and x.country = _country(v_lat, v_lng, v_address)) then
      perform _fail('That chain is not on the map here. Choose it again.', 'chain');
    end if;
  end if;

  -- Same name within 100 m. A recently lapsed one blocks any level, so changing the level cannot sneak it back.
  if exists (select 1 from places x where x.name_key = v_key and x.lat between v_lat - 0.002 and v_lat + 0.002
             and x.status = 'removed' and x.removed_reason = 'lapsed'
             and x.status_at > now() - make_interval(days => s.cooldown_days)
             and _dist(x.lat, x.lng, v_lat, v_lng) < 100) then
    perform _fail(format('The community said this place is no longer halal. It can be pinned again after %s days.', s.cooldown_days));
  end if;
  select x.id into dup from places x where x.name_key = v_key and x.level = v_level and x.status <> 'removed'
    and x.lat between v_lat - 0.002 and v_lat + 0.002 and _dist(x.lat, x.lng, v_lat, v_lng) < 100 limit 1;
  if dup is null then
    p.name_key := v_key; p.level := v_level; p.unit := v_unit; p.address := v_address; p.lat := v_lat; p.lng := v_lng;
    select x.id into dup from places x where x.status <> 'removed'
      and x.lat between v_lat - 0.01 and v_lat + 0.01 and x.lng between v_lng - 0.01 and v_lng + 0.01
      and _look_alike(x, p)
    order by x.name_key = v_key desc, _dist(x.lat, x.lng, v_lat, v_lng) limit 1;
    p := null;
  end if;
  if dup is not null then perform _fail('Already on the map!', 'dup', dup::text); end if;

  insert into places (created_by, name, name_key, type, lat, lng, address, level, unit, note, certified, cert_body, muslim_owned)
  values (me, v_name, v_key, v_type, v_lat, v_lng, v_address, v_level, v_unit, v_note, v_cert,
          case when v_cert then v_body else '' end, v_muslim)
  returning * into p;
  update places set slug = _slug(v_name) || '-' || p.id where id = p.id returning * into p;
  if place ? 'chain' and v_chain is distinct from p.chain_key then
    update places set chain_key = v_chain, chain_by = 'people' where id = p.id;
  end if;
  -- The pinner's word is the first of the confirmations each badge needs.
  insert into badge_votes (place_id, user_id, claim)
  select p.id, me, c from unnest(array[case when v_cert then 'certified' end, case when v_muslim then 'muslim_owned' end]) c
  where c is not null;
  perform _settle(p.id);
  select * into p from places where id = p.id;
  return _place_json(p, me);
end $$;

-- ---------- "It's the wrong branch or chain" ----------

alter table public.flags drop constraint flags_kind_check;
alter table public.flags add constraint flags_kind_check check (kind in ('location', 'name', 'other', 'branch'));

create or replace function public._flag_before(p public.places) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', p.name, 'address', p.address, 'level', p.level, 'unit', p.unit, 'lat', p.lat, 'lng', p.lng,
    'chain', p.chain_key, 'chainName', case when p.chain_key is not null then _chain_name(p.chain_key, p.country) end)
$$;

create or replace function public._flag_decide(fid bigint, approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare f flags; v_key text;
begin
  select * into f from flags where id = fid and status = 'open' for update;
  if not found then return; end if;
  if not approve then
    update flags set status = 'rejected', decided_at = now() where id = f.id;
    return;
  end if;
  if f.kind = 'location' then
    update places set lat = (f.after ->> 'lat')::float8, lng = (f.after ->> 'lng')::float8, address = f.after ->> 'address',
      level = (f.after ->> 'level')::int, unit = f.after ->> 'unit', active_at = now()
    where id = f.place_id;
  elsif f.kind = 'name' then
    v_key := regexp_replace(lower(f.after ->> 'name'), '[^[:alnum:]]+', '', 'g');
    update places set name = f.after ->> 'name', name_key = v_key, active_at = now() where id = f.place_id;
  elsif f.kind = 'branch' then
    -- Its photos, moments and thumbs stay with it, so they leave the old chain and join the new one.
    update places set chain_key = _chain_resolve(f.after ->> 'chain'), chain_by = 'people', active_at = now() where id = f.place_id;
  end if;
  update flags set status = case when f.kind = 'other' then 'admin' else 'applied' end, decided_at = now() where id = f.id;
  -- Other suggestions for the same thing were made against the old details.
  if f.kind <> 'other' then
    update flags set status = 'outdated', decided_at = now() where place_id = f.place_id and kind = f.kind and status = 'open';
  end if;
end $$;

-- 'branch': after = { chain: a chain's key, or null for not a branch } or { name: a new chain's name }.
-- The same correction as someone's open flag counts as a yes on theirs, so 5 matching flags change it.
create or replace function public.create_flag(place_id bigint, kind text, after jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := _me();
  s settings := _settings();
  p places := _live(place_id);
  n int;
  v jsonb;
  v_name text; v_address text; v_unit text; v_note text; v_lat float8; v_lng float8; v_level int;
  fid bigint;
  v_chain text;
begin
  if kind is null or kind not in ('location', 'name', 'other', 'branch') then perform _fail('Choose what is wrong.'); end if;
  if jsonb_typeof(after) is distinct from 'object' then perform _fail('Say what is right instead.'); end if;
  select count(*) into n from flags f where f.created_by = me and f.created_at > now() - interval '1 day';
  if n >= s.flags_per_day then perform _fail('That is enough flags for today. Come back tomorrow!'); end if;
  if exists (select 1 from flags f where f.place_id = p.id and f.created_by = me and f.kind = create_flag.kind and f.status in ('open', 'admin')) then
    perform _fail(case when kind = 'other' then 'You already sent this place to the admin team. They will look into it.'
      else 'You already flagged this. Take that flag back first to change it.' end);
  end if;

  if kind = 'location' then
    if jsonb_typeof(after -> 'lat') is distinct from 'number' or jsonb_typeof(after -> 'lng') is distinct from 'number' then
      perform _fail('Move the pin to the right spot first.', 'location');
    end if;
    v_lat := (after ->> 'lat')::float8; v_lng := (after ->> 'lng')::float8;
    if abs(v_lat) > 90 or abs(v_lng) > 180 or _dist(p.lat, p.lng, v_lat, v_lng) > 30000 then
      perform _fail('That spot is too far away. If it moved to another town, pin it again instead.', 'location');
    end if;
    v_address := _clean(after ->> 'address');
    if length(v_address) < 3 or length(v_address) > 200 then perform _fail('Add the address.', 'address'); end if;
    if coalesce(after ->> 'level', '') !~ '^-?[0-9]{1,3}$' or (after ->> 'level')::int not between -9 and 120 then
      perform _fail('Choose the level.', 'level');
    end if;
    v_level := (after ->> 'level')::int;
    v_unit := _clean(after ->> 'unit');
    if length(v_unit) > 16 then perform _fail('Unit number is too long.', 'unit'); end if;
    if _dist(p.lat, p.lng, v_lat, v_lng) < 5 and v_address = p.address and v_level = p.level and v_unit = p.unit then
      perform _fail('That is the same as what the map shows now. Move the pin or change the address.', 'location');
    end if;
    v := jsonb_build_object('lat', v_lat, 'lng', v_lng, 'address', v_address, 'level', v_level, 'unit', v_unit);
  elsif kind = 'name' then
    v_name := _clean(after ->> 'name');
    if length(v_name) < 2 or length(v_name) > 80 or regexp_replace(lower(v_name), '[^[:alnum:]]+', '', 'g') = '' then
      perform _fail('What is the place called?', 'name');
    end if;
    if v_name = p.name then perform _fail('That is the name the map shows now.', 'name'); end if;
    v := jsonb_build_object('name', v_name);
  elsif kind = 'branch' then
    v_name := _clean(after ->> 'name');
    if jsonb_typeof(after -> 'chain') = 'string' then
      v_chain := _chain_resolve(after ->> 'chain');
      if v_chain is null or not exists (select 1 from places x where x.chain_key = v_chain and x.country = p.country and x.status <> 'removed') then
        perform _fail('Choose the chain from the list.', 'chain');
      end if;
      v_name := _chain_name(v_chain, p.country);
    elsif v_name <> '' then
      if length(v_name) < 2 or length(v_name) > 80 then perform _fail('What is the chain called?', 'chain'); end if;
      v_chain := _chain_key(v_name);
      if v_chain is null then perform _fail('That name is too common to be a chain.', 'chain'); end if;
    elsif not after ? 'chain' then
      perform _fail('Choose the chain from the list.', 'chain');
    end if;
    if v_chain is not distinct from p.chain_key then perform _fail('That is what the map has now.', 'chain'); end if;
    v := jsonb_build_object('chain', v_chain, 'chainName', case when v_chain is not null then v_name end);
    select f.id into fid from flags f where f.place_id = p.id and f.kind = 'branch' and f.status = 'open' and f.after ->> 'chain' is not distinct from v_chain
      order by f.id limit 1;
    if fid is not null then return vote_flag(fid, true); end if;
  else
    v_note := _clean(after ->> 'note');
    if length(v_note) < 10 then perform _fail('Say a little more about what is wrong.', 'note'); end if;
    if length(v_note) > 500 then perform _fail('Keep it under 500 characters.', 'note'); end if;
    v := jsonb_build_object('note', v_note);
  end if;

  if kind = 'other' then
    insert into flags (place_id, created_by, kind, before, after, status, decided_at)
    values (p.id, me, kind, _flag_before(p), v, 'admin', now());
  else
    insert into flags (place_id, created_by, kind, before, after) values (p.id, me, kind, _flag_before(p), v) returning id into fid;
    insert into flag_votes (flag_id, user_id, agree) values (fid, me, true);
    if (p.owner_id = me and kind <> 'branch') or _is_admin(me) then perform _flag_decide(fid, true); else perform _flag_settle(fid); end if;
  end if;
  return place_flags(p.id);
end $$;

-- A chain is shared with other branches, so one branch's owner does not decide it alone.
create or replace function public.vote_flag(flag_id bigint, agree boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); s settings := _settings(); f flags; p places; n int;
begin
  select * into f from flags where id = flag_id;
  if not found then perform _fail('That flag is gone.', 'gone'); end if;
  p := _live(f.place_id);
  select * into f from flags where id = flag_id for update;
  if f.status <> 'open' then perform _fail('That flag was already decided. Have a look at the place again.'); end if;
  if f.created_by = me then perform _fail('You raised this flag. You can take it back instead.'); end if;
  if agree is null then
    delete from flag_votes v where v.flag_id = f.id and v.user_id = me;
  else
    select count(*) into n from flag_votes v where v.user_id = me and v.created_at > now() - interval '1 day';
    if n >= s.votes_per_day then perform _fail('That is a lot of votes for one day. Come back tomorrow!'); end if;
    insert into flag_votes (flag_id, user_id, agree) values (f.id, me, agree)
    on conflict on constraint flag_votes_pkey do update set agree = excluded.agree, created_at = now();
    if (p.owner_id = me and f.kind <> 'branch') or _is_admin(me) then perform _flag_decide(f.id, agree); else perform _flag_settle(f.id); end if;
  end if;
  return place_flags(p.id);
end $$;

-- ---------- admin ----------

/** Admin: chains with 2 or more branches on the map, biggest first, and their logo. */
create or replace function public.admin_brands() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not _is_admin(_me()) then perform _fail('Admins only.'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('key', g.k, 'name', _chain_name(g.k, g.top), 'branches', g.n, 'country', g.cc,
      'logo', (select 'data:' || b.mime || ';base64,' || translate(encode(b.data, 'base64'), chr(10), '') from brand_logos b where b.brand_key = g.k))
      order by g.n desc, g.k)
    from (select p.chain_key as k, count(*) as n, mode() within group (order by p.country) as top, string_agg(distinct p.country, ' + ' order by p.country desc) as cc
          from places p where p.status <> 'removed' and p.chain_key is not null
          group by 1 having count(*) >= 2) g), '[]'::jsonb);
end $$;

create or replace function public.admin_brand_logo(brand_key text, image jsonb default null) returns int
language plpgsql security definer set search_path = public as $$
declare v_mime text; v_bytes bytea; v_w int; v_h int; v_n int;
begin
  if not _is_admin(_me()) then perform _fail('Admins only.'); end if;
  if coalesce(trim(brand_key), '') = '' then perform _fail('Which chain?', 'brand'); end if;
  if image is null then
    delete from brand_logos b where b.brand_key = admin_brand_logo.brand_key;
    return 0;
  end if;
  select c.mime, c.bytes, c.w, c.h into v_mime, v_bytes, v_w, v_h from _check_image(image) c;
  if v_bytes is null then perform _fail('Choose a logo picture first.', 'image'); end if;
  insert into brand_logos (brand_key, data, mime, width, height) values (admin_brand_logo.brand_key, v_bytes, v_mime, v_w, v_h)
  on conflict on constraint brand_logos_pkey do update set data = excluded.data, mime = excluded.mime,
    width = excluded.width, height = excluded.height, updated_at = now();
  select count(*) into v_n from places p where p.status <> 'removed' and p.chain_key = admin_brand_logo.brand_key
    and not exists (select 1 from place_logos l where l.place_id = p.id and not l.held);
  return v_n;
end $$;

/** Admin: what was said about chain names ("not a chain", "same as"). */
create function public.admin_chain_rules() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not _is_admin(_me()) then perform _fail('Admins only.'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('key', r.key, 'kind', r.kind, 'value', r.value) order by r.key) from chain_rules r where r.kind <> 'label'), '[]'::jsonb);
end $$;

/** Admin: rule 'none' (not a chain), 'same' (another spelling of target) or 'clear' (take the rule back). */
create function public.admin_chain_rule(chain text, rule text, target text default null) returns void
language plpgsql security definer set search_path = public as $$
declare k text := _brand_key(chain); t text;
begin
  if not _is_admin(_me()) then perform _fail('Admins only.'); end if;
  if k is null then perform _fail('Which chain?', 'brand'); end if;
  if rule = 'none' then
    insert into chain_rules (key, kind, value) values (k, 'none', '') on conflict (key) do update set kind = 'none', value = '';
    delete from chain_rules r where r.kind = 'same' and r.value = k;
    update places set chain_key = null, chain_by = 'auto' where chain_key = k;
  elsif rule = 'same' then
    t := _chain_resolve(_brand_key(target));
    if t is null or t = k or not exists (select 1 from places p where p.chain_key = t and p.status <> 'removed') then
      perform _fail('Type the name of another chain on the map.', 'target');
    end if;
    insert into chain_rules (key, kind, value) values (k, 'same', t) on conflict (key) do update set kind = 'same', value = t;
    update chain_rules r set value = t where r.kind = 'same' and r.value = k;
    -- The logo comes along when the other spelling has none.
    if not exists (select 1 from brand_logos b where b.brand_key = t) then update brand_logos b set brand_key = t where b.brand_key = k;
    else delete from brand_logos b where b.brand_key = k; end if;
    update places set chain_key = t where chain_key = k;
  elsif rule = 'clear' then
    delete from chain_rules r where r.key = k and r.kind <> 'label';
    update places set chain_by = 'auto' where chain_by = 'auto' and _brand_key(name) = k;
  else
    perform _fail('Choose what to do with the chain.');
  end if;
end $$;

revoke execute on function public._country(float8, float8, text), public._common_name(text), public._chain_resolve(text), public._chain_key(text),
  public._place_chain(), public._branches(bigint), public._branch_tag(bigint), public._chain_name(text, text), public._chain_json(public.places),
  public._place_json_base(public.places, uuid), public._place_json(public.places, uuid), public._flag_before(public.places) from public, anon, authenticated;
revoke execute on function public.find_chains(text, float8, float8, text), public.vote_photo(bigint, boolean, text, bigint), public.moment_photos(jsonb, boolean),
  public.admin_chain_rules(), public.admin_chain_rule(text, text, text) from public, anon, authenticated;
grant execute on function public.find_chains(text, float8, float8, text), public.moment_photos(jsonb, boolean) to anon, authenticated;
grant execute on function public.vote_photo(bigint, boolean, text, bigint), public.admin_chain_rules(), public.admin_chain_rule(text, text, text) to authenticated;
