-- Flagged out: every place the community (or the MUIS sync, or an admin) takes off the map keeps the reason and the
-- badges it had, so the admin page can list "Flagged out due to …" and put a place back if it was a mistake.
-- "Something else" flags now go straight to the admin, with no community vote.

alter table public.places add column removed_why text not null default '', add column removed_was jsonb;

-- why: the reason people read. was: the badges before removal (default: as the row is now).
drop function public._remove(bigint, text);
create function public._remove(pid bigint, reason text, why text default '', was jsonb default null) returns void
language sql security definer set search_path = public as $$
  update places set status = 'removed', removed_reason = reason, removed_why = coalesce(why, ''), status_at = now(),
    removed_was = coalesce(was, jsonb_build_object('certified', certified, 'certifiedConfirmed', certified_confirmed,
      'certBody', cert_body, 'muslimOwned', muslim_owned, 'muslimConfirmed', muslim_confirmed))
  where id = pid
$$;

/** Applies the vote counts to a place's badges and status. Same as before, plus the reason when it leaves the map. */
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
    'muslimOwned', p.muslim_owned, 'muslimConfirmed', p.muslim_confirmed);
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

  update places set
    certified = p.certified, certified_confirmed = p.certified_confirmed, cert_body = p.cert_body,
    muslim_owned = p.muslim_owned, muslim_confirmed = p.muslim_confirmed, owner_set_at = p.owner_set_at,
    status = case when p.certified_confirmed or p.muslim_confirmed then 'confirmed' else 'unconfirmed' end,
    status_at = case when status <> (case when p.certified_confirmed or p.muslim_confirmed then 'confirmed' else 'unconfirmed' end)
                     then now() else status_at end,
    active_at = now()
  where id = pid;

  if not p.certified and not p.muslim_owned then
    perform _remove(pid, 'lapsed', case when cardinality(why) > 0
      then format('%s people said ', s.confirm_at) || array_to_string(why, ' and ') else 'No halal badge left' end, snap);
  end if;
end $$;

/** Same as before, plus the reason when a place leaves the map. */
create or replace function public.admin_muis_finish(started timestamptz) returns jsonb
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
    if p.muslim_owned then perform _settle(p.id);
    else
      perform _remove(p.id, 'lapsed', 'Its MUIS certificate is no longer on the MUIS list',
        jsonb_build_object('certified', p.certified, 'certifiedConfirmed', p.certified_confirmed, 'certBody', p.cert_body,
          'muslimOwned', p.muslim_owned, 'muslimConfirmed', p.muslim_confirmed));
    end if;
    dropped := dropped + 1;
  end loop;
  return jsonb_build_object('dropped', dropped, 'onMap', seen);
end $$;

create or replace function public.admin_remove_place(place_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places;
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  p := _live(place_id);
  perform _remove(p.id, 'lapsed', 'Taken off by an admin');
  update flags set status = 'done', decided_at = now() where flags.place_id = p.id and status in ('open', 'admin');
end $$;

/**
 * Flags a place. kind 'location': after = { lat, lng, address, level, unit }. 'name': { name }. 'other': { note }.
 * Location and name flags wait for the community's votes; "something else" goes straight to the admin.
 * One open flag per person, place and kind. Returns the place's open flags.
 */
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
begin
  if kind is null or kind not in ('location', 'name', 'other') then perform _fail('Choose what is wrong.'); end if;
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
    if p.owner_id = me or _is_admin(me) then perform _flag_decide(fid, true); else perform _flag_settle(fid); end if;
  end if;
  return place_flags(p.id);
end $$;

/** Admin: places taken off the map (not deleted by their pinner), newest first, with the reason. */
create function public.admin_flagged_out() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := _me();
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  return coalesce((select jsonb_agg(x.j order by x.at desc) from (
    select jsonb_build_object('id', p.id, 'slug', p.slug, 'name', p.name, 'address', p.address, 'level', p.level, 'unit', p.unit,
      'why', coalesce(nullif(p.removed_why, ''), case p.removed_reason when 'closed' then 'Reported closed' else 'No halal badge left' end),
      'removedAt', p.status_at,
      'canRestore', coalesce((p.removed_was ->> 'certified')::boolean, p.certified)
                    or coalesce((p.removed_was ->> 'muslimOwned')::boolean, p.muslim_owned)) as j, p.status_at as at
    from places p where p.status = 'removed' and p.removed_reason in ('lapsed', 'closed')
    order by p.status_at desc limit 200) x), '[]'::jsonb);
end $$;

/** Admin: puts a place back with the badges it had, and clears the votes that took it off. */
create function public.admin_restore_place(place_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  me uuid := _me(); p places; w jsonb;
  c boolean; cc boolean; cb text; m boolean; mc boolean;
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
  if not c and not m then
    perform _fail('This place had no halal badge, so it cannot go back on the map. Pin it again instead.');
  end if;
  delete from closed_reports r where r.place_id = p.id;
  delete from badge_votes b where b.place_id = p.id and b.claim in ('lost_certified', 'lost_muslim_owned', 'not_halal');
  update places set certified = c, certified_confirmed = cc, cert_body = cb, muslim_owned = m, muslim_confirmed = mc,
    status = case when cc or mc then 'confirmed' else 'unconfirmed' end, status_at = now(), active_at = now(),
    removed_reason = null, removed_why = '', removed_was = null
  where id = p.id;
end $$;

revoke execute on function public._remove(bigint, text, text, jsonb), public.admin_flagged_out(), public.admin_restore_place(bigint)
  from public, anon, authenticated;
grant execute on function public.admin_flagged_out(), public.admin_restore_place(bigint) to authenticated;
