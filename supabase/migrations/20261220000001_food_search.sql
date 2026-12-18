-- A smarter search: a food word ("noodle", "indian", "rendang") finds places by their name, address, note,
-- type, Food Moments and blog posts, and by the kind of place people picked ("hawker", "mall").
-- The app expands a word into its local names (noodle: mee, laksa, ramen...) from public/shared.js FOOD_WORDS
-- and sends them as terms. What was typed matches anywhere, as before; the extra terms match at the start of a
-- word ("mee" finds "Mee Rebus", not "meeting"), or as a whole word when short ("tea" does not find "steak"),
-- and not in addresses. Nearest first. search_places stays for older copies of the app.

/** Text as lower-case words with a space on each side: ' nasi lemak 2 '. */
create function public._words(t text) returns text
language sql immutable as $$ select ' ' || btrim(lower(regexp_replace(coalesce(t, ''), '[^[:alnum:]]+', ' ', 'g'))) || ' ' $$;

/** The strings in a JSON array (anything else gives none). */
create function public._texts(j jsonb) returns setof text
language sql immutable as $$
  select x from jsonb_array_elements_text(case when jsonb_typeof(j) = 'array' then j else '[]'::jsonb end) x
$$;

/** '%text%' for ilike, with %, _ and \ taken literally. */
create function public._like(t text) returns text
language sql immutable as $$
  select '%' || replace(replace(replace(t, chr(92), chr(92) || chr(92)), '%', chr(92) || '%'), '_', chr(92) || '_') || '%'
$$;

create function public.search_food(q text, terms jsonb default null, kinds jsonb default null, lat float8 default null, lng float8 default null,
                                   radius float8 default null, lim int default 20) returns jsonb
language sql stable security definer set search_path = public as $$
  with s as (select * from settings where id = 1),
  typed as (select _like(lower(_clean(q))) as pat),
  -- Each extra term as a pattern over _words(): word start, or the whole word when under 4 letters.
  t as (select array(select distinct case when length(w) < 4 then '% ' || w || ' %' else '% ' || w || '%' end
                     from (select btrim(_words(x)) as w from _texts(terms) x) y
                     where length(w) between 2 and 60 and w !~ '[%_\\]' limit 40) as pats),
  k as (select array(select x from _texts(kinds) x where x = any (_kind_list())) as keys),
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

revoke execute on function public._words(text), public._texts(jsonb), public._like(text) from public, anon, authenticated;
revoke execute on function public.search_food(text, jsonb, jsonb, float8, float8, float8, int) from public;
grant execute on function public.search_food(text, jsonb, jsonb, float8, float8, float8, int) to anon, authenticated;
