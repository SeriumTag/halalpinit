-- HalalPinIt rules. The app calls only these functions (supabase.rpc). Each one checks who is
-- asking and applies the rule in one transaction, so nothing can be skipped by calling the API by hand.
-- Errors carry a short code in HINT that the app reacts to: login, confirm, gone, dup, or a form field name.

-- ---------- helpers (not callable from the API) ----------

create function public._fail(msg text, code text default '', extra text default '') returns void
language plpgsql as $$
begin
  raise exception '%', msg using hint = code, detail = extra;
end $$;

create function public._settings() returns public.settings
language sql stable as $$ select * from public.settings where id = 1 $$;

/** The signed-in user, who must have confirmed their email with the code. */
create function public._me() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then perform _fail('Log in first.', 'login'); end if;
  if not exists (select 1 from auth.users where id = uid and email_confirmed_at is not null) then
    perform _fail('Confirm your email with the code we sent first.', 'confirm');
  end if;
  return uid;
end $$;

create function public._dist(lat1 float8, lng1 float8, lat2 float8, lng2 float8) returns float8
language sql immutable as $$
  select 6371000 * 2 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)))
$$;

create function public._slug(t text) returns text
language sql immutable as $$
  select coalesce(nullif(left(btrim(regexp_replace(lower(t), '[^a-z0-9]+', '-', 'g'), '-'), 60), ''), 'item')
$$;

create function public._clean(t text) returns text
language sql immutable as $$ select btrim(regexp_replace(coalesce(t, ''), '\s+', ' ', 'g')) $$;

create function public._visible(p public.places, s public.settings) returns boolean
language sql stable as $$
  select p.status = 'confirmed' or (p.status = 'unconfirmed' and p.active_at > now() - make_interval(days => s.stale_days))
$$;

create function public._kind_ok(p public.places, kind text) returns boolean
language sql immutable as $$
  select case kind when 'certified' then p.certified when 'muslim' then p.muslim_owned else true end
$$;

create function public._place_json(p public.places, me uuid) returns jsonb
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
    'posts', (select count(*) from posts po join bloggers b on b.user_id = po.blogger_id
              where po.place_id = p.id and not po.hidden and b.status = 'approved'),
    'createdAt', p.created_at)
$$;

create function public._post_json(po public.posts) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', po.id, 'slug', po.slug, 'title', po.title,
    'excerpt', left(regexp_replace(po.body, '\s+', ' ', 'g'), 180),
    'penName', b.pen_name, 'placeId', pl.id, 'placeName', pl.name, 'placeSlug', pl.slug,
    'createdAt', po.created_at)
  from bloggers b, places pl where b.user_id = po.blogger_id and pl.id = po.place_id
$$;

create function public._post_visible(po public.posts) returns boolean
language sql stable security definer set search_path = public as $$
  select not po.hidden and exists (select 1 from bloggers b where b.user_id = po.blogger_id and b.status = 'approved')
$$;

/** The place, locked for this change. Fails if it is not on the map. */
create function public._live(pid bigint) returns public.places
language plpgsql security definer set search_path = public as $$
declare p places;
begin
  select * into p from places where id = pid for update;
  if not found or p.status = 'removed' then perform _fail('That spot is not on the map any more.', 'gone'); end if;
  return p;
end $$;

create function public._remove(pid bigint, reason text) returns void
language sql security definer set search_path = public as $$
  update places set status = 'removed', removed_reason = reason, status_at = now() where id = pid
$$;

