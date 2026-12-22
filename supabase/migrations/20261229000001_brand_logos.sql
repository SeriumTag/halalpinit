-- Chain logos: one logo for a chain (Subway, KFC…), set by an admin, shown on every branch that has no logo of its own.
-- A branch's own logo (community or owner) wins. New branches pick the chain logo up by themselves.
-- The chain comes from the place name, with the same rule as brandKey() in public/shared.js.

create function public._brand_key(n text) returns text
language sql immutable parallel safe as $$
  select nullif(trim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(lower(
    regexp_replace(coalesce(n, ''), '(\s*@|\s+\(|\s+-\s+|\s+\|\s+).*$', '')),
    '[''’]', '', 'g'), '[^[:alnum:]]+', ' ', 'g'),
    '\m(pte|ltd|sdn|bhd|management|singapore|malaysia|restaurant|restoran|outlet)\M', ' ', 'g'), '\s+', ' ', 'g')), '')
$$;
create index places_brand on public.places (public._brand_key(name));

create table public.brand_logos (
  brand_key text primary key,
  data bytea not null,
  mime text not null check (mime in ('image/jpeg', 'image/png', 'image/webp')),
  width int not null check (width between 1 and 4000),
  height int not null check (height between 1 and 4000),
  updated_at timestamptz not null default now()
);
alter table public.brand_logos enable row level security;
revoke all on public.brand_logos from anon, authenticated;

/** The logo shown for a place: its own (not held), else its chain's. */
create or replace function public._logo_src(p_place bigint) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select format('/img/logo/%s.%s?v=%s', l.place_id, case l.mime when 'image/png' then 'png' when 'image/webp' then 'webp' else 'jpg' end,
       extract(epoch from l.updated_at)::bigint)
     from place_logos l where l.place_id = p_place and not l.held),
    (select format('/img/logo/%s.%s?v=%s', p.id, case b.mime when 'image/png' then 'png' when 'image/webp' then 'webp' else 'jpg' end,
       extract(epoch from b.updated_at)::bigint)
     from places p join brand_logos b on b.brand_key = _brand_key(p.name) where p.id = p_place))
$$;

create or replace function public.logo_image(place_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select jsonb_build_object('mime', l.mime, 'data', translate(encode(l.data, 'base64'), chr(10), ''))
     from place_logos l join places p on p.id = l.place_id
     where l.place_id = logo_image.place_id and p.status <> 'removed' and not l.held),
    (select jsonb_build_object('mime', b.mime, 'data', translate(encode(b.data, 'base64'), chr(10), ''))
     from places p join brand_logos b on b.brand_key = _brand_key(p.name)
     where p.id = logo_image.place_id and p.status <> 'removed'))
$$;

