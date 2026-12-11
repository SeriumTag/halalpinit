-- Duplicates: the admin page lists places that look listed twice, and the admin keeps one. The other leaves the map
-- as "Listed twice", its favourites, "worth it" votes and blog posts move to the kept place, and its page sends
-- people on to the kept one. Pin it also catches more look-alikes before they are pinned.

alter table public.places drop constraint if exists places_removed_reason_check;
alter table public.places add constraint places_removed_reason_check
  check (removed_reason in ('lapsed', 'closed', 'owner', 'duplicate'));
alter table public.places add column merged_into bigint references public.places (id) on delete set null;

-- Pairs the admin said are two different places.
create table public.not_duplicates (
  a bigint not null references public.places (id) on delete cascade,
  b bigint not null references public.places (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (a, b),
  check (a < b)
);
alter table public.not_duplicates enable row level security;
revoke all on public.not_duplicates from anon, authenticated;

/** A unit to compare: "#01-K18/k19" and "#01-k18" match, as do "#01-170A" and "#01-170". Empty when there is none. */
create function public._unit_key(u text) returns text
language sql immutable set search_path = public as $$
  select regexp_replace(regexp_replace(upper(split_part(split_part(coalesce(u, ''), '/', 1), ',', 1)), '[^0-9A-Z-]', '', 'g'), '([0-9])[A-Z]$', '\1')
$$;

/** The postal code in an address (Singapore 6 digits, Malaysia 5), or null. */
create function public._postcode(a text) returns text
language sql immutable set search_path = public as $$
  select substring(coalesce(a, '') from '\m([0-9]{5,6})\M')
$$;

/** True when two places look like the same one: see the rules below. */
create function public._look_alike(x public.places, y public.places) returns boolean
language sql stable set search_path = public as $$
  select (x.name_key = y.name_key
          or (least(length(x.name_key), length(y.name_key)) >= 4
              and (strpos(x.name_key, y.name_key) > 0 or strpos(y.name_key, x.name_key) > 0)))
    -- Two different units or levels (two outlets in one mall) are two places.
    and not (_unit_key(x.unit) <> '' and _unit_key(y.unit) <> '' and _unit_key(x.unit) <> _unit_key(y.unit))
    and x.level = y.level
    and (_dist(x.lat, x.lng, y.lat, y.lng) < 100
         -- The same unit and postal code: the same shop, even when one pin sits a little off.
         or (_unit_key(x.unit) <> '' and _unit_key(x.unit) = _unit_key(y.unit)
             and _postcode(x.address) is not null and _postcode(x.address) = _postcode(y.address)
             and _dist(x.lat, x.lng, y.lat, y.lng) < 1000))
$$;

create function public._dup_side(p public.places) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', p.id, 'slug', p.slug, 'name', p.name, 'address', p.address, 'level', p.level, 'unit', p.unit,
    'muis', p.muis_cert is not null, 'status', p.status, 'by', (select name from profiles where id = p.created_by),
    'certified', p.certified, 'muslimOwned', p.muslim_owned, 'createdAt', p.created_at,
    'loves', (select count(*) from worth w where w.place_id = p.id),
    'favourites', (select count(*) from favourites f where f.place_id = p.id),
    'posts', (select count(*) from posts po where po.place_id = p.id))
$$;

/** Admin: places that look listed twice, closest matches first. */
create function public.admin_duplicates() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := _me();
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('a', _dup_side(x.a), 'b', _dup_side(x.b), 'metres', x.m, 'sameUnit', x.su)
                                    order by x.su desc, x.m, (x.a).name)
    from (
      select a, b, round(_dist(a.lat, a.lng, b.lat, b.lng))::int as m,
             (_unit_key(a.unit) <> '' and _unit_key(a.unit) = _unit_key(b.unit)) as su
      from places a join places b on a.id < b.id
        and b.lat between a.lat - 0.01 and a.lat + 0.01 and b.lng between a.lng - 0.01 and a.lng + 0.01
      where a.status <> 'removed' and b.status <> 'removed' and _look_alike(a, b)
        and not exists (select 1 from not_duplicates n where n.a = a.id and n.b = b.id)
      limit 300) x), '[]'::jsonb);
end $$;

/** Admin: keeps one place and takes the other off the map as "Listed twice", moving what people gave it. */
create function public.admin_merge_place(keep_id bigint, drop_id bigint) returns void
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
  update posts set place_id = k.id where place_id = d.id;
  update flags set status = 'done', decided_at = now() where place_id = d.id and status in ('open', 'admin');
  update places set merged_into = k.id, active_at = now() where id = d.id;
  update places set active_at = now() where id = k.id;
  perform _remove(d.id, 'duplicate', format('Listed twice: same as %s', k.name));
end $$;

/** Admin: says two places that look alike are really two places, so they stop showing as a pair. */
create function public.admin_not_duplicate(a bigint, b bigint) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := _me();
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  insert into not_duplicates (a, b) values (least(a, b), greatest(a, b)) on conflict do nothing;
end $$;

/** Where a place listed twice went: the kept place, if it is still on the map. */
create function public._moved_to(p public.places) returns public.places
language sql stable security definer set search_path = public as $$
  select k from places k where p.removed_reason = 'duplicate' and k.id = p.merged_into and k.status <> 'removed'
$$;

-- Same as before, but a place listed twice says where the kept one is.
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
  return _place_json(p, auth.uid());
end $$;

-- Same as before, plus { moved: slug } for a place listed twice, so its old link can send people on.
create or replace function public.place_page(slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when p.status <> 'removed' then jsonb_build_object('place', _place_json(p, null), 'posts', posts_for_place(p.id))
              when (_moved_to(p)).slug is not null then jsonb_build_object('moved', (_moved_to(p)).slug) end
  from places p where p.slug = place_page.slug
$$;

-- Same as before, plus: a name that contains (or is contained in) a place's name close by, or the same unit and
-- postal code, is already on the map ("A-Po Hokkien Mee" next to "A-Po Hokkien Mee (MR1) @ The Food Market").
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
  -- The pinner's word is the first of the confirmations each badge needs.
  insert into badge_votes (place_id, user_id, claim)
  select p.id, me, c from unnest(array[case when v_cert then 'certified' end, case when v_muslim then 'muslim_owned' end]) c
  where c is not null;
  perform _settle(p.id);
  select * into p from places where id = p.id;
  return _place_json(p, me);
end $$;

revoke execute on function public._unit_key(text), public._postcode(text), public._look_alike(public.places, public.places),
  public._dup_side(public.places), public._moved_to(public.places),
  public.admin_duplicates(), public.admin_merge_place(bigint, bigint), public.admin_not_duplicate(bigint, bigint)
  from public, anon, authenticated;
grant execute on function public.admin_duplicates(), public.admin_merge_place(bigint, bigint), public.admin_not_duplicate(bigint, bigint)
  to authenticated;