/** Applies the vote counts to a place's badges and status. */
create function public._settle(pid bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  s settings := _settings();
  p places;
  n jsonb;
  closed int;
begin
  select * into p from places where id = pid;
  select coalesce(jsonb_object_agg(claim, c), '{}'::jsonb) into n
    from (select claim, count(*) as c from badge_votes where place_id = pid group by claim) v;
  select coalesce(sum(value), 0) into closed from closed_reports where place_id = pid;

  if closed >= s.close_at then perform _remove(pid, 'closed'); return; end if;
  if coalesce((n ->> 'not_halal')::int, 0) >= s.confirm_at then perform _remove(pid, 'lapsed'); return; end if;

  if p.certified and coalesce((n ->> 'lost_certified')::int, 0) >= s.confirm_at then
    p.certified := false; p.certified_confirmed := false; p.cert_body := ''; p.owner_set_at := null;
    delete from badge_votes where place_id = pid and claim in ('certified', 'lost_certified');
  elsif not p.certified_confirmed and coalesce((n ->> 'certified')::int, 0) >= s.confirm_at then
    p.certified := true; p.certified_confirmed := true;
    delete from badge_votes where place_id = pid and claim = 'lost_certified';
  end if;

  if p.muslim_owned and coalesce((n ->> 'lost_muslim_owned')::int, 0) >= s.confirm_at then
    p.muslim_owned := false; p.muslim_confirmed := false; p.owner_set_at := null;
    delete from badge_votes where place_id = pid and claim in ('muslim_owned', 'lost_muslim_owned');
  elsif not p.muslim_confirmed and coalesce((n ->> 'muslim_owned')::int, 0) >= s.confirm_at then
    p.muslim_owned := true; p.muslim_confirmed := true;
    delete from badge_votes where place_id = pid and claim = 'lost_muslim_owned';
  end if;

  update places set
    certified = p.certified, certified_confirmed = p.certified_confirmed, cert_body = p.cert_body,
    muslim_owned = p.muslim_owned, muslim_confirmed = p.muslim_confirmed, owner_set_at = p.owner_set_at,
    status = case when p.certified_confirmed or p.muslim_confirmed then 'confirmed' else 'unconfirmed' end,
    status_at = case when status <> (case when p.certified_confirmed or p.muslim_confirmed then 'confirmed' else 'unconfirmed' end)
                     then now() else status_at end,
    active_at = now()
  where id = pid;

  if not p.certified and not p.muslim_owned then perform _remove(pid, 'lapsed'); end if;
end $$;

create function public._rate(me uuid, what text) returns void
language plpgsql security definer set search_path = public as $$
declare s settings := _settings(); n int;
begin
  if what = 'pin' then
    select count(*) into n from places where created_by = me and created_at > now() - interval '1 day';
    if n >= s.pins_per_day then perform _fail('That is enough pins for today. Come back tomorrow!'); end if;
  elsif what = 'vote' then
    select (select count(*) from badge_votes where user_id = me and created_at > now() - interval '1 day')
         + (select count(*) from worth where user_id = me and created_at > now() - interval '1 day')
         + (select count(*) from closed_reports where user_id = me and created_at > now() - interval '1 day') into n;
    if n >= s.votes_per_day then perform _fail('That is a lot of votes for one day. Come back tomorrow!'); end if;
  elsif what = 'post' then
    select count(*) into n from posts where blogger_id = me and created_at > now() - interval '1 day';
    if n >= s.posts_per_day then perform _fail('That is enough posts for today. Come back tomorrow!'); end if;
  end if;
end $$;

create function public._is_admin(me uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = me and role = 'admin')
$$;

-- ---------- reading (guests too) ----------

create function public.get_settings() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('confirmAt', confirm_at, 'closeAt', close_at) from settings where id = 1
$$;

/** "Halal near me": live places within radius metres, nearest first. */
create function public.places_near(lat float8, lng float8, radius float8 default 2000, kind text default 'all') returns jsonb
language sql stable security definer set search_path = public as $$
  with s as (select * from settings where id = 1),
  r as (select least(greatest(coalesce(radius, 2000), 100), 20000) as m),
  hits as (
    select p, _dist(places_near.lat, places_near.lng, p.lat, p.lng) as d
    from places p, s, r
    where p.status <> 'removed'
      and p.lat between places_near.lat - r.m / 111320.0 and places_near.lat + r.m / 111320.0
      and p.lng between places_near.lng - r.m / (111320.0 * greatest(cos(radians(places_near.lat)), 0.01))
                    and places_near.lng + r.m / (111320.0 * greatest(cos(radians(places_near.lat)), 0.01))
      and _visible(p, s) and _kind_ok(p, kind)
  )
  select coalesce(jsonb_agg(_place_json(x.p, auth.uid()) || jsonb_build_object('distance', round(x.d)) order by x.d), '[]'::jsonb)
  from (select * from hits, r where hits.d <= r.m order by hits.d limit 500) x
$$;

create function public.places_in_box(s float8, w float8, n float8, e float8, kind text default 'all') returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(_place_json(x.p, auth.uid())), '[]'::jsonb)
  from (
    select p from places p, settings st
    where st.id = 1 and p.status <> 'removed'
      and p.lat between s and n and p.lng between w and e
      and _visible(p, st) and _kind_ok(p, kind)
    order by (p.status = 'confirmed') desc, p.active_at desc
    limit 500
  ) x
