-- Google Play closed testing needs 12 testers, named by the Google account email on their Android phone.
-- Signed-in people are asked once whether their sign-in email may be added; they can change it any time.
-- The email is read from their sign-in on the server, so nobody can put down someone else's email.

create table public.play_testers (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  wants boolean not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.play_testers enable row level security;

/** { answered, wants, email } for the signed-in person. */
create function public.my_tester() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := _me(); t play_testers;
begin
  select * into t from play_testers where user_id = me;
  return jsonb_build_object('answered', t.user_id is not null, 'wants', coalesce(t.wants, false),
    'email', (select email from auth.users where id = me));
end $$;

/** Yes or no to being an Android tester. */
create function public.set_tester(wants boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := _me();
begin
  if wants is null then perform _fail('Invalid choice.'); end if;
  perform _rate(me, 'vote');
  insert into play_testers (user_id, wants) values (me, set_tester.wants)
  on conflict on constraint play_testers_pkey do update set wants = excluded.wants, updated_at = now();
  return my_tester();
end $$;

/** Admins: everyone who said yes, newest first, to paste into Play Console. */
create function public.admin_testers() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not _is_admin(_me()) then perform _fail('Admins only.'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('name', pr.name, 'email', u.email, 'at', t.updated_at) order by t.updated_at desc)
    from play_testers t join profiles pr on pr.id = t.user_id join auth.users u on u.id = t.user_id
    where t.wants and u.email is not null), '[]'::jsonb);
end $$;

revoke execute on function public.my_tester() from public;
revoke execute on function public.set_tester(boolean) from public;
revoke execute on function public.admin_testers() from public;
grant execute on function public.my_tester() to authenticated;
grant execute on function public.set_tester(boolean) to authenticated;
grant execute on function public.admin_testers() to authenticated;
