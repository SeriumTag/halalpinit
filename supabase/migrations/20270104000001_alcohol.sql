-- Muslim-friendly has two ticks: the food is Muslim-friendly (always), and the shop sells alcohol too (only when true).
-- Until now Muslim-friendly always meant alcohol is sold, so every place already pinned that way keeps its warning.

alter table public.places add column sells_alcohol boolean not null default false;
update public.places set sells_alcohol = true where muslim_friendly;
alter table public.places add constraint places_alcohol_friendly check (muslim_friendly or not sells_alcohol);

/** Alcohol is only said about Muslim-friendly places: when a place stops being one (a new MUIS certificate, ...), it goes too. */
create function public._alcohol_only_friendly() returns trigger
language plpgsql set search_path = public as $$ begin if not new.muslim_friendly then new.sells_alcohol := false; end if; return new; end $$;
create trigger places_alcohol before insert or update on public.places for each row execute function public._alcohol_only_friendly();

-- "It no longer sells alcohol" used to be 'lost_muslim_friendly', and took the place off the map. Now the place stays and only the alcohol part changes.
alter table public.badge_votes drop constraint badge_votes_claim_check;
update public.badge_votes set claim = 'no_alcohol' where claim = 'lost_muslim_friendly';
alter table public.badge_votes add constraint badge_votes_claim_check check (claim in ('certified', 'muslim_owned', 'muslim_friendly', 'lost_certified', 'lost_muslim_owned', 'alcohol', 'no_alcohol', 'not_halal'));

