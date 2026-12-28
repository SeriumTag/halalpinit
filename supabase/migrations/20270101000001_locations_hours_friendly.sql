-- 1. Each location keeps its own outside photos, Food Moments and thumbs; branches of a chain share only the logo.
-- 2. Opening hours: the first person's stay, others flag mistakes, the confirmed owner and admins change them at once.
-- 3. Muslim-friendly: the meat is halal, but alcohol is sold there. Never together with the other two halal reasons.

-- ---------- each location on its own ----------

-- Everything that was added up over a chain reads through this. Nothing was ever moved, so each branch simply shows its own again.
create or replace function public._branches(pid bigint) returns setof bigint
language sql immutable as $$ select pid where pid is not null $$;

-- ---------- new columns ----------

alter table public.places add column muslim_friendly boolean not null default false;
alter table public.places add column friendly_confirmed boolean not null default false;
alter table public.places add constraint places_friendly_alone check (not (muslim_friendly and (certified or muslim_owned)) and (muslim_friendly or not friendly_confirmed));
alter table public.places add column hours jsonb;
alter table public.places add column hours_by uuid references public.profiles (id) on delete set null;
alter table public.places add column hours_at timestamptz;
create index places_hours_by on public.places (hours_by, hours_at) where hours_by is not null;

alter table public.badge_votes drop constraint badge_votes_claim_check;
alter table public.badge_votes add constraint badge_votes_claim_check check (claim in ('certified', 'muslim_owned', 'muslim_friendly', 'lost_certified', 'lost_muslim_owned', 'lost_muslim_friendly', 'not_halal'));
alter table public.flags drop constraint flags_kind_check;
alter table public.flags add constraint flags_kind_check check (kind in ('location', 'name', 'other', 'branch', 'hours'));

-- ---------- opening hours ----------

/**
 * Opening hours, checked and tidied: { "mon": [["10:00", "22:00"]], ... }. A day left out is not known, [] is closed,
 * ["00:00", "24:00"] is all day. Up to 2 times a day (a break between them); only the last may pass midnight. {} gives null.
 */
create function public._check_hours(j jsonb) returns jsonb
language plpgsql immutable set search_path = public as $$
declare d text; r jsonb; v jsonb := '{}'::jsonb; i int; n int; o text; c text; was text;
begin
  if j is null or j = 'null'::jsonb then return null; end if;
  if jsonb_typeof(j) <> 'object' then perform _fail('Check the opening hours.', 'hours'); end if;
  foreach d in array array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] loop
    continue when not j ? d;
    r := j -> d;
    if jsonb_typeof(r) <> 'array' or jsonb_array_length(r) > 2 then perform _fail('Check the opening hours.', 'hours'); end if;
    n := jsonb_array_length(r);
    was := null;
    for i in 0 .. n - 1 loop
      if jsonb_typeof(r -> i) <> 'array' or jsonb_array_length(r -> i) <> 2 then perform _fail('Check the opening hours.', 'hours'); end if;
      o := r -> i ->> 0; c := r -> i ->> 1;
      if o is null or c is null or o !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or c !~ '^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$' then
        perform _fail('Fill in both the opening and the closing time.', 'hours');
      end if;
      if o = c then perform _fail('The opening and closing time are the same.', 'hours'); end if;
      if was is not null and o <= was then perform _fail('The second opening time must be after the first closing time.', 'hours'); end if;
      if i < n - 1 and c < o then perform _fail('Only the last closing time can be after midnight.', 'hours'); end if;
      was := c;
    end loop;
    v := v || jsonb_build_object(d, r);
  end loop;
  return nullif(v, '{}'::jsonb);
end $$;

