-- VinVerdict: accounts for everyone (the Hunt Pass plan, Phase 1). Two things, both needed before sign-up opens:
--
-- 1. entitlements: who has a Hunt Pass, and until when. Each login reads only its own row; nobody can write one from
--    the site (the Pass is granted here, in the SQL editor, until checkout exists in Phase 5). No row = the free plan.
-- 2. The usage meter becomes add-only. Until now a login could also change or delete its own meter rows through the
--    database API. With one login that didn't matter; with open sign-up, anyone could lower their own count, which
--    resets their Pass's monthly cap and shrinks the total that "never spend money" (quotaBlock) reads. Now a login
--    can only read its rows, and the only way to add is add_api_usage (1 to 20 calls at a time).
--
-- Run once in the Supabase SQL editor, after 20261217_price_model.sql. Safe to run again.

-- 1. Hunt Pass entitlements ----------------------------------------------------------------------------------------
create table if not exists public.entitlements (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  pass_until  timestamptz,
  note        text check (note is null or length(note) <= 200),
  updated_at  timestamptz not null default now()
);

alter table public.entitlements enable row level security;
drop policy if exists "entitlements: own row" on public.entitlements;
create policy "entitlements: own row" on public.entitlements
  for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists "entitlements: two-step login" on public.entitlements;
create policy "entitlements: two-step login" on public.entitlements
  as restrictive for select to authenticated
  using ((select auth.jwt() ->> 'aal') = 'aal2');
revoke all on public.entitlements from anon;
revoke insert, update, delete on public.entitlements from authenticated;

-- 2. The usage meter: read your own rows, add only through add_api_usage --------------------------------------------
drop policy if exists "api_usage: own rows" on public.api_usage;
create policy "api_usage: own rows" on public.api_usage
  for select to authenticated
  using (user_id = (select auth.uid()));
revoke insert, update, delete on public.api_usage from authenticated;

-- Runs as its owner now (the caller can no longer write the table), so it checks the caller itself: a two-step
-- login, its own row, a known provider, 1 to 20 calls.
create or replace function public.add_api_usage(p_provider text, p_calls integer)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.api_usage (user_id, month, provider, calls)
  select (select auth.uid()), to_char(now() at time zone 'utc', 'YYYY-MM'), p_provider, p_calls
  where (select auth.uid()) is not null
    and (select auth.jwt() ->> 'aal') = 'aal2'
    and p_provider in ('marketcheck', 'autodev', 'tavily')
    and p_calls between 1 and 20
  on conflict (user_id, month, provider)
  do update set calls = public.api_usage.calls + excluded.calls;
$$;

revoke all on function public.add_api_usage(text, integer) from public, anon;
grant execute on function public.add_api_usage(text, integer) to authenticated;

-- Giving someone a Hunt Pass by hand (until checkout exists): their user id is in Authentication -> Users.
--   insert into public.entitlements (user_id, pass_until, note)
--   values ('<their user id>', now() + interval '45 days', 'gift')
--   on conflict (user_id) do update set pass_until = excluded.pass_until, note = excluded.note, updated_at = now();