$$;

create function public.search_places(q text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(_place_json(x.p, auth.uid())), '[]'::jsonb)
  from (
    select p from places p, settings st
    where st.id = 1 and length(_clean(q)) >= 2 and p.status <> 'removed' and _visible(p, st)
      and (p.name ilike '%' || replace(replace(replace(_clean(q), chr(92), chr(92) || chr(92)), '%', chr(92) || '%'), '_', chr(92) || '_') || '%'
        or p.address ilike '%' || replace(replace(replace(_clean(q), chr(92), chr(92) || chr(92)), '%', chr(92) || '%'), '_', chr(92) || '_') || '%')
    order by (p.status = 'confirmed') desc, p.name
    limit 8
  ) x
$$;

create function public.place_detail(place_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p places;
begin
  select * into p from places where id = place_id;
  if not found or p.status = 'removed' then perform _fail('That spot is not on the map any more.', 'gone'); end if;
  return _place_json(p, auth.uid());
end $$;

create function public.posts_recent(before_id bigint default null, lim int default 20) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(_post_json(x.po) order by (x.po).id desc), '[]'::jsonb)
  from (select po from posts po where _post_visible(po) and (before_id is null or po.id < before_id)
        order by po.id desc limit least(greatest(coalesce(lim, 20), 1), 50)) x
$$;

create function public.posts_for_place(place_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(_post_json(x.po) order by (x.po).id desc), '[]'::jsonb)
  from (select po from posts po where po.place_id = posts_for_place.place_id and _post_visible(po)
        order by po.id desc limit 50) x
$$;

-- Pages for search engines (used by the Netlify functions).

create function public.place_page(slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('place', _place_json(p, null), 'posts', posts_for_place(p.id))
  from places p where p.slug = place_page.slug and p.status <> 'removed'
$$;

create function public.post_page(slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'post', _post_json(po) || jsonb_build_object('body', po.body),
    'blogger', jsonb_build_object('penName', b.pen_name, 'bio', b.bio, 'site', b.site_url),
    'place', case when pl.status <> 'removed' then _place_json(pl, null) end,
    'more', coalesce((select jsonb_agg(_post_json(x.o) order by (x.o).id desc) from
      (select o from posts o where o.blogger_id = po.blogger_id and o.id <> po.id and not o.hidden order by o.id desc limit 5) x), '[]'::jsonb))
  from posts po join bloggers b on b.user_id = po.blogger_id join places pl on pl.id = po.place_id
  where po.slug = post_page.slug and _post_visible(po)
$$;

create function public.blogger_page(pen text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'penName', b.pen_name, 'bio', b.bio, 'site', b.site_url,
    'posts', coalesce((select jsonb_agg(_post_json(x.o) order by (x.o).id desc) from
      (select o from posts o where o.blogger_id = b.user_id and not o.hidden order by o.id desc limit 100) x), '[]'::jsonb))
  from bloggers b where lower(b.pen_name) = lower(pen) and b.status = 'approved'
$$;

create function public.sitemap_entries() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'places', coalesce((select jsonb_agg(jsonb_build_object('slug', p.slug, 'at', p.active_at)) from places p
                        where p.status = 'confirmed'), '[]'::jsonb),
    'posts', coalesce((select jsonb_agg(jsonb_build_object('slug', po.slug, 'at', po.created_at)) from posts po
                       where _post_visible(po)), '[]'::jsonb),
    'bloggers', coalesce((select jsonb_agg(jsonb_build_object('pen', b.pen_name)) from bloggers b
                          where b.status = 'approved'), '[]'::jsonb))
