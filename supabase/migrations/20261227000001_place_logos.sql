-- A shop's own logo, uploaded by its confirmed owner (places.owner_id). Shown on the place card, the Directory and pins
-- in place of the name-logo the app draws from the name. Served at /img/logo/<place id>.<ext>?v=<when it changed>.

create table public.place_logos (
  place_id bigint primary key references public.places (id) on delete cascade,
  data bytea not null,
  mime text not null check (mime in ('image/jpeg', 'image/png', 'image/webp')),
  width int not null check (width between 1 and 4000),
  height int not null check (height between 1 and 4000),
  updated_at timestamptz not null default now()
);
alter table public.place_logos enable row level security;
revoke all on public.place_logos from anon, authenticated;

create function public._logo_src(p_place bigint) returns text
language sql stable security definer set search_path = public as $$
  select format('/img/logo/%s.%s?v=%s', l.place_id, case l.mime when 'image/png' then 'png' when 'image/webp' then 'webp' else 'jpg' end,
    extract(epoch from l.updated_at)::bigint)
  from place_logos l where l.place_id = p_place
$$;

/** The owner sets (image) or removes (image null) the logo; returns the place. */
create function public.set_logo(place_id bigint, image jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places; v_mime text; v_bytes bytea; v_w int; v_h int;
begin
  p := _live(set_logo.place_id);
  if p.owner_id is distinct from me then perform _fail('Only the confirmed owner can do that.'); end if;
  if image is null then
    delete from place_logos l where l.place_id = p.id;
  else
    perform _rate(me, 'photo');
    select c.mime, c.bytes, c.w, c.h into v_mime, v_bytes, v_w, v_h from _check_image(image) c;
    if v_bytes is null then perform _fail('Take or choose a photo first.', 'image'); end if;
    insert into place_logos (place_id, data, mime, width, height) values (p.id, v_bytes, v_mime, v_w, v_h)
    on conflict on constraint place_logos_pkey do update set data = excluded.data, mime = excluded.mime,
      width = excluded.width, height = excluded.height, updated_at = now();
  end if;
  return _place_json(p, me);
end $$;

/** A logo's bytes, for /img/logo/<id>.<ext>: only while the place is on the map. */
create function public.logo_image(place_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('mime', l.mime, 'data', translate(encode(l.data, 'base64'), chr(10), ''))
  from place_logos l join places p on p.id = l.place_id
  where l.place_id = logo_image.place_id and p.status <> 'removed'
$$;

-- The wrapper from 20261225000001_pin_photos.sql, now with the logo too.
create or replace function public._place_json(p public.places, me uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select _place_json_base(p, me) || jsonb_build_object(
    'byAvatar', (select jsonb_build_object('avatar', pr.avatar, 'colour', pr.colour) from profiles pr where pr.id = p.created_by and pr.avatar is not null),
    'cover', _cover_src(p.id, null),
    'logo', _logo_src(p.id))
$$;

revoke execute on function public._logo_src(bigint), public._place_json(public.places, uuid) from public, anon, authenticated;
revoke execute on function public.set_logo(bigint, jsonb), public.logo_image(bigint) from public;
grant execute on function public.set_logo(bigint, jsonb) to authenticated;
grant execute on function public.logo_image(bigint) to anon, authenticated;
