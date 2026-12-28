-- One tidy list for "What kind of place is this?": it replaces the pin form's two questions, and near-twins are joined
-- (Shopping Mall and Shopping Centre, Van and Car, ...). public/shared.js PLACE_KINDS keeps the same keys in the same order.

create or replace function public._kind_list() returns text[]
language sql immutable as $$ select array['mall', 'hawker', 'restaurant', 'cafe', 'kopitiam', 'kiosk', 'market', 'mrt', 'airport', 'hotel', 'petrol', 'hospital', 'school', 'office', 'street', 'drive_through', 'cloud_kitchen', 'popup_store', 'push_cart', 'night_market', 'vending', 'food_truck', 'boat', 'hdb', 'home', 'mosque', 'supermarket', 'park', 'fastfood', 'grill', 'seafood', 'dessert', 'bakery']::text[] $$;

/** Old names (still sent by open copies of the older app) become the joined ones; two that are now the same count once. */
create function public._kind_tidy(ks text[]) returns text[]
language sql immutable as $$
  select array(select k from (
    select case x when 'food_court' then 'hawker' when 'container' then 'kiosk' when 'warung' then 'street' when 'bazaar' then 'night_market'
      when 'event_booth' then 'popup_store' when 'bike_cart' then 'push_cart' when 'van' then 'food_truck' when 'car' then 'food_truck'
      when 'popup_vehicle' then 'food_truck' when 'shopping_centre' then 'mall' when 'apartment' then 'hdb' when 'neighbourhood' then 'hdb'
      when 'bus' then 'mrt' when 'rest_stop' then 'petrol' when 'industrial' then 'office' else x end as k, n
    from unnest(ks) with ordinality u(x, n)) z group by k order by min(n))
$$;

alter table public.place_kinds drop constraint place_kinds_kinds_check;
update public.place_kinds set kinds = public._kind_tidy(kinds) where kinds is distinct from public._kind_tidy(kinds);
alter table public.place_kinds add constraint place_kinds_kinds_check check (cardinality(kinds) between 1 and 3 and kinds <@ array['mall', 'hawker', 'restaurant', 'cafe', 'kopitiam', 'kiosk', 'market', 'mrt', 'airport', 'hotel', 'petrol', 'hospital', 'school', 'office', 'street', 'drive_through', 'cloud_kitchen', 'popup_store', 'push_cart', 'night_market', 'vending', 'food_truck', 'boat', 'hdb', 'home', 'mosque', 'supermarket', 'park', 'fastfood', 'grill', 'seafood', 'dessert', 'bakery']::text[]);

/** Someone's home, whose floor and unit stay hidden. A flat is a home too, so "HDB / Apartment" answers never outvote it. */
create or replace function public._is_home(pid bigint) returns boolean
language sql stable security definer set search_path = public as $$
  with c as (select k, count(*) as n from place_kinds pk, unnest(pk.kinds) k where pk.place_id = pid group by k)
  select coalesce((select n from c where k = 'home') >= (select max(n) from c where k <> 'hdb'), false)
$$;

create or replace function public.submit_place_kind(place_id bigint, kinds jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places := _live(place_id); picked text[];
begin
  if jsonb_typeof(submit_place_kind.kinds) is distinct from 'array' then perform _fail('Pick at least one.'); end if;
  if exists (select 1 from jsonb_array_elements(submit_place_kind.kinds) x where jsonb_typeof(x) <> 'string') then perform _fail('Pick from the list.'); end if;
  picked := array(select jsonb_array_elements_text(submit_place_kind.kinds));
  if cardinality(picked) < 1 then perform _fail('Pick at least one.'); end if;
  if cardinality(picked) > 3 then perform _fail('Pick up to 3.'); end if;
  if (select count(distinct x) from unnest(picked) x) <> cardinality(picked) then perform _fail('Pick each one once.'); end if;
  picked := _kind_tidy(picked);
  if not picked <@ _kind_list() then perform _fail('Pick from the list.'); end if;
  if exists (select 1 from place_kinds pk where pk.place_id = p.id and pk.user_id = me) then
    perform _fail('You already told us about this place.', 'answered');
  end if;
  perform _rate(me, 'vote');
  insert into place_kinds (place_id, user_id, kinds) values (p.id, me, picked);
  update places set active_at = now() where id = p.id;
  select * into p from places where id = p.id;
  return _place_json(p, me);
end $$;

create or replace function public.search_food(q text, terms jsonb default null, kinds jsonb default null, lat float8 default null, lng float8 default null,
                                   radius float8 default null, lim int default 20) returns jsonb
language sql stable security definer set search_path = public as $$
  with s as (select * from settings where id = 1),
  typed as (select _like(lower(_clean(q))) as pat),
  -- Each extra term as a pattern over _words(): word start, or the whole word when under 4 letters.
  t as (select array(select distinct case when length(w) < 4 then '% ' || w || ' %' else '% ' || w || '%' end
                     from (select btrim(_words(x)) as w from _texts(terms) x) y
                     where length(w) between 2 and 60 and w !~ '[%_\\]' limit 40) as pats),
  k as (select array(select x from unnest(_kind_tidy(array(select _texts(kinds)))) x where x = any (_kind_list())) as keys),
  hits as (
    select p,
      lower(p.name) like typed.pat or exists (select 1 from unnest(t.pats) pat where _words(p.name) like pat) as by_name,
      case when search_food.lat is null or search_food.lng is null then 0 else _dist(search_food.lat, search_food.lng, p.lat, p.lng) end as d
    from places p, s, typed, t, k
    where length(_clean(q)) >= 2 and p.status <> 'removed' and _visible(p, s)
      and (lower(p.name) like typed.pat or lower(p.address) like typed.pat or lower(coalesce(p.note, '')) like typed.pat or lower(p.type) like typed.pat
        or exists (select 1 from unnest(t.pats) pat
                   where _words(p.name) like pat or _words(p.note) like pat or _words(p.type) like pat)
        or exists (select 1 from posts po where po.place_id = p.id and _post_visible(po)
                     and (lower(po.title) like typed.pat or lower(po.body) like typed.pat
                       or exists (select 1 from unnest(t.pats) pat where _words(po.title) like pat or _words(po.body) like pat)))
        or exists (select 1 from place_kinds pk where pk.place_id = p.id and pk.kinds && k.keys))
  )
  select coalesce(jsonb_agg(_place_json(x.p, auth.uid()) || jsonb_build_object('distance', round(x.d)) order by x.by_name desc, x.d), '[]'::jsonb)
  from (select * from hits
        where search_food.radius is null or search_food.lat is null or hits.d <= least(greatest(search_food.radius, 100), 20000)
        order by hits.by_name desc, hits.d, (hits.p).name
        limit least(greatest(coalesce(lim, 20), 1), 200)) x
$$;

revoke execute on function public._kind_tidy(text[]) from public, anon, authenticated;