/** The hours of a place for its card: who gave them, when, and whether this person may change them at once. */
create function public._hours_json(p public.places, me uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('hours', p.hours, 'hoursAt', case when p.hours is not null then p.hours_at end,
    'hoursBy', case when p.hours is null then null when p.hours_by = p.owner_id then 'the owner' else (select name from profiles where id = p.hours_by) end,
    'canSetHours', p.hours is null or coalesce(p.hours_by = me, false) or coalesce(p.owner_id = me, false) or (me is not null and _is_admin(me)))
$$;

/** Adds, changes or clears (null) the opening hours. */
create function public.set_hours(place_id bigint, hours jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places; v jsonb := _check_hours(set_hours.hours);
begin
  p := _live(set_hours.place_id);
  select * into p from places where id = p.id for update;
  if p.hours is not null and p.hours_by is distinct from me and p.owner_id is distinct from me and not _is_admin(me) then
    perform _fail('Someone already added the opening hours. If they are wrong, flag them.', 'taken');
  end if;
  if (select count(*) from places x where x.hours_by = me and x.hours_at > now() - interval '1 day') >= 50 and not _is_admin(me) then
    perform _fail('That is a lot of opening hours for one day. Come back tomorrow!');
  end if;
  if p.hours is null and v is null then perform _fail('Add the opening hours first.', 'hours'); end if;
  update places set hours = v, hours_by = case when v is not null then me end, hours_at = case when v is not null then now() end where id = p.id;
  update flags set status = 'outdated', decided_at = now() where flags.place_id = p.id and kind = 'hours' and status = 'open';
  return place_detail(p.id);
end $$;

create or replace function public._flag_before(p places) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', p.name, 'address', p.address, 'level', p.level, 'unit', p.unit, 'lat', p.lat, 'lng', p.lng,
    'hours', p.hours, 'chain', p.chain_key, 'chainName', case when p.chain_key is not null then _chain_name(p.chain_key, p.country) end)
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
  elsif f.kind = 'hours' then
    update places set hours = f.after -> 'hours', hours_by = f.created_by, hours_at = now() where id = f.place_id;
  elsif f.kind = 'branch' then
    update places set chain_key = _chain_resolve(f.after ->> 'chain'), chain_by = 'people', active_at = now() where id = f.place_id;
  end if;
  update flags set status = case when f.kind = 'other' then 'admin' else 'applied' end, decided_at = now() where id = f.id;
  -- Other suggestions for the same thing were made against the old details.
  if f.kind <> 'other' then
    update flags set status = 'outdated', decided_at = now() where place_id = f.place_id and kind = f.kind and status = 'open';
  end if;
end $$;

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
  if kind is null or kind not in ('location', 'name', 'other', 'branch', 'hours') then perform _fail('Choose what is wrong.'); end if;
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
  elsif kind = 'hours' then
    if p.hours is null then perform _fail('Nobody added the opening hours yet. Add them instead.', 'hours'); end if;
    v := jsonb_build_object('hours', _check_hours(after -> 'hours'));
    if v -> 'hours' = 'null'::jsonb then perform _fail('Say what the opening hours really are.', 'hours'); end if;
    if v -> 'hours' = p.hours then perform _fail('Those are the opening hours the map has now.', 'hours'); end if;
    -- Someone already said the same: this is one more person agreeing.
    select f.id into fid from flags f where f.place_id = p.id and f.kind = 'hours' and f.status = 'open' and f.after -> 'hours' = v -> 'hours' order by f.id limit 1;
    if fid is not null then return vote_flag(fid, true); end if;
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
  return _place_json(p, auth.uid()) || jsonb_build_object('chain', _chain_json(p)) || _hours_json(p, auth.uid());
end $$;

create or replace function public.place_page(slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when p.status <> 'removed' then jsonb_build_object('place', _place_json(p, null) || _hours_json(p, null), 'posts', posts_for_place(p.id))
              when (_moved_to(p)).slug is not null then jsonb_build_object('moved', (_moved_to(p)).slug) end
  from places p where p.slug = place_page.slug
$$;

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
  update places set active_at = now(), hours = coalesce(k.hours, d.hours), hours_by = case when k.hours is null then d.hours_by else k.hours_by end,
    hours_at = case when k.hours is null then d.hours_at else k.hours_at end where id = k.id;
  perform _remove(d.id, 'duplicate', format('Listed twice: same as %s', k.name));
end $$;

-- ---------- Muslim-friendly ----------

-- 'all' is what copies of the app from before this ask for: they have no warning to show, so they do not get these places.
create or replace function public._kind_ok(p public.places, kind text) returns boolean
language sql immutable as $$
  select (p.certified and k && array['all', 'certified']) or (p.muslim_owned and k && array['all', 'muslim']) or (p.muslim_friendly and 'friendly' = any (k))
  from (select string_to_array(coalesce(kind, 'all'), ',') as k) x
$$;

create or replace function public._remove(pid bigint, reason text, why text DEFAULT ''::text, was jsonb DEFAULT NULL::jsonb) returns void
language sql security definer set search_path = public as $$
  update places set status = 'removed', removed_reason = reason, removed_why = coalesce(why, ''), status_at = now(),
    removed_was = coalesce(was, jsonb_build_object('certified', certified, 'certifiedConfirmed', certified_confirmed,
      'certBody', cert_body, 'muslimOwned', muslim_owned, 'muslimConfirmed', muslim_confirmed,
      'muslimFriendly', muslim_friendly, 'friendlyConfirmed', friendly_confirmed))
  where id = pid
$$;

create or replace function public._settle(pid bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  s settings := _settings();
  p places;
  n jsonb;
  closed int;
  snap jsonb;
  why text[] := '{}';
begin
  select * into p from places where id = pid;
  snap := jsonb_build_object('certified', p.certified, 'certifiedConfirmed', p.certified_confirmed, 'certBody', p.cert_body,
    'muslimOwned', p.muslim_owned, 'muslimConfirmed', p.muslim_confirmed,
    'muslimFriendly', p.muslim_friendly, 'friendlyConfirmed', p.friendly_confirmed);
  select coalesce(jsonb_object_agg(claim, c), '{}'::jsonb) into n
    from (select claim, count(*) as c from badge_votes where place_id = pid group by claim) v;
  select coalesce(sum(value), 0) into closed from closed_reports where place_id = pid;

  if closed >= s.close_at then perform _remove(pid, 'closed', format('%s people said it closed for good', s.close_at)); return; end if;
  if coalesce((n ->> 'not_halal')::int, 0) >= s.confirm_at then
    perform _remove(pid, 'lapsed', format('%s people said it is not halal any more', s.confirm_at)); return;
  end if;

  if p.certified and coalesce((n ->> 'lost_certified')::int, 0) >= s.confirm_at then
    p.certified := false; p.certified_confirmed := false; p.cert_body := ''; p.owner_set_at := null;
    delete from badge_votes where place_id = pid and claim in ('certified', 'lost_certified');
    why := array_append(why, 'it lost its halal certificate');
  elsif not p.certified_confirmed and coalesce((n ->> 'certified')::int, 0) >= s.confirm_at then
    p.certified := true; p.certified_confirmed := true;
    delete from badge_votes where place_id = pid and claim = 'lost_certified';
  end if;

  if p.muslim_owned and coalesce((n ->> 'lost_muslim_owned')::int, 0) >= s.confirm_at then
    p.muslim_owned := false; p.muslim_confirmed := false; p.owner_set_at := null;
    delete from badge_votes where place_id = pid and claim in ('muslim_owned', 'lost_muslim_owned');
    why := array_append(why, 'it is no longer Muslim-owned');
  elsif not p.muslim_confirmed and coalesce((n ->> 'muslim_owned')::int, 0) >= s.confirm_at then
    p.muslim_owned := true; p.muslim_confirmed := true;
    delete from badge_votes where place_id = pid and claim = 'lost_muslim_owned';
  end if;

  -- Halal meat, but alcohol is sold there: this reason stands alone, so the newest one people agree on wins.
  if p.muslim_friendly and (p.certified_confirmed or p.muslim_confirmed) then
    p.muslim_friendly := false; p.friendly_confirmed := false;
    delete from badge_votes where place_id = pid and claim in ('muslim_friendly', 'lost_muslim_friendly');
  elsif p.muslim_friendly and coalesce((n ->> 'lost_muslim_friendly')::int, 0) >= s.confirm_at then
    p.muslim_friendly := false; p.friendly_confirmed := false; p.owner_set_at := null;
    delete from badge_votes where place_id = pid and claim in ('muslim_friendly', 'lost_muslim_friendly');
    why := array_append(why, 'it is no longer Muslim-friendly');
  elsif not p.friendly_confirmed and coalesce((n ->> 'muslim_friendly')::int, 0) >= s.confirm_at then
    if not p.muslim_friendly then p.owner_set_at := null; end if;
    p.muslim_friendly := true; p.friendly_confirmed := true;
    p.certified := false; p.certified_confirmed := false; p.cert_body := '';
    p.muslim_owned := false; p.muslim_confirmed := false;
    delete from badge_votes where place_id = pid and claim <> 'muslim_friendly' and claim <> 'not_halal';
  end if;

  update places set
    muslim_friendly = p.muslim_friendly, friendly_confirmed = p.friendly_confirmed,
    certified = p.certified, certified_confirmed = p.certified_confirmed, cert_body = p.cert_body,
    muslim_owned = p.muslim_owned, muslim_confirmed = p.muslim_confirmed, owner_set_at = p.owner_set_at,
    status = case when p.certified_confirmed or p.muslim_confirmed or p.friendly_confirmed then 'confirmed' else 'unconfirmed' end,
    status_at = case when status <> (case when p.certified_confirmed or p.muslim_confirmed or p.friendly_confirmed then 'confirmed' else 'unconfirmed' end)
                     then now() else status_at end,
    active_at = now()
  where id = pid;

  if not p.certified and not p.muslim_owned and not p.muslim_friendly then
    perform _remove(pid, 'lapsed', case when cardinality(why) > 0
      then format('%s people said ', s.confirm_at) || array_to_string(why, ' and ') else 'No halal badge left' end, snap);
  end if;
end $$;

create or replace function public.cast_vote(place_id bigint, claim text, active boolean DEFAULT true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places := _live(place_id);
begin
  if cast_vote.claim is null or cast_vote.claim not in ('certified', 'muslim_owned', 'muslim_friendly', 'lost_certified', 'lost_muslim_owned', 'lost_muslim_friendly', 'not_halal') then
    perform _fail('Choose what you are confirming.');
  end if;
  if active then
    perform _rate(me, 'vote');
    if cast_vote.claim = 'lost_certified' and not p.certified then perform _fail('This place is not shown as halal certified.'); end if;
    if cast_vote.claim = 'lost_muslim_owned' and not p.muslim_owned then perform _fail('This place is not shown as Muslim-owned.'); end if;
    if cast_vote.claim = 'lost_muslim_friendly' and not p.muslim_friendly then perform _fail('This place is not shown as Muslim-friendly.'); end if;
    -- A person cannot back both sides at once.
    delete from badge_votes v where v.place_id = p.id and v.user_id = me and v.claim = any (case cast_vote.claim
      when 'certified' then array['lost_certified', 'not_halal', 'muslim_friendly']
      when 'lost_certified' then array['certified']
      when 'muslim_owned' then array['lost_muslim_owned', 'not_halal', 'muslim_friendly']
      when 'lost_muslim_owned' then array['muslim_owned']
      when 'muslim_friendly' then array['certified', 'muslim_owned', 'lost_muslim_friendly', 'not_halal']
      when 'lost_muslim_friendly' then array['muslim_friendly']
      else array['certified', 'muslim_owned', 'muslim_friendly'] end);
    insert into badge_votes (place_id, user_id, claim) values (p.id, me, cast_vote.claim) on conflict do nothing;
  else
    delete from badge_votes v where v.place_id = p.id and v.user_id = me and v.claim = cast_vote.claim;
  end if;
  perform _settle(p.id);
  select * into p from places where id = p.id;
  return _place_json(p, me);
end $$;

drop function public.owner_set_status(bigint, boolean, text, boolean);
create function public.owner_set_status(place_id bigint, certified boolean, cert_body text, muslim_owned boolean, muslim_friendly boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places := _live(place_id);
begin
  if p.owner_id is distinct from me then perform _fail('Only the confirmed owner can do that.'); end if;
  if certified and (cert_body is null or cert_body not in ('MUIS', 'JAKIM', 'Other')) then
    perform _fail('Who issued the halal certificate?', 'certBody');
  end if;
  if coalesce(muslim_friendly, false) and (coalesce(certified, false) or coalesce(muslim_owned, false)) then
    perform _fail('Muslim-friendly means alcohol is sold there, so it cannot go with the other two.', 'halal');
  end if;
  delete from badge_votes v where v.place_id = p.id;
  if not coalesce(certified, false) and not coalesce(muslim_owned, false) and not coalesce(muslim_friendly, false) then
    perform _remove(p.id, 'lapsed');
  else
    update places set certified = coalesce(owner_set_status.certified, false), certified_confirmed = coalesce(owner_set_status.certified, false),
      cert_body = case when owner_set_status.certified then owner_set_status.cert_body else '' end,
      muslim_owned = coalesce(owner_set_status.muslim_owned, false), muslim_confirmed = coalesce(owner_set_status.muslim_owned, false),
      muslim_friendly = coalesce(owner_set_status.muslim_friendly, false), friendly_confirmed = coalesce(owner_set_status.muslim_friendly, false),
      owner_set_at = now(), status = 'confirmed', status_at = now(), active_at = now()
    where id = p.id;
  end if;
  select * into p from places where id = p.id;
  return _place_json(p, me);
end $$;

revoke execute on function public.owner_set_status(bigint, boolean, text, boolean, boolean) from public, anon;
grant execute on function public.owner_set_status(bigint, boolean, text, boolean, boolean) to authenticated;

-- Pinning: as before, plus place.muslimFriendly and place.hours.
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
  v_friendly boolean := coalesce(place -> 'muslimFriendly' = 'true'::jsonb, false);
  v_hours jsonb;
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
  if not v_cert and not v_muslim and not v_friendly then perform _fail('Choose why it is halal.', 'halal'); end if;
  if v_friendly and (v_cert or v_muslim) then perform _fail('Muslim-friendly means alcohol is sold there, so it cannot go with the other two.', 'halal'); end if;
  if v_cert and (v_body is null or v_body not in ('MUIS', 'JAKIM', 'Other')) then
    perform _fail('Who issued the halal certificate?', 'certBody');
  end if;
  if length(v_note) > 200 then perform _fail('Keep the note under 200 characters.', 'note'); end if;
  if place -> 'dineIn' is distinct from 'true'::jsonb then perform _fail('Only places where anyone can buy food, to eat there or take away.', 'dineIn'); end if;
  if place -> 'confident' is distinct from 'true'::jsonb then
    perform _fail(case when v_friendly then 'Only pin it if you checked that the meat is halal.' else 'Only pin places a Muslim can eat at without doubt.' end, 'confident');
  end if;
  v_hours := _check_hours(place -> 'hours');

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

  insert into places (created_by, name, name_key, type, lat, lng, address, level, unit, note, certified, cert_body, muslim_owned, muslim_friendly, hours, hours_by, hours_at)
  values (me, v_name, v_key, v_type, v_lat, v_lng, v_address, v_level, v_unit, v_note, v_cert,
          case when v_cert then v_body else '' end, v_muslim, v_friendly,
          v_hours, case when v_hours is not null then me end, case when v_hours is not null then now() end)
  returning * into p;
  update places set slug = _slug(v_name) || '-' || p.id where id = p.id returning * into p;
  if place ? 'chain' and v_chain is distinct from p.chain_key then
    update places set chain_key = v_chain, chain_by = 'people' where id = p.id;
  end if;
  -- The pinner's word is the first of the confirmations each badge needs.
  insert into badge_votes (place_id, user_id, claim)
  select p.id, me, c from unnest(array[case when v_cert then 'certified' end, case when v_muslim then 'muslim_owned' end, case when v_friendly then 'muslim_friendly' end]) c
  where c is not null;
  perform _settle(p.id);
  select * into p from places where id = p.id;
  return _place_json(p, me);
end $$;

create or replace function public._place_json_base(p places, me uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', p.id, 'slug', p.slug, 'name', p.name, 'type', p.type, 'lat', p.lat, 'lng', p.lng,
    'address', p.address, 'level', p.level, 'unit', p.unit, 'note', p.note,
    'status', p.status, 'removedReason', p.removed_reason,
    'certified', p.certified, 'certifiedConfirmed', p.certified_confirmed, 'certBody', p.cert_body,
    'muslimOwned', p.muslim_owned, 'muslimConfirmed', p.muslim_confirmed,
    'muslimFriendly', p.muslim_friendly, 'friendlyConfirmed', p.friendly_confirmed,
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
    'flagged', exists (select 1 from flags f where f.place_id = p.id and f.kind not in ('branch', 'hours') and f.status in ('open', 'admin'))
      or exists (select 1 from badge_votes b where b.place_id = p.id and (b.claim in ('lost_certified', 'lost_muslim_owned', 'lost_muslim_friendly', 'not_halal')
        or (b.claim = 'muslim_friendly' and not p.muslim_friendly)))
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
        (select max(created_at) from badge_votes b where b.place_id = p.id and (case when p.muslim_friendly then b.claim = 'muslim_friendly' else b.claim in ('certified', 'muslim_owned') end)),
        (select max(created_at) from worth w where w.place_id = p.id),
        (select max(created_at) from place_kinds k where k.place_id = p.id),
        (select max(v.created_at) from photo_votes v join photos ph on ph.id = v.photo_id where ph.place_id = p.id)),
      'confirmers', (select count(distinct user_id) from badge_votes b where b.place_id = p.id and (case when p.muslim_friendly then b.claim = 'muslim_friendly' else b.claim in ('certified', 'muslim_owned') end)),
      'nopeHere', (select count(*) from worth w where w.place_id = p.id and w.level = -1),
      'nope', (select count(*) from worth w where w.place_id in (select _branches(p.id)) and w.level = -1)))
    from places p where p.id = any (v_ids) and p.status <> 'removed' and _visible(p, s)), '{}'::jsonb);
end $$;

create or replace function public._my_points(me uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_pins int; v_moments int; v_photos int; v_mosque int; v_confirms int; v_votes int; v_kinds int; v_helped int;
begin
  select count(*) into v_pins from places where created_by = me and status <> 'removed';
  select count(*) into v_moments from posts where blogger_id = me and kind = 'moment' and not hidden;
  select count(*), count(*) filter (where pray_key is not null) into v_photos, v_mosque from photos where user_id = me and status <> 'held';
  select count(*) into v_confirms from badge_votes where user_id = me and claim in ('certified', 'muslim_owned', 'muslim_friendly');
  select count(*) into v_votes from worth where user_id = me and level > 0;
  select count(*) into v_kinds from place_kinds where user_id = me;
  select count(*) into v_helped from (
    select w.user_id from worth w join places p on p.id = w.place_id where p.created_by = me and w.level > 0 and w.user_id <> me
    union
    select v.user_id from photo_votes v join photos ph on ph.id = v.photo_id where ph.user_id = me and v.up and v.user_id <> me) x;
  return jsonb_build_object('points', 5 * v_pins + 5 * v_moments + 3 * v_photos + 2 * v_confirms + v_votes + v_kinds,
    'pins', v_pins, 'moments', v_moments, 'photos', v_photos, 'mosquePhotos', v_mosque, 'confirms', v_confirms,
    'votes', v_votes, 'kinds', v_kinds, 'helped', v_helped);
end $$;

create or replace function public._dup_side(p places) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', p.id, 'slug', p.slug, 'name', p.name, 'address', p.address, 'level', p.level, 'unit', p.unit,
    'muis', p.muis_cert is not null, 'status', p.status, 'by', (select name from profiles where id = p.created_by),
    'certified', p.certified, 'muslimOwned', p.muslim_owned, 'muslimFriendly', p.muslim_friendly, 'createdAt', p.created_at,
    'loves', (select count(*) from worth w where w.place_id = p.id),
    'favourites', (select count(*) from favourites f where f.place_id = p.id),
    'posts', (select count(*) from posts po where po.place_id = p.id))
$$;

create or replace function public.admin_muis_import(items jsonb) returns jsonb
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
        certified = true, certified_confirmed = true, cert_body = 'MUIS', muslim_friendly = false, friendly_confirmed = false,
        status_at = case when status <> 'confirmed' then now() else status_at end, status = 'confirmed', active_at = now()
      where id = pid;
      delete from badge_votes where place_id = pid and claim in ('lost_certified', 'muslim_friendly', 'lost_muslim_friendly');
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

create or replace function public.admin_muis_finish(started timestamp with time zone) returns jsonb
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
    if p.muslim_owned or p.muslim_friendly then perform _settle(p.id);
    else
      perform _remove(p.id, 'lapsed', 'Its MUIS certificate is no longer on the MUIS list',
        jsonb_build_object('certified', p.certified, 'certifiedConfirmed', p.certified_confirmed, 'certBody', p.cert_body,
          'muslimOwned', p.muslim_owned, 'muslimConfirmed', p.muslim_confirmed));
    end if;
    dropped := dropped + 1;
  end loop;
  return jsonb_build_object('dropped', dropped, 'onMap', seen);
end $$;

create or replace function public.admin_flagged_out() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := _me();
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  return coalesce((select jsonb_agg(x.j order by x.at desc) from (
    select jsonb_build_object('id', p.id, 'slug', p.slug, 'name', p.name, 'address', p.address, 'level', p.level, 'unit', p.unit,
      'why', coalesce(nullif(p.removed_why, ''), case p.removed_reason when 'closed' then 'Reported closed' else 'No halal badge left' end),
      'removedAt', p.status_at,
      'canRestore', coalesce((p.removed_was ->> 'certified')::boolean, p.certified)
                    or coalesce((p.removed_was ->> 'muslimOwned')::boolean, p.muslim_owned)
                    or coalesce((p.removed_was ->> 'muslimFriendly')::boolean, p.muslim_friendly)) as j, p.status_at as at
    from places p where p.status = 'removed' and p.removed_reason in ('lapsed', 'closed')
    order by p.status_at desc limit 200) x), '[]'::jsonb);
end $$;

create or replace function public.admin_restore_place(place_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  me uuid := _me(); p places; w jsonb;
  c boolean; cc boolean; cb text; m boolean; mc boolean; f boolean; fc boolean;
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  select * into p from places where id = place_id for update;
  if not found then perform _fail('No such place.'); end if;
  if p.status <> 'removed' then perform _fail('That place is already on the map.'); end if;
  w := coalesce(p.removed_was, '{}'::jsonb);
  c := coalesce((w ->> 'certified')::boolean, p.certified);
  cc := c and coalesce((w ->> 'certifiedConfirmed')::boolean, p.certified_confirmed);
  cb := case when c then coalesce(w ->> 'certBody', p.cert_body) else '' end;
  m := coalesce((w ->> 'muslimOwned')::boolean, p.muslim_owned);
  mc := m and coalesce((w ->> 'muslimConfirmed')::boolean, p.muslim_confirmed);
  f := not c and not m and coalesce((w ->> 'muslimFriendly')::boolean, p.muslim_friendly);
  fc := f and coalesce((w ->> 'friendlyConfirmed')::boolean, p.friendly_confirmed);
  if not c and not m and not f then
    perform _fail('This place had no halal badge, so it cannot go back on the map. Pin it again instead.');
  end if;
  delete from closed_reports r where r.place_id = p.id;
  delete from badge_votes b where b.place_id = p.id and b.claim in ('lost_certified', 'lost_muslim_owned', 'lost_muslim_friendly', 'not_halal')
    or (b.place_id = p.id and b.claim = 'muslim_friendly' and not f);
  update places set certified = c, certified_confirmed = cc, cert_body = cb, muslim_owned = m, muslim_confirmed = mc, muslim_friendly = f, friendly_confirmed = fc,
    status = case when cc or mc or fc then 'confirmed' else 'unconfirmed' end, status_at = now(), active_at = now(),
    removed_reason = null, removed_why = '', removed_was = null
  where id = p.id;
end $$;

revoke execute on function public._check_hours(jsonb), public._hours_json(public.places, uuid), public._branches(bigint), public.set_hours(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.set_hours(bigint, jsonb) to authenticated;
