-- The List's 📸 Photos tab: Food Moment photos at the places in view, with the writer's own "How was it?" answer
-- as stars (👍 = 4, 👍👍 = 5). A writer who said 👎 (not worth it) is left out; one who did not answer gets null,
-- and the app then uses the place's rating (placeRating). Only moments that are up, with a photo that is not held.

create function public.moment_photos(ids jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s settings := _settings(); v_ids bigint[];
begin
  select array(select distinct x::bigint from _texts(ids) x where x ~ '^[0-9]{1,12}$') into v_ids;
  if cardinality(v_ids) > 150 then perform _fail('Ask for at most 150 places at a time.'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'placeId', po.place_id, 'postId', po.id, 'dish', po.title, 'w', i.width, 'h', i.height,
      'src', format('/img/post/%s.%s', po.id, case i.mime when 'image/png' then 'png' when 'image/webp' then 'webp' else 'jpg' end),
      'stars', case w.level when 2 then 5 when 1 then 4 end,
      -- The place's rating out of 5 (👎 2, 👍 4, 👍👍 5), once 3 people answered: used when the writer did not.
      'placeRating', (select case when count(*) >= 3 then round(avg(case x.level when 2 then 5 when 1 then 4 else 2 end), 1) end
                        from worth x where x.place_id = po.place_id))
      order by po.id desc)
    from posts po
    join post_images i on i.post_id = po.id and not i.held
    join places p on p.id = po.place_id and p.status <> 'removed' and _visible(p, s)
    left join worth w on w.place_id = po.place_id and w.user_id = po.blogger_id
    where po.place_id = any (v_ids) and po.kind = 'moment' and _post_visible(po)
      and (w.level is null or w.level > 0)), '[]'::jsonb);
end $$;

revoke execute on function public.moment_photos(jsonb) from public;
grant execute on function public.moment_photos(jsonb) to anon, authenticated;