$$;

-- ---------- signed-in, confirmed users ----------

create function public.my_profile() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := _me();
begin
  return (select jsonb_build_object(
    'name', pr.name, 'role', pr.role,
    'blogger', (select jsonb_build_object('penName', b.pen_name, 'bio', b.bio, 'site', b.site_url, 'status', b.status)
                from bloggers b where b.user_id = me),
    'claims', coalesce((select jsonb_agg(jsonb_build_object('placeId', c.place_id, 'status', c.status)) from owner_claims c
                        where c.user_id = me), '[]'::jsonb),
    'posts', coalesce((select jsonb_agg(_post_json(po) || jsonb_build_object('hidden', po.hidden) order by po.id desc)
                       from posts po where po.blogger_id = me), '[]'::jsonb))
    from profiles pr where pr.id = me);
end $$;

create function public.my_places() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := _me();
begin
  return coalesce((select jsonb_agg(_place_json(x.p, me) order by (x.p).id desc) from
    (select p from places p where (p.created_by = me or p.owner_id = me) and p.removed_reason is distinct from 'owner'
     order by p.id desc limit 200) x), '[]'::jsonb);
end $$;

create function public.create_place(place jsonb) returns jsonb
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

/** A pinner can take back their own pin while it is still unconfirmed. */
create function public.delete_place(place_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places := _live(place_id);
begin
  if p.created_by is distinct from me then perform _fail('Only the person who pinned it can do that.'); end if;
  if p.status = 'confirmed' then perform _fail('Others have confirmed this place, so it stays.'); end if;
  perform _remove(p.id, 'owner');
end $$;

/**
 * "I confirm" a claim about a place, or take it back (on = false).
 * certified / muslim_owned: confirm or propose that badge.
 * lost_certified / lost_muslim_owned: that badge no longer applies.
 * not_halal: neither applies any more.
 */
create function public.cast_vote(place_id bigint, claim text, active boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places := _live(place_id);
begin
  if cast_vote.claim is null or cast_vote.claim not in ('certified', 'muslim_owned', 'lost_certified', 'lost_muslim_owned', 'not_halal') then
    perform _fail('Choose what you are confirming.');
  end if;
  if active then
    perform _rate(me, 'vote');
    if cast_vote.claim = 'lost_certified' and not p.certified then perform _fail('This place is not shown as halal certified.'); end if;
    if cast_vote.claim = 'lost_muslim_owned' and not p.muslim_owned then perform _fail('This place is not shown as Muslim-owned.'); end if;
    -- A person cannot back both sides at once.
    delete from badge_votes v where v.place_id = p.id and v.user_id = me and v.claim = any (case cast_vote.claim
      when 'certified' then array['lost_certified', 'not_halal']
      when 'lost_certified' then array['certified']
      when 'muslim_owned' then array['lost_muslim_owned', 'not_halal']
      when 'lost_muslim_owned' then array['muslim_owned']
      else array['certified', 'muslim_owned'] end);
    insert into badge_votes (place_id, user_id, claim) values (p.id, me, cast_vote.claim) on conflict do nothing;
  else
    delete from badge_votes v where v.place_id = p.id and v.user_id = me and v.claim = cast_vote.claim;
  end if;
  perform _settle(p.id);
  select * into p from places where id = p.id;
  return _place_json(p, me);
end $$;

create function public.set_worth(place_id bigint, level int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places := _live(place_id);
begin
  if level is null or level not in (0, 1, 2) then perform _fail('Invalid choice.'); end if;
  if level = 0 then
    delete from worth w where w.place_id = p.id and w.user_id = me;
  else
    perform _rate(me, 'vote');
    insert into worth (place_id, user_id, level) values (p.id, me, level)
    on conflict on constraint worth_pkey do update set level = excluded.level;
  end if;
  return _place_json(p, me);
end $$;

create function public.report_closed(place_id bigint, value int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places := _live(place_id);
begin
  if value is null or value not in (-1, 0, 1) then perform _fail('Invalid choice.'); end if;
  if value = 0 then
    delete from closed_reports c where c.place_id = p.id and c.user_id = me;
  else
    perform _rate(me, 'vote');
    insert into closed_reports (place_id, user_id, value) values (p.id, me, value)
    on conflict on constraint closed_reports_pkey do update set value = excluded.value;
  end if;
  perform _settle(p.id);
  select * into p from places where id = p.id;
  return _place_json(p, me);
end $$;

-- ---------- owners ----------

create function public.submit_owner_claim(place_id bigint, note text, phone text) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places := _live(place_id);
begin
  if p.owner_id is not null then perform _fail('This place already has a confirmed owner.'); end if;
  if length(_clean(note)) not between 10 and 500 then
    perform _fail('Tell us how we can check you own it (10 to 500 characters).', 'note');
  end if;
  if _clean(phone) !~ '^\+?[0-9 ()-]{6,20}$' then perform _fail('Enter a phone number we can call.', 'phone'); end if;
  insert into owner_claims (place_id, user_id, note, phone) values (p.id, me, _clean(note), _clean(phone))
  on conflict on constraint owner_claims_place_id_user_id_key do update set note = excluded.note, phone = excluded.phone,
    status = 'pending', created_at = now(), decided_at = null;
end $$;

/** The confirmed owner states the badges directly. Community votes start fresh from here. */
create function public.owner_set_status(place_id bigint, certified boolean, cert_body text, muslim_owned boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places := _live(place_id);
begin
  if p.owner_id is distinct from me then perform _fail('Only the confirmed owner can do that.'); end if;
  if certified and (cert_body is null or cert_body not in ('MUIS', 'JAKIM', 'Other')) then
    perform _fail('Who issued the halal certificate?', 'certBody');
  end if;
  delete from badge_votes v where v.place_id = p.id;
  if not coalesce(certified, false) and not coalesce(muslim_owned, false) then
    perform _remove(p.id, 'lapsed');
  else
    update places set certified = owner_set_status.certified, certified_confirmed = owner_set_status.certified,
      cert_body = case when owner_set_status.certified then owner_set_status.cert_body else '' end,
      muslim_owned = owner_set_status.muslim_owned, muslim_confirmed = owner_set_status.muslim_owned,
      owner_set_at = now(), status = 'confirmed', status_at = now(), active_at = now()
    where id = p.id;
  end if;
  select * into p from places where id = p.id;
  return _place_json(p, me);
end $$;

-- ---------- bloggers ----------

create function public.apply_blogger(pen_name text, bio text, site_url text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); v_pen text := _clean(pen_name); v_bio text := btrim(coalesce(bio, '')); v_site text := btrim(coalesce(site_url, ''));
begin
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
  insert into bloggers (user_id, pen_name, bio, site_url) values (me, v_pen, v_bio, v_site)
  on conflict (user_id) do update set pen_name = excluded.pen_name, bio = excluded.bio, site_url = excluded.site_url,
    -- Editing an approved profile keeps the approval; a rejected one goes back in the queue.
    status = case when bloggers.status = 'approved' then 'approved' else 'pending' end,
    created_at = case when bloggers.status = 'approved' then bloggers.created_at else now() end;
  return my_profile();
end $$;

create function public.create_post(place_id bigint, title text, body text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := _me(); p places := _live(place_id);
  v_title text := _clean(title);
  v_body text := btrim(regexp_replace(replace(coalesce(body, ''), E'\r', ''), E'\n{3,}', E'\n\n', 'g'));
  po posts;
begin
  if not exists (select 1 from bloggers b where b.user_id = me and b.status = 'approved') then
    perform _fail('Only approved bloggers can write posts.');
  end if;
  perform _rate(me, 'post');
  if length(v_title) not between 5 and 100 then perform _fail('Give it a title of 5 to 100 characters.', 'title'); end if;
  if length(v_body) not between 300 and 5000 then
    perform _fail(format('Write between 300 and 5,000 characters (now %s).', length(v_body)), 'body');
  end if;
  insert into posts (blogger_id, place_id, title, body) values (me, p.id, v_title, v_body) returning * into po;
  update posts set slug = _slug(v_title) || '-' || po.id where id = po.id returning * into po;
  update places set active_at = now() where id = p.id;
  return _post_json(po);
end $$;

create function public.delete_post(post_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := _me();
begin
  delete from posts where id = post_id and blogger_id = me;
  if not found then perform _fail('That post is not yours.'); end if;
end $$;

-- ---------- admin ----------

create function public.admin_queue() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := _me();
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  return jsonb_build_object(
    'claims', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'note', c.note, 'phone', c.phone, 'createdAt', c.created_at,
        'user', pr.name, 'email', u.email, 'placeId', p.id, 'placeName', p.name, 'placeSlug', p.slug, 'address', p.address)
        order by c.created_at)
      from owner_claims c join profiles pr on pr.id = c.user_id join auth.users u on u.id = c.user_id join places p on p.id = c.place_id
      where c.status = 'pending'), '[]'::jsonb),
    'bloggers', coalesce((select jsonb_agg(jsonb_build_object('userId', b.user_id, 'penName', b.pen_name, 'bio', b.bio,
        'site', b.site_url, 'status', b.status, 'user', pr.name, 'email', u.email, 'createdAt', b.created_at) order by b.status <> 'pending', b.created_at)
      from bloggers b join profiles pr on pr.id = b.user_id join auth.users u on u.id = b.user_id), '[]'::jsonb),
    'posts', coalesce((select jsonb_agg(_post_json(x.po) || jsonb_build_object('hidden', (x.po).hidden) order by (x.po).id desc)
      from (select po from posts po order by po.id desc limit 100) x), '[]'::jsonb));
end $$;

create function public.admin_decide_claim(claim_id bigint, approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); c owner_claims;
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  select * into c from owner_claims where id = claim_id and status = 'pending' for update;
  if not found then perform _fail('That claim was already decided.'); end if;
  update owner_claims set status = case when approve then 'approved' else 'rejected' end, decided_at = now() where id = c.id;
  if approve then
    update places set owner_id = c.user_id where id = c.place_id;
    update owner_claims set status = 'rejected', decided_at = now() where place_id = c.place_id and status = 'pending';
  end if;
end $$;

create function public.admin_decide_blogger(user_id uuid, approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := _me();
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  update bloggers b set status = case when approve then 'approved' else 'rejected' end, decided_at = now()
  where b.user_id = admin_decide_blogger.user_id;
  if not found then perform _fail('No such blogger.'); end if;
end $$;

create function public.admin_set_post_hidden(post_id bigint, hidden boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := _me();
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  update posts set hidden = admin_set_post_hidden.hidden where id = post_id;
end $$;

-- ---------- who may call what ----------

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.get_settings(), public.places_near(float8, float8, float8, text), public.places_in_box(float8, float8, float8, float8, text),
  public.search_places(text), public.place_detail(bigint), public.posts_recent(bigint, int), public.posts_for_place(bigint),
  public.place_page(text), public.post_page(text), public.blogger_page(text), public.sitemap_entries()
to anon, authenticated;
grant execute on function
  public.my_profile(), public.my_places(), public.create_place(jsonb), public.delete_place(bigint),
  public.cast_vote(bigint, text, boolean), public.set_worth(bigint, int), public.report_closed(bigint, int),
  public.submit_owner_claim(bigint, text, text), public.owner_set_status(bigint, boolean, text, boolean),
  public.apply_blogger(text, text, text), public.create_post(bigint, text, text), public.delete_post(bigint),
  public.admin_queue(), public.admin_decide_claim(bigint, boolean), public.admin_decide_blogger(uuid, boolean),
  public.admin_set_post_hidden(bigint, boolean)
to authenticated;
