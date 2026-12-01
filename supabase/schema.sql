-- traq database setup. Run once in Supabase → SQL Editor → New query → Run.
-- Safe to run again: it only creates what is missing and resets the policies.
--
-- After running it:
--   1. Project Settings → API: copy the Project URL and the anon / publishable key
--      into CONFIG.supabaseUrl and CONFIG.supabaseKey at the top of app.js.
--   2. Authentication → URL Configuration: set Site URL to where traq is hosted
--      (and add http://localhost:xxxx to Redirect URLs if you test locally).
--   3. Optional: Authentication → Providers to turn on Google, GitHub, etc., then
--      list them in CONFIG.oauthProviders.

-- ---------- Profiles: username + profile picture ----------

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text unique
    check (username is null or username ~ '^[A-Za-z0-9_.-]{2,24}$'),
  avatar_url text,
  updated_at timestamptz not null default now()
);

-- Usernames are unique, also ignoring upper / lower case ("Ash" = "ash")
create unique index if not exists profiles_username_lower_idx
  on public.profiles (lower(username));

-- ---------- Members: every sign-up waits for approval ----------
-- A new account can log in, but sees and saves nothing in the database until
-- an admin approves it (Profile → Sign-ups in the app). Accounts that existed
-- before this was set up are approved.

create table if not exists public.members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  requested_at timestamptz not null default now(),
  decided_at timestamptz
);

