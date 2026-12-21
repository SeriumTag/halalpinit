-- A more personal Me page: people choose their display name, an emoji avatar and a colour, a home area,
-- up to 5 favourite foods and how strict they are about halal. The Me page also shows points, a level and
-- badges, counted here from what they did (so nobody can fake them).
--   Points: pin 5, Food Moment 5, outside photo 3, halal confirmation 2, "worth it" vote or kind answer 1.
--   Only what is still on the map counts. "Helped" is how many other people voted for their pins or photos.
-- _place_json gains byAvatar and _post_json gains avatar: the old versions are renamed to *_base and
-- wrapped, so every function that already calls them gets the new field. A later change to either one
-- should change the *_base function.

alter table public.profiles
  add column avatar text check (avatar is null or avatar = any (array['🍜', '🍛', '🍔', '🍕', '🌮', '🥙', '🍣', '🍱', '🥟', '🍤', '🍗', '🥘', '🍰', '🍩', '🍦', '☕', '🥤', '🍉', '🐱', '🐼', '🦊', '🌙', '⭐', '🌴'])),
  add column colour text check (colour is null or colour in ('leaf', 'mango', 'melon', 'sky', 'grape', 'rose', 'sand', 'ink')),
  add column home jsonb check (home is null or jsonb_typeof(home) = 'object'),
  add column foods text[] not null default '{}' check (cardinality(foods) <= 5 and foods <@ array['nasi_lemak', 'nasi_padang', 'biryani', 'satay', 'mee', 'ramen', 'korean', 'japanese', 'chinese', 'western', 'burgers', 'pizza', 'seafood', 'middle_eastern', 'indian', 'thai', 'dessert', 'coffee', 'bubble_tea', 'bakery']::text[]),
  add column strict text not null default 'either' check (strict in ('certified', 'either'));

/** What a person did, and the points it is worth. */
create function public._my_points(me uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_pins int; v_moments int; v_photos int; v_mosque int; v_confirms int; v_votes int; v_kinds int; v_helped int;
begin
  select count(*) into v_pins from places where created_by = me and status <> 'removed';
  select count(*) into v_moments from posts where blogger_id = me and kind = 'moment' and not hidden;
  select count(*), count(*) filter (where pray_key is not null) into v_photos, v_mosque from photos where user_id = me and status <> 'held';
  select count(*) into v_confirms from badge_votes where user_id = me and claim in ('certified', 'muslim_owned');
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

create or replace function public.my_profile() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := _me();
begin
  return (select jsonb_build_object(
    'name', pr.name, 'role', pr.role,
    'avatar', pr.avatar, 'colour', pr.colour, 'home', pr.home, 'foods', to_jsonb(pr.foods), 'strict', pr.strict,
    'memberSince', pr.created_at, 'stats', _my_points(me),
    'blogger', (select jsonb_build_object('penName', b.pen_name, 'bio', b.bio, 'site', b.site_url, 'status', b.status,
                  'trusted', b.trusted, 'trustAfter', (_settings()).trust_after)
                from bloggers b where b.user_id = me),
    'claims', coalesce((select jsonb_agg(jsonb_build_object('placeId', c.place_id, 'status', c.status)) from owner_claims c
                        where c.user_id = me), '[]'::jsonb),
    'posts', coalesce((select jsonb_agg(_post_json(po) || jsonb_build_object('hidden', po.hidden, 'review', po.review) order by po.id desc)
                       from posts po where po.blogger_id = me), '[]'::jsonb))
    from profiles pr where pr.id = me);
end $$;

/**
 * Saves the Me page profile. home: { label, lat, lng } in Singapore or Malaysia, or null. foods: a JSON list of
 * up to 5 food keys. A new name also becomes the name on their Food Moments.
 */
create function public.save_profile(name text, avatar text, colour text, home jsonb, foods jsonb, strict text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := _me(); v_name text := left(_clean(name), 30); v_bad text; v_foods text[]; v_home jsonb; v_pen text; i int := 1;
  v_lat float8; v_lng float8;
begin
  perform _rate(me, 'vote');
  if length(coalesce(v_name, '')) < 2 then perform _fail('Your name needs 2 to 30 characters.', 'name'); end if;
  if v_name ~* '(https?://|www\.)' then perform _fail('Please leave out web links.', 'name'); end if;
  select w.word into v_bad from banned_words w
  where ' ' || btrim(lower(regexp_replace(v_name, '[^[:alnum:]]+', ' ', 'g'))) || ' '
        like '% ' || btrim(lower(regexp_replace(w.word, '[^[:alnum:]]+', ' ', 'g'))) || ' %'
  limit 1;
  if v_bad is not null then perform _fail('Please keep it friendly: your name has a word we do not allow.', 'name'); end if;
  select coalesce(array_agg(distinct x), '{}') into v_foods from _texts(foods) x;
  if cardinality(v_foods) > 5 then perform _fail('Pick up to 5 favourite foods.', 'foods'); end if;
  if home is not null and jsonb_typeof(home) = 'object' then
    begin
      v_lat := (home ->> 'lat')::float8; v_lng := (home ->> 'lng')::float8;
    exception when others then perform _fail('That home area did not work. Pick it again.', 'home');
    end;
    if v_lat is null or v_lng is null or v_lat not between 0.8 and 7.5 or v_lng not between 99.5 and 119.5 then
      perform _fail('Pick a home area in Singapore or Malaysia.', 'home');
    end if;
    v_home := jsonb_build_object('label', left(coalesce(_clean(home ->> 'label'), ''), 60), 'lat', round(v_lat::numeric, 5), 'lng', round(v_lng::numeric, 5));
  end if;
  begin
    update profiles set name = v_name, avatar = nullif(save_profile.avatar, ''), colour = nullif(save_profile.colour, ''),
      home = v_home, foods = v_foods, strict = coalesce(nullif(save_profile.strict, ''), 'either')
    where id = me;
  exception when check_violation then perform _fail('That choice is not available. Pick another one.');
  end;
  -- Their Food Moments show the new name too (with a number when someone else already has it).
  if exists (select 1 from bloggers where user_id = me) then
    v_pen := v_name;
    while exists (select 1 from bloggers o where lower(o.pen_name) = lower(v_pen) and o.user_id <> me) loop
      i := i + 1;
      v_pen := v_name || ' ' || i;
    end loop;
    update bloggers set pen_name = v_pen where user_id = me;
  end if;
  return my_profile();
end $$;

-- The avatar of whoever pinned a place, and of whoever wrote a Food Moment.
alter function public._place_json(public.places, uuid) rename to _place_json_base;
create function public._place_json(p public.places, me uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select _place_json_base(p, me) || jsonb_build_object('byAvatar',
    (select jsonb_build_object('avatar', pr.avatar, 'colour', pr.colour) from profiles pr where pr.id = p.created_by and pr.avatar is not null))
$$;
alter function public._post_json(public.posts) rename to _post_json_base;
create function public._post_json(po public.posts) returns jsonb
language sql stable security definer set search_path = public as $$
  select _post_json_base(po) || jsonb_build_object('avatar',
    (select jsonb_build_object('avatar', pr.avatar, 'colour', pr.colour) from profiles pr where pr.id = po.blogger_id and pr.avatar is not null))
$$;

revoke execute on function public._my_points(uuid), public._place_json(public.places, uuid), public._post_json(public.posts),
  public._place_json_base(public.places, uuid), public._post_json_base(public.posts) from public, anon, authenticated;
revoke execute on function public.save_profile(text, text, text, jsonb, jsonb, text) from public;
grant execute on function public.save_profile(text, text, text, jsonb, jsonb, text) to authenticated;
