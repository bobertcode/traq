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
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Own binder cards" on public.binder_cards;
create policy "Own binder cards" on public.binder_cards
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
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
