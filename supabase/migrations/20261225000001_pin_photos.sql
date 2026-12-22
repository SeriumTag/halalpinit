-- The photo on a map pin, chosen by the community: of a place's shown outside photos (never held ones),
-- the one with the most up-votes minus down-votes; on a tie a confirmed one, then the oldest.
-- Food places get it as "cover" in _place_json; mosques and musollahs (by pray_key) from pray_covers().

create function public._cover_src(p_place bigint, p_key text) returns text
language sql stable security definer set search_path = public as $$
  select format('/img/photo/%s.%s', ph.id, case ph.mime when 'image/png' then 'png' when 'image/webp' then 'webp' else 'jpg' end)
  from photos ph
  left join lateral (
    select count(*) filter (where v.up) - count(*) filter (where not v.up) as score from photo_votes v where v.photo_id = ph.id
  ) s on true
  where ph.status <> 'held' and (ph.place_id = p_place or ph.pray_key = p_key)
  order by s.score desc, (ph.status = 'confirmed') desc, ph.id
  limit 1
$$;

-- The wrapper from 20261224000001_profile.sql, now with the cover too.
create or replace function public._place_json(p public.places, me uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select _place_json_base(p, me) || jsonb_build_object(
    'byAvatar', (select jsonb_build_object('avatar', pr.avatar, 'colour', pr.colour) from profiles pr where pr.id = p.created_by and pr.avatar is not null),
    'cover', _cover_src(p.id, null))
$$;

/** { pray_key: photo path } for every mosque and musollah that has a shown photo. */
create function public.pray_covers() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(k.pray_key, _cover_src(null, k.pray_key)), '{}'::jsonb)
  from (select distinct pray_key from photos where pray_key is not null and status <> 'held') k
$$;

create index if not exists photos_place on public.photos (place_id) where place_id is not null;

revoke execute on function public._cover_src(bigint, text), public._place_json(public.places, uuid) from public, anon, authenticated;
revoke execute on function public.pray_covers() from public;
grant execute on function public.pray_covers() to anon, authenticated;
