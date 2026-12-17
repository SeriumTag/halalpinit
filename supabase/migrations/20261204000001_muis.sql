-- MUIS halal list: an admin syncs the official list of certified places onto the map.
-- A place from the list carries its certificate number. It shows "Halal certified (MUIS)" at once, and the community
-- can still say it closed or lost its certificate, as with any place. The sync never overrides what the community did.

alter table public.places add column muis_cert text, add column muis_seen_at timestamptz;
create unique index places_muis_cert on public.places (muis_cert) where muis_cert is not null;

-- Same as before, plus 'muis' so the app can say where the place came from.
create or replace function public._place_json(p public.places, me uuid) returns jsonb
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
    'worth', jsonb_build_object(
      'one', (select count(*) from worth where place_id = p.id and level = 1),
      'two', (select count(*) from worth where place_id = p.id and level = 2)),
    'myWorth', coalesce((select level from worth where place_id = p.id and user_id = me), 0),
    'closedNet', greatest(0, coalesce((select sum(value) from closed_reports where place_id = p.id), 0)),
    'myClosed', coalesce((select value from closed_reports where place_id = p.id and user_id = me), 0),
    'mine', me is not null and p.created_by = me,
    'by', (select name from profiles where id = p.created_by),
    'muis', p.muis_cert is not null,
    'posts', (select count(*) from posts po join bloggers b on b.user_id = po.blogger_id
              where po.place_id = p.id and not po.hidden and b.status = 'approved'),
    'createdAt', p.created_at)
$$;

/** Starts a sync: the time it started (places seen after it are on the list) and how many list places are on the map. */
create function public.admin_muis_begin() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me();
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  return jsonb_build_object('started', now(),
    'onMap', (select count(*) from places where muis_cert is not null and status <> 'removed'),
    'lastSeen', (select max(muis_seen_at) from places),
    'known', coalesce((select jsonb_agg(muis_cert) from places where muis_cert is not null), '[]'::jsonb));
end $$;

/**
 * Adds a batch from the list: [{ cert, name, address, unit, level, type, lat, lng }].
 * Known certificate: only noted as seen, so it needs no location (a place the community removed stays removed).
 * Same name pinned within 80 m: that pin gets the MUIS badge. Otherwise a new place.
 */
