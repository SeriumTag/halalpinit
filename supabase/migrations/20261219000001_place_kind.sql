-- "What kind of place is this?" (shopping mall, hawker centre, MRT station...), answered by the community.
-- Each person picks 1 to 3 kinds for a place, once: the answer is final. The place shows the kind picked
-- most (no minimum; a tie goes to the kind earlier in the list), worked out when read. public/shared.js PLACE_KINDS keeps the same
-- keys in the same order, with the words and icons.

create function public._kind_list() returns text[]
language sql immutable as $$ select array['mall', 'shopping_centre', 'hawker', 'food_court', 'restaurant', 'cafe', 'kopitiam', 'kiosk', 'market', 'mrt', 'airport', 'hotel', 'petrol', 'hospital', 'school', 'office', 'neighbourhood', 'street']::text[] $$;

create table public.place_kinds (
  place_id bigint not null references public.places (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  kinds text[] not null check (cardinality(kinds) between 1 and 3 and kinds <@ array['mall', 'shopping_centre', 'hawker', 'food_court', 'restaurant', 'cafe', 'kopitiam', 'kiosk', 'market', 'mrt', 'airport', 'hotel', 'petrol', 'hospital', 'school', 'office', 'neighbourhood', 'street']::text[]),
  created_at timestamptz not null default now(),
  primary key (place_id, user_id)
);
create index place_kinds_user on public.place_kinds (user_id, created_at);
alter table public.place_kinds enable row level security;
revoke all on public.place_kinds from anon, authenticated;

/** The kind picked most for one place, or null when nobody has answered. Worked out when read, so it is
    always right, including after an account (and its answers) is deleted. */
create function public._kind_top(pid bigint) returns text
language sql stable security definer set search_path = public as $$
  select k from place_kinds pk, unnest(pk.kinds) k where pk.place_id = pid
  group by k order by count(*) desc, array_position(_kind_list(), k) limit 1
$$;

create function public.submit_place_kind(place_id bigint, kinds jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places := _live(place_id); picked text[];
begin
  if jsonb_typeof(submit_place_kind.kinds) is distinct from 'array' then perform _fail('Pick at least one.'); end if;
  if exists (select 1 from jsonb_array_elements(submit_place_kind.kinds) x where jsonb_typeof(x) <> 'string') then perform _fail('Pick from the list.'); end if;
  picked := array(select jsonb_array_elements_text(submit_place_kind.kinds));
  if cardinality(picked) < 1 then perform _fail('Pick at least one.'); end if;
  if cardinality(picked) > 3 then perform _fail('Pick up to 3.'); end if;
  if not picked <@ _kind_list() then perform _fail('Pick from the list.'); end if;
  if (select count(distinct x) from unnest(picked) x) <> cardinality(picked) then perform _fail('Pick each one once.'); end if;
  if exists (select 1 from place_kinds pk where pk.place_id = p.id and pk.user_id = me) then
    perform _fail('You already told us about this place.', 'answered');
  end if;
  perform _rate(me, 'vote');
  insert into place_kinds (place_id, user_id, kinds) values (p.id, me, picked);
  update places set active_at = now() where id = p.id;
  select * into p from places where id = p.id;
  return _place_json(p, me);
end $$;

-- Answers count toward the daily limit on votes.
create or replace function public._rate(me uuid, what text) returns void
language plpgsql security definer set search_path = public as $$
declare s settings := _settings(); n int;
begin
  if what = 'pin' then
    if not _is_admin(me) then -- admins can pin without a limit
      select count(*) into n from places where created_by = me and created_at > now() - interval '1 day';
      if n >= s.pins_per_day then perform _fail(format('You can pin up to %s places a day. Come back tomorrow!', s.pins_per_day)); end if;
    end if;
  elsif what = 'vote' then
    select (select count(*) from badge_votes where user_id = me and created_at > now() - interval '1 day')
         + (select count(*) from worth where user_id = me and created_at > now() - interval '1 day')
         + (select count(*) from closed_reports where user_id = me and created_at > now() - interval '1 day')
         + (select count(*) from place_kinds where user_id = me and created_at > now() - interval '1 day') into n;
    if n >= s.votes_per_day then perform _fail('That is a lot of votes for one day. Come back tomorrow!'); end if;
  elsif what = 'post' then
    select count(*) into n from posts where blogger_id = me and created_at > now() - interval '1 day';
    if n >= s.posts_per_day then perform _fail('That is enough posts for today. Come back tomorrow!'); end if;
  end if;
end $$;

-- The place as the app sees it, now with the kind: the top one, how many picked each, and this person's own answer.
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
    'myFavourite', me is not null and exists (select 1 from favourites f where f.place_id = p.id and f.user_id = me),
    'flagged', exists (select 1 from flags f where f.place_id = p.id and f.status in ('open', 'admin'))
      or exists (select 1 from badge_votes b where b.place_id = p.id and b.claim in ('lost_certified', 'lost_muslim_owned', 'not_halal'))
      or coalesce((select sum(value) from closed_reports where place_id = p.id), 0) > 0,
    'posts', (select count(*) from posts po join bloggers b on b.user_id = po.blogger_id
              where po.place_id = p.id and not po.hidden and b.status = 'approved'),
    'kindTop', _kind_top(p.id),
    'kinds', coalesce((select jsonb_object_agg(k, n) from
      (select k, count(*) as n from place_kinds pk, unnest(pk.kinds) k where pk.place_id = p.id group by k) z), '{}'::jsonb),
    'myKinds', (select to_jsonb(pk.kinds) from place_kinds pk where pk.place_id = p.id and pk.user_id = me),
    'createdAt', p.created_at)
$$;

-- Merging two listings of one place carries the answers over.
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
  -- One Food Moment per person per place: someone with one at both keeps the one at the kept place.
  delete from posts o where o.place_id = d.id and o.kind = 'moment'
    and exists (select 1 from posts x where x.place_id = k.id and x.kind = 'moment' and x.blogger_id = o.blogger_id);
  update posts set place_id = k.id where place_id = d.id;
  update flags set status = 'done', decided_at = now() where place_id = d.id and status in ('open', 'admin');
  update places set merged_into = k.id, active_at = now() where id = d.id;
  update places set active_at = now() where id = k.id;
  perform _remove(d.id, 'duplicate', format('Listed twice: same as %s', k.name));
end $$;

revoke execute on function public._kind_list(), public._kind_top(bigint) from public, anon, authenticated;
revoke execute on function public.submit_place_kind(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.submit_place_kind(bigint, jsonb) to authenticated;