-- Who can approve sign-ups. Add yourself once (your account's email):
--   insert into public.admins (user_id)
--   select id from auth.users where lower(email) = lower('you@example.com') -- any upper / lower case
--   on conflict do nothing;
create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

create or replace function public.is_approved(uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where user_id = uid and status = 'approved');
$$;

-- Every new account: a member row, waiting
create or replace function public.add_new_member()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.members (user_id, email) values (new.id, new.email)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_member on auth.users;
create trigger on_auth_user_created_member
  after insert on auth.users
  for each row execute function public.add_new_member();

-- Accounts from before: approved (later sign-ups already have their row)
insert into public.members (user_id, email, status, decided_at)
select id, email, 'approved', now() from auth.users
on conflict (user_id) do nothing;

-- Admins: everyone's sign-up, waiting ones first
create or replace function public.list_members()
returns table (user_id uuid, email text, username text, status text, requested_at timestamptz)
language sql stable security definer set search_path = public as $$
  select m.user_id, m.email, p.username, m.status, m.requested_at
  from public.members m
  left join public.profiles p on p.id = m.user_id
  where public.is_admin()
  order by (m.status = 'pending') desc, m.requested_at desc;
$$;

create or replace function public.set_member_status(target uuid, new_status text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can approve sign-ups';
  end if;
  if new_status not in ('pending', 'approved', 'rejected') then
    raise exception 'Unknown status %', new_status;
  end if;
  update public.members set status = new_status, decided_at = now() where user_id = target;
end;
$$;

alter table public.members enable row level security;
alter table public.admins enable row level security;
grant select on public.members, public.admins to authenticated;

drop policy if exists "Own member row" on public.members;
create policy "Own member row" on public.members
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

drop policy if exists "Own admin row" on public.admins;
create policy "Own admin row" on public.admins
  for select to authenticated
  using (user_id = (select auth.uid()));

revoke execute on function public.list_members() from public, anon;
revoke execute on function public.set_member_status(uuid, text) from public, anon;
grant execute on function public.list_members() to authenticated;
grant execute on function public.set_member_status(uuid, text) to authenticated;

-- ---------- Binders ----------

create table if not exists public.binders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  color text not null default '#2563eb',
  icon text not null default '📘',
  created_at timestamptz not null default now()
);

create index if not exists binders_user_id_idx on public.binders (user_id);

-- Binders with pages (added later; safe to run again):
--   kind   'collection' = a list you can filter and sort
--          'binder'     = pages with numbered pockets
--          'tomodachi'  = a group of people (has no cards itself)
--          'person'     = one person of a Tomodachi collection, with the cards meant for them
--   layout pockets per page: '2x2', '3x3' or '3x4'
--          (a person: the id of their Tomodachi collection)
--   pages  [{ "id": "...", "slots": ["<card_key or null>", ...] }, ...] in page order
--   icon   (a person: their picture as a small data: URL, or '' for their first letter)
alter table public.binders add column if not exists kind text not null default 'collection';
alter table public.binders add column if not exists layout text;
alter table public.binders add column if not exists pages jsonb not null default '[]'::jsonb;

-- ---------- Cards in binders ----------
-- card_key = "<language>/<card id>", card = the small record the app shows
-- (name, image, set, number), so binders load without calling TCGdex.

create table if not exists public.binder_cards (
  binder_id uuid not null references public.binders (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  card_key text not null,
  card jsonb not null,
  added_at timestamptz not null default now(),
  primary key (binder_id, card_key)
);

create index if not exists binder_cards_user_id_idx on public.binder_cards (user_id);

-- ---------- Access for logged-in users ----------
-- Newer Supabase projects don't grant this automatically. Logged-out visitors
-- (anon) get nothing; the policies below limit users to their own rows.

grant select, insert, update, delete
  on public.profiles, public.binders, public.binder_cards
  to authenticated;

-- ---------- Row level security: everyone only sees their own rows ----------
-- (and only once approved; friends' shared binders: see Social at the end)

alter table public.profiles enable row level security;
alter table public.binders enable row level security;
alter table public.binder_cards enable row level security;

drop policy if exists "Own profile" on public.profiles;
create policy "Own profile" on public.profiles
  for all to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

drop policy if exists "Own binders" on public.binders;
create policy "Own binders" on public.binders
  for all to authenticated
  using ((select auth.uid()) = user_id and (select public.is_approved()))
  with check ((select auth.uid()) = user_id and (select public.is_approved()));

drop policy if exists "Own binder cards" on public.binder_cards;
create policy "Own binder cards" on public.binder_cards
  for all to authenticated
  using ((select auth.uid()) = user_id and (select public.is_approved()))
  with check (
    (select auth.uid()) = user_id
    and (select public.is_approved())
    and exists (
      select 1 from public.binders b
      where b.id = binder_id and b.user_id = (select auth.uid())
    )
  );

-- ---------- Storage: profile pictures ----------
-- Public bucket (anyone with the link can view a picture). Each user can only
-- write inside their own folder: avatars/<user id>/avatar.jpg

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "Avatar read own" on storage.objects;
create policy "Avatar read own" on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Avatar upload own" on storage.objects;
create policy "Avatar upload own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Avatar replace own" on storage.objects;
create policy "Avatar replace own" on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Avatar delete own" on storage.objects;
create policy "Avatar delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------- Social: friends, showcase, shared collections ----------
-- Approved users can find each other by username and see each other's
-- profile (username, picture, 3 showcase cards). Friends (a request the other
-- one accepted) also see the collections, binders and Tomobako shared with
-- friends. Nothing else of yours is visible to anyone.

-- 3 cards on your profile, visible to every approved user
alter table public.profiles add column if not exists showcase jsonb not null default '[]'::jsonb;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_showcase_max3') then
    alter table public.profiles add constraint profiles_showcase_max3
      check (jsonb_typeof(showcase) = 'array' and jsonb_array_length(showcase) <= 3);
  end if;
end;
$$;

drop policy if exists "Approved users see approved profiles" on public.profiles;
create policy "Approved users see approved profiles" on public.profiles
  for select to authenticated
  using ((select public.is_approved()) and public.is_approved(id));

-- Friend requests: requester asked, addressee accepts (one row per pair)
create table if not exists public.friendships (
  requester uuid not null references auth.users (id) on delete cascade,
  addressee uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  primary key (requester, addressee),
  check (requester <> addressee)
);

create unique index if not exists friendships_pair_idx
  on public.friendships (least(requester, addressee), greatest(requester, addressee));
create index if not exists friendships_addressee_idx on public.friendships (addressee);

create or replace function public.are_friends(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.friendships
    where status = 'accepted'
      and ((requester = a and addressee = b) or (requester = b and addressee = a))
  );
$$;

-- Accepting goes through this (so a request can't be rewritten)
create or replace function public.accept_friend(other uuid)
returns void language sql security definer set search_path = public as $$
  update public.friendships
  set status = 'accepted', accepted_at = now()
  where requester = other and addressee = auth.uid() and status = 'pending'
    and public.is_approved();
$$;

revoke execute on function public.accept_friend(uuid) from public, anon;
grant execute on function public.accept_friend(uuid) to authenticated;

alter table public.friendships enable row level security;
grant select, insert, delete on public.friendships to authenticated;

drop policy if exists "See own friendships" on public.friendships;
create policy "See own friendships" on public.friendships
  for select to authenticated
  using ((select auth.uid()) in (requester, addressee));

drop policy if exists "Send friend requests" on public.friendships;
create policy "Send friend requests" on public.friendships
  for insert to authenticated
  with check (
    requester = (select auth.uid())
    and status = 'pending'
    and (select public.is_approved())
    and public.is_approved(addressee)
  );

-- Declining, cancelling a request, removing a friend
drop policy if exists "Remove own friendships" on public.friendships;
create policy "Remove own friendships" on public.friendships
  for delete to authenticated
  using ((select auth.uid()) in (requester, addressee));

-- Shared with friends: a collection, binder or Tomobako (its people come with it)
alter table public.binders add column if not exists shared boolean not null default false;

create or replace function public.binder_is_shared(binder uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.binders b
    where b.id = binder
      and (
        b.shared
        or (b.kind = 'person' and exists (
          select 1 from public.binders t where t.id::text = b.layout and t.shared
        ))
      )
  );
$$;

drop policy if exists "Friends see shared binders" on public.binders;
create policy "Friends see shared binders" on public.binders
  for select to authenticated
  using (
    (select public.is_approved())
    and public.binder_is_shared(id)
    and public.are_friends((select auth.uid()), user_id)
  );

drop policy if exists "Friends see shared binder cards" on public.binder_cards;
create policy "Friends see shared binder cards" on public.binder_cards
  for select to authenticated
  using (
    (select public.is_approved())
    and public.binder_is_shared(binder_id)
    and public.are_friends((select auth.uid()), user_id)
  );

-- ---------- Stores: Community → Stores ----------
-- Online shops (a website) and shops to visit (a city, optionally an address
-- and a Google Maps link). Everyone sees them, also without an account; only
-- admins add, change and delete them.

create table if not exists public.stores (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('online', 'local')),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  url text check (url is null or url ~* '^https?://'),
  city text check (city is null or char_length(btrim(city)) between 1 and 60),
  address text check (address is null or char_length(address) <= 160),
  maps_url text check (maps_url is null or maps_url ~* '^https?://'),
  note text check (note is null or char_length(note) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- an online shop needs its website, a shop to visit its city
  constraint stores_kind_fields check (
    (kind = 'online' and url is not null) or (kind = 'local' and city is not null)
  )
);

-- Where a shop to visit is (for "Near me" and the distance on its card):
-- from its Google Maps link, or looked up on OpenStreetMap by the app
alter table public.stores add column if not exists lat double precision
  check (lat is null or lat between -90 and 90);
alter table public.stores add column if not exists lng double precision
  check (lng is null or lng between -180 and 180);

alter table public.stores enable row level security;
grant select on public.stores to anon, authenticated;
grant insert, update, delete on public.stores to authenticated;

drop policy if exists "Everyone sees stores" on public.stores;
create policy "Everyone sees stores" on public.stores
  for select to anon, authenticated
  using (true);

drop policy if exists "Admins add stores" on public.stores;
create policy "Admins add stores" on public.stores
  for insert to authenticated
  with check ((select public.is_admin()));

drop policy if exists "Admins change stores" on public.stores;
create policy "Admins change stores" on public.stores
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists "Admins delete stores" on public.stores;
create policy "Admins delete stores" on public.stores
  for delete to authenticated
  using ((select public.is_admin()));

-- Favourite shops: each account's own (the app keeps them on the device
-- when you're not logged in)
create table if not exists public.store_favorites (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  store_id uuid not null references public.stores (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, store_id)
);

alter table public.store_favorites enable row level security;
grant select, insert, delete on public.store_favorites to authenticated;

drop policy if exists "Own store favourites" on public.store_favorites;
create policy "Own store favourites" on public.store_favorites
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ---------- Settings: each account's own ----------
-- Sort & filter of every list, views and Settings choices, so they come back
-- after clearing the browser or on another device (the app also keeps them on
-- the device). Only you can see and change your row.
create table if not exists public.user_settings (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.user_settings enable row level security;
grant select, insert, update on public.user_settings to authenticated;

drop policy if exists "Own settings" on public.user_settings;
create policy "Own settings" on public.user_settings
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
