-- Favourites: each person keeps up to 5 places (settings.favourites_max). Private: only the person sees their own.

alter table public.settings add column favourites_max int not null default 5;

create table public.favourites (
  user_id uuid not null references public.profiles (id) on delete cascade,
  place_id bigint not null references public.places (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, place_id)
);
create index favourites_place on public.favourites (place_id);
alter table public.favourites enable row level security;
revoke all on public.favourites from anon, authenticated;

-- Same as before, plus 'myFavourite'.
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
    'posts', (select count(*) from posts po join bloggers b on b.user_id = po.blogger_id
              where po.place_id = p.id and not po.hidden and b.status = 'approved'),
    'createdAt', p.created_at)
$$;

/** Adds or removes a favourite. Only places still on the map count towards the limit. */
create function public.set_favourite(place_id bigint, favourite boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); s settings := _settings(); p places; n int;
begin
  if favourite then
    p := _live(place_id);
    perform 1 from profiles where id = me for update; -- one change at a time, so the limit holds
    if not exists (select 1 from favourites f where f.user_id = me and f.place_id = p.id) then
      select count(*) into n from favourites f join places x on x.id = f.place_id where f.user_id = me and x.status <> 'removed';
      if n >= s.favourites_max then
        perform _fail(format('You can keep %s favourites. Remove one first (Me, then My favourites).', s.favourites_max), 'full');
      end if;
      insert into favourites (user_id, place_id) values (me, p.id);
    end if;
  else
    delete from favourites f where f.user_id = me and f.place_id = set_favourite.place_id;
    select * into p from places where id = set_favourite.place_id;
  end if;
  return _place_json(p, me);
end $$;

create function public.my_favourites() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := _me();
begin
  return jsonb_build_object('max', (_settings()).favourites_max,
    'places', coalesce((select jsonb_agg(_place_json(p, me) order by p.status = 'removed', f.created_at)
      from favourites f join places p on p.id = f.place_id where f.user_id = me), '[]'::jsonb));
end $$;

revoke execute on function public.set_favourite(bigint, boolean), public.my_favourites() from public, anon, authenticated;
grant execute on function public.set_favourite(bigint, boolean), public.my_favourites() to authenticated;
