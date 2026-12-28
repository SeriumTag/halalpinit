-- Favourites: up to 8 places each (was 5), and one named group per person, such as "Malaysia Trip", holding any of them.
-- Private like the favourites themselves: only the person sees their own.

alter table public.settings alter column favourites_max set default 8;
update public.settings set favourites_max = 8;

create table public.favourite_groups (
  user_id uuid primary key references public.profiles (id) on delete cascade, -- the key is the person, so one group each
  name text not null check (length(name) between 1 and 30),
  created_at timestamptz not null default now()
);
alter table public.favourite_groups enable row level security;
revoke all on public.favourite_groups from anon, authenticated;
alter table public.favourites add column in_group boolean not null default false;

-- Same as before, plus 'group': null, or its name and the ids of the places in it that are still on the map.
create or replace function public.my_favourites() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := _me();
begin
  return jsonb_build_object('max', (_settings()).favourites_max,
    'group', (select jsonb_build_object('name', g.name, 'ids', coalesce((select jsonb_agg(p.id order by f.created_at)
        from favourites f join places p on p.id = f.place_id where f.user_id = me and f.in_group and p.status <> 'removed'), '[]'::jsonb))
      from favourite_groups g where g.user_id = me),
    'places', coalesce((select jsonb_agg(_place_json(p, me) order by p.status = 'removed', f.created_at)
      from favourites f join places p on p.id = f.place_id where f.user_id = me), '[]'::jsonb));
end $$;

/** Makes the person's one group, or changes it: its name and which of their favourites (a JSON list of place ids) are in it. */
create function public.save_favourite_group(name text, places jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); v_name text := left(btrim(coalesce(_clean(save_favourite_group.name), '')), 30); v_ids bigint[];
begin
  if v_name = '' then perform _fail('Give your group a name.', 'name'); end if;
  v_ids := array(select distinct x::bigint from _texts(save_favourite_group.places) x where x ~ '^[0-9]{1,12}$');
  if exists (select 1 from unnest(v_ids) i where not exists (select 1 from favourites f where f.user_id = me and f.place_id = i)) then
    perform _fail('Only places in your favourites can go in the group.', 'places');
  end if;
  insert into favourite_groups (user_id, name) values (me, v_name)
    on conflict (user_id) do update set name = excluded.name;
  update favourites f set in_group = f.place_id = any (v_ids) where f.user_id = me;
  return my_favourites();
end $$;

/** Removes the group. The places in it stay in the person's favourites. */
create function public.delete_favourite_group() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me();
begin
  delete from favourite_groups where user_id = me;
  update favourites set in_group = false where user_id = me and in_group;
  return my_favourites();
end $$;

-- Same as before, but a favourite moved to the kept place stays in the person's group.
create or replace function public.admin_merge_place(keep_id bigint, drop_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); k places; d places;
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  if keep_id = drop_id then perform _fail('Choose two different places.'); end if;
  k := _live(keep_id);
  d := _live(drop_id);
  insert into favourites (user_id, place_id, created_at, in_group) select f.user_id, k.id, f.created_at, f.in_group from favourites f where f.place_id = d.id
    on conflict on constraint favourites_pkey do update set in_group = favourites.in_group or excluded.in_group;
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

revoke execute on function public.save_favourite_group(text, jsonb), public.delete_favourite_group() from public, anon, authenticated;
grant execute on function public.save_favourite_group(text, jsonb), public.delete_favourite_group() to authenticated;
