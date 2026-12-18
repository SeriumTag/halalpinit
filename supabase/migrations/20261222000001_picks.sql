-- Deciding where to eat: what the "Top picks" cards need for a handful of places at once, and "Not for me".
--   pick_info(ids): per place its photo, the dish people order most (from live Food Moments), when the
--   community last checked it, how many confirmed its halal badge, and how many said "Not for me".
--   worth.level -1 is "Not for me" (asked after Go there). It is never shown as a public count; it only
--   lowers a place in the picks. The public counts stay level 1 ("I'd come back") and 2 ("Must try").

alter table public.worth drop constraint if exists worth_level_check;
alter table public.worth add constraint worth_level_check check (level in (-1, 1, 2));

create or replace function public.set_worth(place_id bigint, level int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places := _live(place_id);
begin
  if level is null or level not in (-1, 0, 1, 2) then perform _fail('Invalid choice.'); end if;
  if level = 0 then
    delete from worth w where w.place_id = p.id and w.user_id = me;
  else
    perform _rate(me, 'vote');
    insert into worth (place_id, user_id, level) values (p.id, me, level)
    on conflict on constraint worth_pkey do update set level = excluded.level, created_at = now();
  end if;
  return _place_json(p, me);
end $$;

/** For up to 30 places (ids as a JSON array): what a pick card shows. Hidden places are left out. */
create function public.pick_info(ids jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s settings := _settings(); v_ids bigint[];
begin
  select array(select distinct x::bigint from _texts(ids) x where x ~ '^[0-9]{1,12}$') into v_ids;
  if cardinality(v_ids) > 30 then perform _fail('Ask for at most 30 places at a time.'); end if;
  return coalesce((select jsonb_object_agg(p.id::text, jsonb_build_object(
      'photo', coalesce(
        (select format('/img/photo/%s.%s', ph.id, case ph.mime when 'image/png' then 'png' when 'image/webp' then 'webp' else 'jpg' end)
           from photos ph where ph.place_id = p.id and ph.status <> 'held' order by (ph.status = 'confirmed') desc, ph.id limit 1),
        (select format('/img/post/%s.%s', po.id, case i.mime when 'image/png' then 'png' when 'image/webp' then 'webp' else 'jpg' end)
           from posts po join post_images i on i.post_id = po.id
           where po.place_id = p.id and po.kind = 'moment' and _post_visible(po) and not i.held order by po.id desc limit 1)),
      'topDish', (select jsonb_build_object('name', d.name, 'n', d.n) from (
          select min(btrim(po.title)) as name, count(*) as n from posts po
          where po.place_id = p.id and po.kind = 'moment' and _post_visible(po)
          group by lower(btrim(po.title)) order by count(*) desc, max(po.id) desc limit 1) d),
      'checkedAt', greatest(
        (select max(created_at) from badge_votes b where b.place_id = p.id and b.claim in ('certified', 'muslim_owned')),
        (select max(created_at) from worth w where w.place_id = p.id),
        (select max(created_at) from place_kinds k where k.place_id = p.id),
        (select max(v.created_at) from photo_votes v join photos ph on ph.id = v.photo_id where ph.place_id = p.id)),
      'confirmers', (select count(distinct user_id) from badge_votes b where b.place_id = p.id and b.claim in ('certified', 'muslim_owned')),
      'nope', (select count(*) from worth w where w.place_id = p.id and w.level = -1)))
    from places p where p.id = any (v_ids) and p.status <> 'removed' and _visible(p, s)), '{}'::jsonb);
end $$;

revoke execute on function public.pick_info(jsonb) from public;
grant execute on function public.pick_info(jsonb) to anon, authenticated;
