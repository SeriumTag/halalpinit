-- Flags: anyone signed in can say a place's details are wrong (location/address, name, or something else).
-- Others compare what the map shows now with what the flag suggests and say yes or no.
-- settings.confirm_at yes (the flagger counts as the first) applies the change; the same number of no drops it.
-- "Something else" cannot be applied by itself, so once confirmed it waits for an admin.
-- The place's confirmed owner and admins decide at once.

alter table public.settings add column flags_per_day int not null default 10;

create table public.flags (
  id bigint generated always as identity primary key,
  place_id bigint not null references public.places (id) on delete cascade,
  created_by uuid references public.profiles (id) on delete set null,
  kind text not null check (kind in ('location', 'name', 'other')),
  before jsonb not null,
  after jsonb not null,
  status text not null default 'open' check (status in ('open', 'applied', 'rejected', 'outdated', 'admin', 'done', 'withdrawn')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index flags_place on public.flags (place_id) where status = 'open';
create index flags_status on public.flags (status, created_at);
create index flags_created_by on public.flags (created_by, created_at);
alter table public.flags enable row level security;
revoke all on public.flags from anon, authenticated;

create table public.flag_votes (
  flag_id bigint not null references public.flags (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  agree boolean not null,
  created_at timestamptz not null default now(),
  primary key (flag_id, user_id)
);
create index flag_votes_user on public.flag_votes (user_id, created_at);
alter table public.flag_votes enable row level security;
revoke all on public.flag_votes from anon, authenticated;

/** What a flag compares against: the place's details as they are now. */
create function public._flag_before(p public.places) returns jsonb
language sql stable as $$
  select jsonb_build_object('name', p.name, 'address', p.address, 'level', p.level, 'unit', p.unit, 'lat', p.lat, 'lng', p.lng)
$$;

create function public._flag_json(f public.flags, me uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', f.id, 'placeId', f.place_id, 'kind', f.kind, 'before', f.before, 'after', f.after,
    'status', f.status, 'createdAt', f.created_at, 'decidedAt', f.decided_at,
    'by', (select name from profiles where id = f.created_by),
    'mine', me is not null and f.created_by = me,
    'yes', (select count(*) from flag_votes v where v.flag_id = f.id and v.agree),
    'no', (select count(*) from flag_votes v where v.flag_id = f.id and not v.agree),
    'myVote', (select case when v.agree then 1 else -1 end from flag_votes v where v.flag_id = f.id and v.user_id = me))
$$;

/** Carries out a confirmed flag (approve) or drops it. The place row must already be locked. */
create function public._flag_decide(fid bigint, approve boolean) returns void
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
  end if;
  update flags set status = case when f.kind = 'other' then 'admin' else 'applied' end, decided_at = now() where id = f.id;
  -- Other suggestions for the same thing were made against the old details.
  if f.kind <> 'other' then
    update flags set status = 'outdated', decided_at = now() where place_id = f.place_id and kind = f.kind and status = 'open';
  end if;
end $$;

/** Settles a flag by its vote counts. */
create function public._flag_settle(fid bigint) returns void
language plpgsql security definer set search_path = public as $$
declare s settings := _settings(); y int; n int;
begin
  select count(*) filter (where agree), count(*) filter (where not agree) into y, n from flag_votes where flag_id = fid;
  if y >= s.confirm_at then perform _flag_decide(fid, true);
  elsif n >= s.confirm_at then perform _flag_decide(fid, false);
  end if;
end $$;

/** Open flags on a place, newest first. Guests can read them too. */
create function public.place_flags(place_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  return coalesce((select jsonb_agg(_flag_json(f, me) order by f.created_at desc)
    from flags f where f.place_id = place_flags.place_id and f.status = 'open'), '[]'::jsonb);
end $$;

/**
 * Flags a place. kind 'location': after = { lat, lng, address, level, unit }. 'name': { name }. 'other': { note }.
 * One open flag per person, place and kind. Returns the place's open flags.
 */
create function public.create_flag(place_id bigint, kind text, after jsonb) returns jsonb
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
  if exists (select 1 from flags f where f.place_id = p.id and f.created_by = me and f.kind = create_flag.kind and f.status = 'open') then
    perform _fail('You already flagged this. Take that flag back first to change it.');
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

  insert into flags (place_id, created_by, kind, before, after) values (p.id, me, kind, _flag_before(p), v) returning id into fid;
  insert into flag_votes (flag_id, user_id, agree) values (fid, me, true);
  if p.owner_id = me or _is_admin(me) then perform _flag_decide(fid, true); else perform _flag_settle(fid); end if;
  return place_flags(p.id);
end $$;

/** "Yes, that's right" (true), "No, it's wrong" (false) or take my answer back (null). Returns the place's open flags. */
create function public.vote_flag(flag_id bigint, agree boolean) returns jsonb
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
    if p.owner_id = me or _is_admin(me) then perform _flag_decide(f.id, agree); else perform _flag_settle(f.id); end if;
  end if;
  return place_flags(p.id);
end $$;

/** The person who raised an open flag can take it back. */
create function public.withdraw_flag(flag_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); f flags;
begin
  select * into f from flags where id = flag_id and created_by = me for update;
  if not found or f.status <> 'open' then perform _fail('That flag was already decided.'); end if;
  update flags set status = 'withdrawn', decided_at = now() where id = f.id;
  return place_flags(f.place_id);
end $$;

/** Admin: confirmed "something else" flags to act on, and every open flag. */
create function public.admin_flags() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := _me();
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  return jsonb_build_object(
    'waiting', coalesce((select jsonb_agg(_flag_json(f, me) || jsonb_build_object('placeName', p.name, 'placeSlug', p.slug, 'placeStatus', p.status)
      order by f.decided_at) from flags f join places p on p.id = f.place_id where f.status = 'admin'), '[]'::jsonb),
    'open', coalesce((select jsonb_agg(x.j order by x.created_at) from (
      select _flag_json(f, me) || jsonb_build_object('placeName', p.name, 'placeSlug', p.slug, 'placeStatus', p.status) as j, f.created_at
      from flags f join places p on p.id = f.place_id where f.status = 'open' and p.status <> 'removed'
      order by f.created_at limit 200) x), '[]'::jsonb));
end $$;

/**
 * Admin: approve applies an open flag at once (or closes a "something else" one as done); otherwise it is dropped.
 */
create function public.admin_decide_flag(flag_id bigint, approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); f flags;
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  select * into f from flags where id = flag_id;
  if not found then perform _fail('No such flag.'); end if;
  perform 1 from places where id = f.place_id for update;
  select * into f from flags where id = flag_id for update;
  if f.status = 'admin' then
    update flags set status = case when approve then 'done' else 'rejected' end, decided_at = now() where id = f.id;
  elsif f.status = 'open' then
    if approve and exists (select 1 from places where id = f.place_id and status = 'removed') then
      perform _fail('That place is not on the map any more.');
    end if;
    perform _flag_decide(f.id, approve);
    if approve and f.kind = 'other' then update flags set status = 'done' where id = f.id; end if;
  else
    perform _fail('That flag was already decided.');
  end if;
end $$;

/** Admin: takes a place off the map (for a confirmed "not halal" report the votes cannot express). Its flags are closed. */
create function public.admin_remove_place(place_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places;
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  p := _live(place_id);
  perform _remove(p.id, 'lapsed');
  update flags set status = 'done', decided_at = now() where flags.place_id = p.id and status in ('open', 'admin');
end $$;

revoke execute on function public._flag_before(public.places), public._flag_json(public.flags, uuid),
  public._flag_decide(bigint, boolean), public._flag_settle(bigint),
  public.place_flags(bigint), public.create_flag(bigint, text, jsonb), public.vote_flag(bigint, boolean),
  public.withdraw_flag(bigint), public.admin_flags(), public.admin_decide_flag(bigint, boolean), public.admin_remove_place(bigint)
  from public, anon, authenticated;
grant execute on function public.place_flags(bigint) to anon, authenticated;
grant execute on function public.create_flag(bigint, text, jsonb), public.vote_flag(bigint, boolean),
  public.withdraw_flag(bigint), public.admin_flags(), public.admin_decide_flag(bigint, boolean), public.admin_remove_place(bigint)
  to authenticated;