create function public.admin_muis_import(items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := _me();
  s settings := _settings();
  it jsonb;
  v_cert text; v_name text; v_key text; v_address text; v_unit text; v_type text;
  v_lat float8; v_lng float8; v_level int;
  pid bigint;
  added int := 0; linked int := 0; kept int := 0; skipped int := 0;
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  if jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items) > 500 then
    perform _fail('Send at most 500 places at a time.');
  end if;
  for it in select value from jsonb_array_elements(items) loop
    v_cert := _clean(it ->> 'cert');
    if v_cert = '' or length(v_cert) > 40 then skipped := skipped + 1; continue; end if;
    -- A certificate already on the map is only noted as still listed (a place the community removed stays removed).
    update places set muis_seen_at = now() where muis_cert = v_cert returning id into pid;
    if pid is not null then kept := kept + 1; continue; end if;

    v_name := left(_clean(it ->> 'name'), 80);
    v_key := regexp_replace(lower(v_name), '[^[:alnum:]]+', '', 'g');
    v_address := left(_clean(it ->> 'address'), 200);
    v_unit := left(_clean(it ->> 'unit'), 16);
    v_type := it ->> 'type';
    v_lat := case when jsonb_typeof(it -> 'lat') = 'number' then (it ->> 'lat')::float8 end;
    v_lng := case when jsonb_typeof(it -> 'lng') = 'number' then (it ->> 'lng')::float8 end;
    v_level := case when coalesce(it ->> 'level', '') ~ '^-?[0-9]{1,3}$' then (it ->> 'level')::int end;
    -- Singapore only, and everything a normal pin needs.
    if v_key = '' or length(v_address) < 3 or v_level is null or v_level not between -9 and 120
       or v_lat is null or v_lng is null or v_lat not between 1.1 and 1.5 or v_lng not between 103.55 and 104.1
       or v_type is null or v_type not in ('restaurant', 'stall', 'cafe', 'fastfood', 'grill', 'seafood', 'dessert', 'bakery') then
      skipped := skipped + 1; continue;
    end if;

    select x.id into pid from places x
    where x.muis_cert is null and x.status <> 'removed'
      and x.lat between v_lat - 0.001 and v_lat + 0.001 and x.lng between v_lng - 0.001 and v_lng + 0.001
      and _dist(x.lat, x.lng, v_lat, v_lng) < 80
      and (x.name_key = v_key or (least(length(x.name_key), length(v_key)) >= 4
           and (strpos(x.name_key, v_key) > 0 or strpos(v_key, x.name_key) > 0)))
    order by x.name_key = v_key desc, _dist(x.lat, x.lng, v_lat, v_lng)
    limit 1 for update;
    if pid is not null then
      update places set muis_cert = v_cert, muis_seen_at = now(),
        certified = true, certified_confirmed = true, cert_body = 'MUIS',
        status_at = case when status <> 'confirmed' then now() else status_at end, status = 'confirmed', active_at = now()
      where id = pid;
      delete from badge_votes where place_id = pid and claim = 'lost_certified';
      linked := linked + 1; continue;
    end if;

    -- The community took a place of this name off here recently: leave it off.
    if exists (select 1 from places x where x.name_key = v_key and x.status = 'removed' and x.removed_reason in ('lapsed', 'closed')
               and x.status_at > now() - make_interval(days => s.cooldown_days)
               and x.lat between v_lat - 0.001 and v_lat + 0.001 and _dist(x.lat, x.lng, v_lat, v_lng) < 100) then
      skipped := skipped + 1; continue;
    end if;

    insert into places (created_by, name, name_key, type, lat, lng, address, level, unit,
                        certified, certified_confirmed, cert_body, status, muis_cert, muis_seen_at)
    values (null, v_name, v_key, v_type, v_lat, v_lng, v_address, v_level, v_unit,
            true, true, 'MUIS', 'confirmed', v_cert, now())
    returning id into pid;
    update places set slug = _slug(v_name) || '-' || pid where id = pid;
    added := added + 1;
  end loop;
  return jsonb_build_object('added', added, 'linked', linked, 'kept', kept, 'skipped', skipped);
end $$;

/**
 * Ends a sync: list places not seen since it started lost their certificate. They drop the MUIS badge and,
 * with no other badge, leave the map. Refuses when the list looks cut short, so a bad download removes nothing.
 */
create function public.admin_muis_finish(started timestamptz) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := _me();
  seen int; total int; dropped int := 0;
  p places;
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  select count(*) filter (where muis_seen_at >= started), count(*) into seen, total
    from places where muis_cert is not null and status <> 'removed';
  if seen < total * 0.8 then
    perform _fail(format('Only %s of the %s MUIS places on the map were in this list, so none were taken off. Try again another day.', seen, total));
  end if;
  for p in select * from places where muis_cert is not null and status <> 'removed'
           and (muis_seen_at is null or muis_seen_at < started) for update loop
    update places set muis_cert = null, certified = false, certified_confirmed = false, cert_body = '' where id = p.id;
    delete from badge_votes where place_id = p.id and claim in ('certified', 'lost_certified');
    if p.muslim_owned then perform _settle(p.id); else perform _remove(p.id, 'lapsed'); end if;
    dropped := dropped + 1;
  end loop;
  return jsonb_build_object('dropped', dropped, 'onMap', seen);
end $$;

revoke execute on function public.admin_muis_begin(), public.admin_muis_import(jsonb), public.admin_muis_finish(timestamptz)
  from public, anon, authenticated;
grant execute on function public.admin_muis_begin(), public.admin_muis_import(jsonb), public.admin_muis_finish(timestamptz)
  to authenticated;
