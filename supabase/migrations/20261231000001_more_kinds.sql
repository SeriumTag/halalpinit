-- More answers to "What kind of place is this?": carts, vans, pop-ups, homes and more. public/shared.js PLACE_KINDS keeps
-- the same keys in the same order. New ones go at the end, so earlier ties still come out the same.
-- Places without seats can be pinned now, and food sold from home shows its block and street only.

create or replace function public._kind_list() returns text[]
language sql immutable as $$ select array['mall', 'shopping_centre', 'hawker', 'food_court', 'restaurant', 'cafe', 'kopitiam', 'kiosk', 'market', 'mrt', 'airport', 'hotel', 'petrol', 'hospital', 'school', 'office', 'neighbourhood', 'street', 'warung', 'drive_through', 'cloud_kitchen', 'popup_store', 'push_cart', 'night_market', 'bazaar', 'event_booth', 'container', 'vending', 'food_truck', 'van', 'car', 'popup_vehicle', 'bike_cart', 'boat', 'hdb', 'apartment', 'home', 'mosque', 'supermarket', 'industrial', 'bus', 'rest_stop', 'park']::text[] $$;

alter table public.place_kinds drop constraint place_kinds_kinds_check;
alter table public.place_kinds add constraint place_kinds_kinds_check check (cardinality(kinds) between 1 and 3 and kinds <@ array['mall', 'shopping_centre', 'hawker', 'food_court', 'restaurant', 'cafe', 'kopitiam', 'kiosk', 'market', 'mrt', 'airport', 'hotel', 'petrol', 'hospital', 'school', 'office', 'neighbourhood', 'street', 'warung', 'drive_through', 'cloud_kitchen', 'popup_store', 'push_cart', 'night_market', 'bazaar', 'event_booth', 'container', 'vending', 'food_truck', 'van', 'car', 'popup_vehicle', 'bike_cart', 'boat', 'hdb', 'apartment', 'home', 'mosque', 'supermarket', 'industrial', 'bus', 'rest_stop', 'park']::text[]);

-- ---------- home-based sellers ----------

/** Do people say this is someone's home? No other kind has more answers (a tie still protects the home). */
create function public._is_home(pid bigint) returns boolean
language sql stable security definer set search_path = public as $$
  with c as (select k, count(*) as n from place_kinds pk, unnest(pk.kinds) k where pk.place_id = pid group by k)
  select coalesce((select n from c where k = 'home') >= (select max(n) from c), false)
$$;

/** Text without a flat's own number: "#05-12", "Unit 5", "A-12-3", "Level 5", "5th floor". */
create function public._no_unit(t text) returns text
language sql immutable as $$
  select btrim(regexp_replace(regexp_replace(regexp_replace(coalesce(t, ''),
    '#\s*[a-z]?\d{1,3}\s*-\s*\d{1,5}[a-z]?\M(\s*[/&]\s*#?\d[\d-]*)*|#\s*\d{2,}[a-z]?\M|\m(unit|apt|apartment|flat)\s*(no\.?)?\s*#?\s*[a-z]{0,2}-?\d[a-z0-9-]*|\m[a-z0-9]{1,3}-[a-z]?\d{1,3}a?-\d{1,3}[a-z]?\M|\m(level|lvl|tingkat|floor)\s*\d+\M|\m\d{1,3}(st|nd|rd|th)\s+floor\M', '', 'gi'),
    '\s*,(\s*,)+', ',', 'g'), '\s{2,}', ' ', 'g'), ' ,')
$$;

/** A home's address, level, unit and note, with only the block and street left. Works on places and on flags. */
create function public._hide_home(j jsonb) returns jsonb
language sql immutable as $$
  select j || case when j ? 'unit' then jsonb_build_object('unit', '') else '{}'::jsonb end
           || case when j ? 'level' then jsonb_build_object('level', null) else '{}'::jsonb end
           || case when j ? 'address' then jsonb_build_object('address', _no_unit(j ->> 'address')) else '{}'::jsonb end
           || case when j ? 'note' then jsonb_build_object('note', _no_unit(j ->> 'note')) else '{}'::jsonb end
$$;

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
    || case when _is_home(p.id) then _hide_home(jsonb_build_object('address', p.address, 'level', p.level, 'unit', p.unit, 'note', p.note)) else '{}'::jsonb end
$$;

/** Which branch something came from, for its small tag. */
create or replace function public._branch_tag(pid bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when _is_home(p.id) then _hide_home(j) else j end from places p,
    lateral (select jsonb_build_object('id', p.id, 'name', p.name, 'address', p.address, 'level', p.level, 'lat', p.lat, 'lng', p.lng) as j) x
  where p.id = pid
$$;

create or replace function public._flag_json(f public.flags, me uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', f.id, 'placeId', f.place_id, 'kind', f.kind,
    'before', case when h.home then _hide_home(f.before) else f.before end,
    'after', case when h.home then _hide_home(f.after) else f.after end,
    'status', f.status, 'createdAt', f.created_at, 'decidedAt', f.decided_at,
    'by', (select name from profiles where id = f.created_by),
    'mine', me is not null and f.created_by = me,
    'yes', (select count(*) from flag_votes v where v.flag_id = f.id and v.agree),
    'no', (select count(*) from flag_votes v where v.flag_id = f.id and not v.agree),
    'myVote', (select case when v.agree then 1 else -1 end from flag_votes v where v.flag_id = f.id and v.user_id = me))
  from (select _is_home(f.place_id) as home) h
$$;

-- ---------- pinning ----------

-- Same as before, but a place no longer needs seats: anyone must be able to buy food there. Still no catering or factories.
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
  if v_name ~* '\m(catering|caterers?|factory|factories|central kitchen|wholesalers?|wholesale)\M' then
    perform _fail('Only places anyone can buy food from. No catering or factories.', 'name');
  end if;
  v_key := regexp_replace(lower(v_name), '[^[:alnum:]]+', '', 'g');
  if v_key = '' then perform _fail('What is the place called?', 'name'); end if;
  -- Food sold from home: the flat's own number is never even saved.
  if coalesce(place -> 'kinds' ? 'home', false) then v_unit := ''; v_address := _no_unit(v_address); v_note := _no_unit(v_note); end if;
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
  if place -> 'dineIn' is distinct from 'true'::jsonb then perform _fail('Only places where anyone can buy food, to eat there or take away.', 'dineIn'); end if;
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

revoke execute on function public._is_home(bigint), public._no_unit(text), public._hide_home(jsonb) from public, anon, authenticated;
