-- HalalPinIt tables. Nobody reads or writes these directly: every read and change goes
-- through the functions in the next migration, which hold the rules.

create table public.settings (
  id int primary key default 1 check (id = 1),
  confirm_at int not null default 5,      -- people needed to confirm or drop a badge, or say "not halal anymore"
  close_at int not null default 5,        -- net "it closed" reports that remove a place
  stale_days int not null default 90,     -- unconfirmed pins with no activity this long are hidden
  cooldown_days int not null default 30,  -- a place that lost its badges cannot be re-pinned for this long
  pins_per_day int not null default 20,
  votes_per_day int not null default 300,
  posts_per_day int not null default 5
);
insert into public.settings default values;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null,
  role text not null default 'user' check (role in ('user', 'admin')),
  created_at timestamptz not null default now()
);

create table public.places (
  id bigint generated always as identity primary key,
  slug text unique,
  created_by uuid references public.profiles (id) on delete set null,
  name text not null,
  name_key text not null,
  type text not null check (type in ('restaurant', 'stall', 'cafe', 'fastfood', 'grill', 'seafood', 'dessert', 'bakery')),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  address text not null,
  level int not null,
  unit text not null default '',
  note text not null default '',
  certified boolean not null default false,
  certified_confirmed boolean not null default false,
  cert_body text not null default '',
  muslim_owned boolean not null default false,
  muslim_confirmed boolean not null default false,
  owner_id uuid references public.profiles (id) on delete set null,
  owner_set_at timestamptz,               -- set while the owner's own word is what the badges show
  status text not null default 'unconfirmed' check (status in ('unconfirmed', 'confirmed', 'removed')),
  removed_reason text check (removed_reason in ('lapsed', 'closed', 'owner')),
  created_at timestamptz not null default now(),
  active_at timestamptz not null default now(),
  status_at timestamptz not null default now()
);
create index places_live_geo on public.places (lat, lng) where status <> 'removed';
create index places_name_key on public.places (name_key);
create index places_created_by on public.places (created_by, created_at);

-- "I confirm this" votes. There is no downvote: every claim is something a person stands behind.
create table public.badge_votes (
  place_id bigint not null references public.places (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  claim text not null check (claim in ('certified', 'muslim_owned', 'lost_certified', 'lost_muslim_owned', 'not_halal')),
  created_at timestamptz not null default now(),
  primary key (place_id, user_id, claim)
);
create index badge_votes_user on public.badge_votes (user_id, created_at);

-- 1 = "I'd come back", 2 = "Must try". Counted, never averaged into a rating.
create table public.worth (
  place_id bigint not null references public.places (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  level smallint not null check (level in (1, 2)),
  created_at timestamptz not null default now(),
  primary key (place_id, user_id)
);

create table public.closed_reports (
  place_id bigint not null references public.places (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  value smallint not null check (value in (-1, 1)),
  created_at timestamptz not null default now(),
  primary key (place_id, user_id)
);

create table public.owner_claims (
  id bigint generated always as identity primary key,
  place_id bigint not null references public.places (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  note text not null,
  phone text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  unique (place_id, user_id)
);

create table public.bloggers (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  pen_name text not null,
  bio text not null default '',
  site_url text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create unique index bloggers_pen_name on public.bloggers (lower(pen_name));

create table public.posts (
  id bigint generated always as identity primary key,
  slug text unique,
  blogger_id uuid not null references public.bloggers (user_id) on delete cascade,
  place_id bigint not null references public.places (id) on delete cascade,
  title text not null,
  body text not null,
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create index posts_place on public.posts (place_id, created_at desc);
create index posts_blogger on public.posts (blogger_id, created_at desc);
create index posts_recent on public.posts (created_at desc);

-- Row level security with no policies: the API keys can touch nothing here directly.
alter table public.settings enable row level security;
alter table public.profiles enable row level security;
alter table public.places enable row level security;
alter table public.badge_votes enable row level security;
alter table public.worth enable row level security;
alter table public.closed_reports enable row level security;
alter table public.owner_claims enable row level security;
alter table public.bloggers enable row level security;
alter table public.posts enable row level security;
revoke all on all tables in schema public from anon, authenticated;

-- Every new account gets a profile. Its name comes from the sign-up form.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, name)
  values (new.id, coalesce(nullif(left(btrim(regexp_replace(new.raw_user_meta_data ->> 'name', '\s+', ' ', 'g')), 30), ''), 'Friend'))
  on conflict (id) do nothing;
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
