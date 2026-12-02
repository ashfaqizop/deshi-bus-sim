-- Deshi Bus Sim — player profiles.
-- Run once in Supabase Dashboard → SQL Editor (or `supabase db push`).
-- Money/XP can ONLY be changed by server code (service role / edge functions), never by the client.

create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  username    text not null,
  money       bigint not null default 5000 check (money >= 0),
  xp          bigint not null default 0 check (xp >= 0),
  level       int not null default 1 check (level >= 1),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint username_length check (char_length(username) between 3 and 20),
  constraint username_no_space check (username !~ '[[:space:]]')
);

create unique index if not exists profiles_username_lower_idx on public.profiles (lower(username));

alter table public.profiles enable row level security;

-- Any signed-in player can see other players' public profile (needed for multiplayer name tags).
drop policy if exists "profiles readable by players" on public.profiles;
create policy "profiles readable by players" on public.profiles
  for select to authenticated using (true);

-- Players may update only their own row ...
drop policy if exists "players update own profile" on public.profiles;
create policy "players update own profile" on public.profiles
  for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);

-- ... and only the username column (column-level privilege). No client insert/delete.
revoke insert, update, delete on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (username) on public.profiles to authenticated;

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- Create the profile automatically when an account is created.
-- Username comes from sign-up metadata; falls back to "চালক_xxxxxx" if missing or taken.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  wanted text := nullif(trim(new.raw_user_meta_data ->> 'username'), '');
  final  text;
begin
  if wanted is not null
     and char_length(wanted) between 3 and 20
     and wanted !~ '[[:space:]]'
     and not exists (select 1 from public.profiles where lower(username) = lower(wanted)) then
    final := wanted;
  else
    final := 'চালক_' || substr(replace(new.id::text, '-', ''), 1, 6);
  end if;
  insert into public.profiles (id, username) values (new.id, final);
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Username availability check usable before sign-up (anon) — returns only true/false.
create or replace function public.username_available(name text) returns boolean
language sql security definer stable set search_path = public as $$
  select not exists (select 1 from public.profiles where lower(username) = lower(trim(name)));
$$;

revoke all on function public.username_available(text) from public;
grant execute on function public.username_available(text) to anon, authenticated;