create or replace function public._remove(pid bigint, reason text, why text DEFAULT ''::text, was jsonb DEFAULT NULL::jsonb) returns void
language sql security definer set search_path = public as $$
  update places set status = 'removed', removed_reason = reason, removed_why = coalesce(why, ''), status_at = now(),
    removed_was = coalesce(was, jsonb_build_object('certified', certified, 'certifiedConfirmed', certified_confirmed,
      'certBody', cert_body, 'muslimOwned', muslim_owned, 'muslimConfirmed', muslim_confirmed,
      'muslimFriendly', muslim_friendly, 'friendlyConfirmed', friendly_confirmed, 'sellsAlcohol', sells_alcohol))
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
    'muslimFriendly', p.muslim_friendly, 'friendlyConfirmed', p.friendly_confirmed, 'sellsAlcohol', p.sells_alcohol);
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

  -- Whether a Muslim-friendly place sells alcohol: people can change that on its own, and it stays on the map.
  if p.muslim_friendly and p.sells_alcohol and coalesce((n ->> 'no_alcohol')::int, 0) >= s.confirm_at then
    p.sells_alcohol := false; p.owner_set_at := null;
    delete from badge_votes where place_id = pid and claim in ('alcohol', 'no_alcohol');
  elsif p.muslim_friendly and not p.sells_alcohol and coalesce((n ->> 'alcohol')::int, 0) >= s.confirm_at then
    p.sells_alcohol := true; p.owner_set_at := null;
    delete from badge_votes where place_id = pid and claim in ('alcohol', 'no_alcohol');
  end if;

  -- Muslim-friendly stands alone, so the newest reason people agree on wins.
  if p.muslim_friendly and (p.certified_confirmed or p.muslim_confirmed) then
    p.muslim_friendly := false; p.friendly_confirmed := false; p.sells_alcohol := false;
    delete from badge_votes where place_id = pid and claim in ('muslim_friendly', 'alcohol', 'no_alcohol');
  elsif not p.friendly_confirmed and coalesce((n ->> 'muslim_friendly')::int, 0) >= s.confirm_at then
    if not p.muslim_friendly then -- on a certified or Muslim-owned place this vote says "it sells alcohol"
      p.owner_set_at := null; p.sells_alcohol := true;
      delete from badge_votes where place_id = pid and claim in ('alcohol', 'no_alcohol');
    end if;
    p.muslim_friendly := true; p.friendly_confirmed := true;
    p.certified := false; p.certified_confirmed := false; p.cert_body := '';
    p.muslim_owned := false; p.muslim_confirmed := false;
    delete from badge_votes where place_id = pid and claim not in ('muslim_friendly', 'not_halal', 'alcohol', 'no_alcohol');
  end if;

  update places set
    muslim_friendly = p.muslim_friendly, friendly_confirmed = p.friendly_confirmed, sells_alcohol = p.sells_alcohol,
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
  -- The older app's name for "it no longer sells alcohol".
  if cast_vote.claim = 'lost_muslim_friendly' then claim := 'no_alcohol'; end if;
  if cast_vote.claim is null or cast_vote.claim not in ('certified', 'muslim_owned', 'muslim_friendly', 'lost_certified', 'lost_muslim_owned', 'alcohol', 'no_alcohol', 'not_halal') then
    perform _fail('Choose what you are confirming.');
  end if;
  if active then
    perform _rate(me, 'vote');
    if cast_vote.claim = 'lost_certified' and not p.certified then perform _fail('This place is not shown as halal certified.'); end if;
    if cast_vote.claim = 'lost_muslim_owned' and not p.muslim_owned then perform _fail('This place is not shown as Muslim-owned.'); end if;
    if cast_vote.claim in ('alcohol', 'no_alcohol') and not p.muslim_friendly then perform _fail('This place is not shown as Muslim-friendly.'); end if;
    if cast_vote.claim = 'no_alcohol' and not p.sells_alcohol then perform _fail('This place is not shown as selling alcohol.'); end if;
    if cast_vote.claim = 'alcohol' and p.sells_alcohol then perform _fail('This place already shows that it sells alcohol.'); end if;
    -- A person cannot back both sides at once.
    delete from badge_votes v where v.place_id = p.id and v.user_id = me and v.claim = any (case cast_vote.claim
      when 'certified' then array['lost_certified', 'not_halal', 'muslim_friendly']
      when 'lost_certified' then array['certified']
      when 'muslim_owned' then array['lost_muslim_owned', 'not_halal', 'muslim_friendly']
      when 'lost_muslim_owned' then array['muslim_owned']
      when 'muslim_friendly' then array['certified', 'muslim_owned', 'not_halal']
      when 'alcohol' then array['no_alcohol']
      when 'no_alcohol' then array['alcohol']
      else array['certified', 'muslim_owned', 'muslim_friendly'] end);
    insert into badge_votes (place_id, user_id, claim) values (p.id, me, cast_vote.claim) on conflict do nothing;
  else
    delete from badge_votes v where v.place_id = p.id and v.user_id = me and v.claim = cast_vote.claim;
  end if;
  perform _settle(p.id);
  select * into p from places where id = p.id;
  return _place_json(p, me);
end $$;

