-- Shop logos from the community: the first person to add one sets it, and it shows straight away. Only the person
-- who added it (or the place's confirmed owner, or an admin) changes or removes it; everyone else can only flag it.
-- 2 "inappropriate" flags hide it for the admin to check; 3 flags of any kind remove it so someone can add the right one.
-- An owner's logo is never removed by flags: they only send it to the admin.

alter table public.place_logos add column user_id uuid references public.profiles (id) on delete set null;
alter table public.place_logos add column held boolean not null default false;
update public.place_logos l set user_id = p.owner_id from public.places p where p.id = l.place_id;

create table public.logo_flags (
  place_id bigint not null references public.place_logos (place_id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  reason text not null check (reason in ('wrong_shop', 'not_logo', 'unclear', 'inappropriate')),
  created_at timestamptz not null default now(),
  primary key (place_id, user_id)
);
alter table public.logo_flags enable row level security;
revoke all on public.logo_flags from anon, authenticated;

create or replace function public._logo_src(p_place bigint) returns text
language sql stable security definer set search_path = public as $$
  select format('/img/logo/%s.%s?v=%s', l.place_id, case l.mime when 'image/png' then 'png' when 'image/webp' then 'webp' else 'jpg' end,
    extract(epoch from l.updated_at)::bigint)
  from place_logos l where l.place_id = p_place and not l.held
$$;

create or replace function public.logo_image(place_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('mime', l.mime, 'data', translate(encode(l.data, 'base64'), chr(10), ''))
  from place_logos l join places p on p.id = l.place_id
  where l.place_id = logo_image.place_id and p.status <> 'removed' and not l.held
$$;

/** Adds, changes (image) or removes (image null) a place's logo; returns the place. */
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

/** Flags a logo as wrong. Returns the place. */
create function public.flag_logo(place_id bigint, reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places; l place_logos; v_all int; v_rude int;
begin
  p := _live(flag_logo.place_id);
  select * into l from place_logos x where x.place_id = p.id and not x.held;
  if not found then perform _fail('That logo is not shown any more.', 'gone'); end if;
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

-- The wrapper from 20261227000001_place_logos.sql, now saying who added the logo.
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
    from place_logos l where l.place_id = p.id and not l.held), '{}'::jsonb)
$$;

/** Admin: held photos, Food Moment photos and logos. */
create or replace function public.admin_photos() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not _is_admin(_me()) then perform _fail('Admins only.'); end if;
  return jsonb_build_object(
    'photos', coalesce((select jsonb_agg(jsonb_build_object(
        'id', ph.id, 'placeId', ph.place_id, 'placeName', pl.name, 'prayKey', ph.pray_key,
        'by', (select name from profiles where id = ph.user_id), 'createdAt', ph.created_at,
        'reasons', (select jsonb_object_agg(r, n) from (select coalesce(v.reason, 'up') as r, count(*) as n from photo_votes v where v.photo_id = ph.id group by 1) z),
        'src', 'data:' || ph.mime || ';base64,' || translate(encode(ph.data, 'base64'), chr(10), '')) order by ph.id)
      from photos ph left join places pl on pl.id = ph.place_id where ph.status = 'held'), '[]'::jsonb),
    'postImages', coalesce((select jsonb_agg(jsonb_build_object(
        'postId', po.id, 'title', po.title, 'placeName', pl.name, 'by', b.pen_name,
        'reasons', (select jsonb_object_agg(f.reason, n) from (select reason, count(*) as n from post_image_flags where post_id = po.id group by 1) f),
        'src', 'data:' || i.mime || ';base64,' || translate(encode(i.data, 'base64'), chr(10), '')) order by po.id)
      from post_images i join posts po on po.id = i.post_id join places pl on pl.id = po.place_id join bloggers b on b.user_id = po.blogger_id
      where i.held), '[]'::jsonb),
    'logos', coalesce((select jsonb_agg(jsonb_build_object(
        'placeId', l.place_id, 'placeName', pl.name, 'createdAt', l.updated_at,
        'by', case when l.user_id = pl.owner_id then 'the owner' else (select name from profiles where id = l.user_id) end,
        'reasons', (select jsonb_object_agg(f.reason, n) from (select reason, count(*) as n from logo_flags where logo_flags.place_id = l.place_id group by 1) f),
        'src', 'data:' || l.mime || ';base64,' || translate(encode(l.data, 'base64'), chr(10), '')) order by l.updated_at)
      from place_logos l join places pl on pl.id = l.place_id where l.held), '[]'::jsonb));
end $$;

/** Admin: keep a held logo (its flags are cleared) or delete it. */
create function public.admin_logo(place_id bigint, keep boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not _is_admin(_me()) then perform _fail('Admins only.'); end if;
  if not exists (select 1 from place_logos l where l.place_id = admin_logo.place_id) then perform _fail('That logo has already gone.', 'gone'); end if;
  if keep then
    delete from logo_flags f where f.place_id = admin_logo.place_id;
    update place_logos set held = false where place_logos.place_id = admin_logo.place_id;
  else
    delete from place_logos l where l.place_id = admin_logo.place_id;
  end if;
end $$;

revoke execute on function public._logo_src(bigint), public._place_json(public.places, uuid) from public, anon, authenticated;
revoke execute on function public.flag_logo(bigint, text), public.admin_logo(bigint, boolean) from public;
grant execute on function public.flag_logo(bigint, text), public.admin_logo(bigint, boolean) to authenticated;
