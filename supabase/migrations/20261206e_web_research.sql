-- VinVerdict: "Research this VIN online" (Amogh 2026-12-06, after three recommended Accords turned out salvage, rebuilt
-- and a total loss): a free web search (Tavily's free plan, 1,000 a month, no card) for the exact VIN, read by fixed
-- rules. Owners only for now (RESEARCH_USER_IDS in the server's environment).
-- Run once in the Supabase SQL editor, after 20261206d_listing_tracker.sql. Safe to run again.
--
-- 1. The usage meter may count 'tavily' (the app counts each search BEFORE making it and refuses when it can't).
-- 2. vin_research: each researched VIN's result, per login (row-level security, two-step login): reused for 30 days
--    instead of searching again, read by Auto search (a record found online takes a car out of the picks), and the
--    labels the title-risk model learns from. Page sentences and links only: no personal data.

alter table public.api_usage drop constraint if exists api_usage_provider_check;
alter table public.api_usage add constraint api_usage_provider_check check (provider in ('marketcheck', 'autodev', 'tavily'));

create table if not exists public.vin_research (
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  vin         text not null check (vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  verdict     text not null check (verdict in ('problem', 'damage', 'none')),
  headline    text not null check (char_length(headline) <= 600),
  result      jsonb not null check (pg_column_size(result) <= 60000),
  -- What the listing looked like when it was researched (price, typical price, dealer, source...): the model's inputs.
  listing     jsonb check (listing is null or pg_column_size(listing) <= 4000),
  searched_at timestamptz not null default now(),
  primary key (user_id, vin)
);

alter table public.vin_research enable row level security;
drop policy if exists "vin_research: own rows" on public.vin_research;
create policy "vin_research: own rows" on public.vin_research
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
drop policy if exists "vin_research: two-step login" on public.vin_research;
create policy "vin_research: two-step login" on public.vin_research
  as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'aal') = 'aal2')
  with check ((select auth.jwt() ->> 'aal') = 'aal2');
revoke all on public.vin_research from anon;