drop function public.owner_set_status(bigint, boolean, text, boolean, boolean);
create function public.owner_set_status(place_id bigint, certified boolean, cert_body text, muslim_owned boolean, muslim_friendly boolean default false, sells_alcohol boolean default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places := _live(place_id);
begin
  if p.owner_id is distinct from me then perform _fail('Only the confirmed owner can do that.'); end if;
  if certified and (cert_body is null or cert_body not in ('MUIS', 'JAKIM', 'Other')) then
    perform _fail('Who issued the halal certificate?', 'certBody');
  end if;
  if coalesce(muslim_friendly, false) and (coalesce(certified, false) or coalesce(muslim_owned, false)) then
    perform _fail('Muslim-friendly is for places that are not certified or Muslim-owned, so it cannot go with the other two.', 'halal');
  end if;
  delete from badge_votes v where v.place_id = p.id;
  if not coalesce(certified, false) and not coalesce(muslim_owned, false) and not coalesce(muslim_friendly, false) then
    perform _remove(p.id, 'lapsed');
  else
    update places set certified = coalesce(owner_set_status.certified, false), certified_confirmed = coalesce(owner_set_status.certified, false),
      cert_body = case when owner_set_status.certified then owner_set_status.cert_body else '' end,
      muslim_owned = coalesce(owner_set_status.muslim_owned, false), muslim_confirmed = coalesce(owner_set_status.muslim_owned, false),
      muslim_friendly = coalesce(owner_set_status.muslim_friendly, false), friendly_confirmed = coalesce(owner_set_status.muslim_friendly, false),
      sells_alcohol = coalesce(owner_set_status.muslim_friendly, false) and coalesce(owner_set_status.sells_alcohol, true),
      owner_set_at = now(), status = 'confirmed', status_at = now(), active_at = now()
    where id = p.id;
  end if;
  select * into p from places where id = p.id;
  return _place_json(p, me);
end $$;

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
  v_alcohol boolean := v_friendly and place -> 'sellsAlcohol' is distinct from 'false'::jsonb; -- not said (an older app): it is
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
  if v_friendly and (v_cert or v_muslim) then perform _fail('Muslim-friendly is for places that are not certified or Muslim-owned, so it cannot go with the other two.', 'halal'); end if;
  if v_friendly and place ? 'friendlyFood' and place -> 'friendlyFood' <> 'true'::jsonb then
    perform _fail('Tick that the food is Muslim-friendly. If it is not, please do not pin this place.', 'friendlyFood');
  end if;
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

  insert into places (created_by, name, name_key, type, lat, lng, address, level, unit, note, certified, cert_body, muslim_owned, muslim_friendly, sells_alcohol, hours, hours_by, hours_at)
  values (me, v_name, v_key, v_type, v_lat, v_lng, v_address, v_level, v_unit, v_note, v_cert,
          case when v_cert then v_body else '' end, v_muslim, v_friendly, v_alcohol,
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
    'muslimFriendly', p.muslim_friendly, 'friendlyConfirmed', p.friendly_confirmed, 'sellsAlcohol', p.sells_alcohol,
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
      or exists (select 1 from badge_votes b where b.place_id = p.id and (b.claim in ('lost_certified', 'lost_muslim_owned', 'not_halal')
        or (b.claim = 'muslim_friendly' and not p.muslim_friendly) or (b.claim in ('alcohol', 'no_alcohol') and p.muslim_friendly)))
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

create or replace function public.admin_restore_place(place_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  me uuid := _me(); p places; w jsonb;
  c boolean; cc boolean; cb text; m boolean; mc boolean; f boolean; fc boolean; a boolean;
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
  a := f and coalesce((w ->> 'sellsAlcohol')::boolean, w ? 'muslimFriendly' or p.sells_alcohol); -- removed before this was asked: it was sold there
  if not c and not m and not f then
    perform _fail('This place had no halal badge, so it cannot go back on the map. Pin it again instead.');
  end if;
  delete from closed_reports r where r.place_id = p.id;
  delete from badge_votes b where b.place_id = p.id and b.claim in ('lost_certified', 'lost_muslim_owned', 'alcohol', 'no_alcohol', 'not_halal')
    or (b.place_id = p.id and b.claim = 'muslim_friendly' and not f);
  update places set certified = c, certified_confirmed = cc, cert_body = cb, muslim_owned = m, muslim_confirmed = mc, muslim_friendly = f, friendly_confirmed = fc, sells_alcohol = a,
    status = case when cc or mc or fc then 'confirmed' else 'unconfirmed' end, status_at = now(), active_at = now(),
    removed_reason = null, removed_why = '', removed_was = null
  where id = p.id;
end $$;

revoke execute on function public._alcohol_only_friendly() from public, anon, authenticated;
revoke execute on function public.owner_set_status(bigint, boolean, text, boolean, boolean, boolean) from public, anon;
grant execute on function public.owner_set_status(bigint, boolean, text, boolean, boolean, boolean) to authenticated;