/** Adds, changes (image) or removes (image null) a place's own logo; returns the place. */
create or replace function public.set_logo(place_id bigint, image jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places; l place_logos; v_mime text; v_bytes bytea; v_w int; v_h int;
begin
  p := _live(set_logo.place_id);
  select * into l from place_logos x where x.place_id = p.id;
  -- Who may: anyone when there is none yet; else the person who added it, the confirmed owner, or an admin.
  if found and l.user_id is distinct from me and p.owner_id is distinct from me and not _is_admin(me) then
    perform _fail('This place already has a logo. If it is wrong, flag it.', 'taken');
  end if;
  -- A branch showing its chain's logo: only the owner (or an admin) puts its own logo over it.
  if not found and image is not null and exists (select 1 from brand_logos b where b.brand_key = _brand_key(p.name))
     and p.owner_id is distinct from me and not _is_admin(me) then
    perform _fail('This place shows its chain''s logo. If it is wrong here, report it with "Something else".', 'brand');
  end if;
  if image is null then
    if not found then perform _fail('There is no logo to remove.', 'gone'); end if;
    delete from place_logos x where x.place_id = p.id;
  else
    perform _rate(me, 'photo');
    select c.mime, c.bytes, c.w, c.h into v_mime, v_bytes, v_w, v_h from _check_image(image) c;
    if v_bytes is null then perform _fail('Take or choose a photo first.', 'image'); end if;
    delete from logo_flags f where f.place_id = p.id;
    insert into place_logos (place_id, data, mime, width, height, user_id, held) values (p.id, v_bytes, v_mime, v_w, v_h, me, false)
    on conflict on constraint place_logos_pkey do update set data = excluded.data, mime = excluded.mime,
      width = excluded.width, height = excluded.height, user_id = excluded.user_id, held = false, updated_at = now();
  end if;
  return _place_json(p, me);
end $$;

/** Flags a place's own logo as wrong. A chain logo cannot be flagged here. Returns the place. */
create or replace function public.flag_logo(place_id bigint, reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places; l place_logos; v_all int; v_rude int;
begin
  p := _live(flag_logo.place_id);
  select * into l from place_logos x where x.place_id = p.id and not x.held;
  if not found then
    if exists (select 1 from brand_logos b where b.brand_key = _brand_key(p.name)) then
      perform _fail('This is the chain''s logo. If it is wrong here, report it with "Something else".', 'brand');
    end if;
    perform _fail('That logo is not shown any more.', 'gone');
  end if;
  if l.user_id = me then perform _fail('You cannot flag your own logo. You can change it instead.'); end if;
  if reason is null or reason not in ('wrong_shop', 'not_logo', 'unclear', 'inappropriate') then
    perform _fail('Tell us what is wrong with the logo.', 'reason');
  end if;
  if not exists (select 1 from logo_flags f where f.place_id = p.id and f.user_id = me) then perform _rate(me, 'vote'); end if;
  insert into logo_flags (place_id, user_id, reason) values (p.id, me, reason)
  on conflict on constraint logo_flags_pkey do update set reason = excluded.reason, created_at = now();
  select count(*), count(*) filter (where f.reason = 'inappropriate') into v_all, v_rude from logo_flags f where f.place_id = p.id;
  if v_rude >= 2 or (v_all >= 3 and l.user_id is not distinct from p.owner_id and p.owner_id is not null) then
    update place_logos set held = true where place_logos.place_id = p.id;
  elsif v_all >= 3 then
    delete from place_logos x where x.place_id = p.id;
  end if;
  return _place_json(p, me);
end $$;

-- The wrapper from 20261228000001_community_logos.sql, now saying when the logo is the chain's.
create or replace function public._place_json(p public.places, me uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select _place_json_base(p, me) || jsonb_build_object(
    'byAvatar', (select jsonb_build_object('avatar', pr.avatar, 'colour', pr.colour) from profiles pr where pr.id = p.created_by and pr.avatar is not null),
    'cover', _cover_src(p.id, null),
    'logo', _logo_src(p.id))
  || coalesce((select jsonb_build_object(
      'logoBy', case when l.user_id is not null and l.user_id = p.owner_id then 'the owner' else coalesce((select pr.name from profiles pr where pr.id = l.user_id), 'someone') end,
      'logoMine', me is not null and l.user_id = me,
      'logoFlagged', me is not null and exists (select 1 from logo_flags f where f.place_id = p.id and f.user_id = me))
    from place_logos l where l.place_id = p.id and not l.held),
    (select jsonb_build_object('logoBrand', true, 'logoBy', 'HalalPinIt', 'logoMine', false, 'logoFlagged', false)
     from brand_logos b where b.brand_key = _brand_key(p.name)),
    '{}'::jsonb)
$$;

/** Admin: chains with 2 or more branches on the map, biggest first, and their logo. */
create function public.admin_brands() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not _is_admin(_me()) then perform _fail('Admins only.'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('key', g.k, 'name', g.name, 'branches', g.n, 'country', g.cc,
      'logo', (select 'data:' || b.mime || ';base64,' || translate(encode(b.data, 'base64'), chr(10), '') from brand_logos b where b.brand_key = g.k))
      order by g.n desc, g.k)
    from (select _brand_key(p.name) as k, mode() within group (order by p.name) as name, count(*) as n,
            mode() within group (order by case when p.lat < 1.48 then 'SG' else 'MY' end) as cc
          from places p where p.status <> 'removed' and _brand_key(p.name) is not null
          group by 1 having count(*) >= 2) g), '[]'::jsonb);
end $$;

/** Admin: sets (image) or removes (image null) a chain's logo. Returns how many branches show it. */
create function public.admin_brand_logo(brand_key text, image jsonb default null) returns int
language plpgsql security definer set search_path = public as $$
declare v_mime text; v_bytes bytea; v_w int; v_h int; v_n int;
begin
  if not _is_admin(_me()) then perform _fail('Admins only.'); end if;
  if coalesce(trim(brand_key), '') = '' then perform _fail('Which chain?', 'brand'); end if;
  if image is null then
    delete from brand_logos b where b.brand_key = admin_brand_logo.brand_key;
    return 0;
  end if;
  select c.mime, c.bytes, c.w, c.h into v_mime, v_bytes, v_w, v_h from _check_image(image) c;
  if v_bytes is null then perform _fail('Choose a logo picture first.', 'image'); end if;
  insert into brand_logos (brand_key, data, mime, width, height) values (admin_brand_logo.brand_key, v_bytes, v_mime, v_w, v_h)
  on conflict on constraint brand_logos_pkey do update set data = excluded.data, mime = excluded.mime,
    width = excluded.width, height = excluded.height, updated_at = now();
  select count(*) into v_n from places p where p.status <> 'removed' and _brand_key(p.name) = admin_brand_logo.brand_key
    and not exists (select 1 from place_logos l where l.place_id = p.id and not l.held);
  return v_n;
end $$;

revoke execute on function public._logo_src(bigint), public._place_json(public.places, uuid) from public, anon, authenticated;
revoke execute on function public.admin_brands(), public.admin_brand_logo(text, jsonb) from public;
grant execute on function public.admin_brands(), public.admin_brand_logo(text, jsonb) to authenticated;
