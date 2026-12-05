-- 10 pins a day for everyone except admins, and an optional photo on ownership claims.

update public.settings set pins_per_day = 10;
alter table public.settings alter column pins_per_day set default 10;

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
         + (select count(*) from closed_reports where user_id = me and created_at > now() - interval '1 day') into n;
    if n >= s.votes_per_day then perform _fail('That is a lot of votes for one day. Come back tomorrow!'); end if;
  elsif what = 'post' then
    select count(*) into n from posts where blogger_id = me and created_at > now() - interval '1 day';
    if n >= s.posts_per_day then perform _fail('That is enough posts for today. Come back tomorrow!'); end if;
  end if;
end $$;

-- The photo is shrunk on the phone and kept with the claim. Only admins see it, through admin_queue.
alter table public.owner_claims add column proof text;

drop function public.submit_owner_claim(bigint, text, text);
create function public.submit_owner_claim(place_id bigint, note text, phone text, proof text default null) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := _me(); p places := _live(place_id); v_proof text := nullif(proof, '');
begin
  if p.owner_id is not null then perform _fail('This place already has a confirmed owner.'); end if;
  if length(_clean(note)) not between 10 and 500 then
    perform _fail('Tell us how we can check you own it (10 to 500 characters).', 'note');
  end if;
  if _clean(phone) !~ '^\+?[0-9 ()-]{6,20}$' then perform _fail('Enter a phone number we can call.', 'phone'); end if;
  if v_proof is not null and (length(v_proof) > 700000 or v_proof !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$') then
    perform _fail('That photo is too big or not an image. Try another one.', 'proof');
  end if;
  insert into owner_claims (place_id, user_id, note, phone, proof) values (p.id, me, _clean(note), _clean(phone), v_proof)
  on conflict on constraint owner_claims_place_id_user_id_key do update set note = excluded.note, phone = excluded.phone,
    proof = excluded.proof, status = 'pending', created_at = now(), decided_at = null;
end $$;

create or replace function public.admin_queue() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := _me();
begin
  if not _is_admin(me) then perform _fail('Admins only.'); end if;
  return jsonb_build_object(
    'claims', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'note', c.note, 'phone', c.phone, 'createdAt', c.created_at,
        'user', pr.name, 'email', u.email, 'placeId', p.id, 'placeName', p.name, 'placeSlug', p.slug, 'address', p.address,
        'proof', c.proof)
        order by c.created_at)
      from owner_claims c join profiles pr on pr.id = c.user_id join auth.users u on u.id = c.user_id join places p on p.id = c.place_id
      where c.status = 'pending'), '[]'::jsonb),
    'bloggers', coalesce((select jsonb_agg(jsonb_build_object('userId', b.user_id, 'penName', b.pen_name, 'bio', b.bio,
        'site', b.site_url, 'status', b.status, 'user', pr.name, 'email', u.email, 'createdAt', b.created_at) order by b.status <> 'pending', b.created_at)
      from bloggers b join profiles pr on pr.id = b.user_id join auth.users u on u.id = b.user_id), '[]'::jsonb),
    'posts', coalesce((select jsonb_agg(_post_json(x.po) || jsonb_build_object('hidden', (x.po).hidden) order by (x.po).id desc)
      from (select po from posts po order by po.id desc limit 100) x), '[]'::jsonb));
end $$;

revoke execute on function public.submit_owner_claim(bigint, text, text, text) from public, anon, authenticated;
grant execute on function public.submit_owner_claim(bigint, text, text, text) to authenticated;
