-- Lets a person delete their own account (Google Play asks for this).
-- Deleting the sign-in removes their profile, votes, favourites, claims and blogger posts.
-- Places and flags they added stay on the map, without their name.
-- The last admin can't delete themselves, so the site is never left without one.

create function public.delete_my_account() returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := _me();
begin
  if _is_admin(me) and (select count(*) from profiles where role = 'admin') <= 1 then
    perform _fail('You are the only admin. Make someone else an admin first.', 'last_admin');
  end if;
  delete from auth.users where id = me;
end $$;

revoke all on function public.delete_my_account() from public, anon, authenticated;
grant execute on function public.delete_my_account() to authenticated;
