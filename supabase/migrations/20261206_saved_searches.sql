-- VinVerdict: saved searches and what the auto-search finds (Phase B, Amogh 2026-12-06: "I need to be able to enter
-- filters and you should be able to autosearch… nationwide").
-- Run once in Supabase: Dashboard → SQL Editor → New query → paste → Run. Safe to run again.
--
-- Row-level security on every table: each row belongs to one login and only that login can read or change it.
-- The PC collector has no browser login: it reaches these tables only through the two functions at the bottom,
-- with the SHA-256 hash of the private collector key the owner creates in Settings (the key itself is never stored).

create table if not exists public.saved_searches (
  id                  bigint generated always as identity primary key,
  user_id             uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name                text not null check (char_length(name) between 1 and 80),
  make                text not null check (make ~ '^[A-Za-z][A-Za-z -]{1,39}$'),
  model               text not null check (model ~ '^[A-Za-z0-9][A-Za-z0-9 .-]{0,59}$'),
  hybrid              boolean,
  min_year            smallint not null check (min_year between 1990 and 2100),
  max_year            smallint not null check (max_year between min_year and min_year + 15),
  max_price           integer check (max_price is null or max_price between 1000 and 500000),
  max_miles           integer check (max_miles is null or max_miles between 1000 and 400000),
  max_per_year        integer check (max_per_year is null or max_per_year between 5000 and 40000),
  seller              text not null default 'all' check (seller in ('all', 'dealer', 'private')),
  clean_title         boolean not null default false,
  zip                 text check (zip is null or zip ~ '^[0-9]{5}$'),
  active              boolean not null default true,
  last_dealer_run     timestamptz,
  last_collector_run  timestamptz,
  created_at          timestamptz not null default now()
);

create index if not exists saved_searches_user on public.saved_searches (user_id, created_at desc);
alter table public.saved_searches enable row level security;
drop policy if exists "saved_searches: own rows" on public.saved_searches;
create policy "saved_searches: own rows" on public.saved_searches
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create table if not exists public.found_listings (
  id          bigint generated always as identity primary key,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  search_id   bigint not null references public.saved_searches (id) on delete cascade,
  url         text not null check (char_length(url) <= 2000 and url ~ '^https?://'),
  source      text not null check (char_length(source) <= 40),
  -- The car as read (year, make, model, miles, seller, place, photo, fee, and a listing's own text when collected).
  car         jsonb not null check (pg_column_size(car) <= 24000),
  price       integer not null check (price between 0 and 1000000),
  vin         text check (vin is null or vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  -- Every price it has been seen at: [{"p": 21995, "at": "2026-12-06T…"}], newest last.
  prices      jsonb not null default '[]'::jsonb check (pg_column_size(prices) <= 6000),
  first_seen  timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  unique (search_id, url)
);

create index if not exists found_listings_search on public.found_listings (search_id, last_seen desc);
create index if not exists found_listings_vin on public.found_listings (user_id, vin);
alter table public.found_listings enable row level security;
drop policy if exists "found_listings: own rows" on public.found_listings;
create policy "found_listings: own rows" on public.found_listings
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create table if not exists public.collector_keys (
  user_id     uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  key_hash    text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  created_at  timestamptz not null default now(),
  last_used   timestamptz
);

alter table public.collector_keys enable row level security;
drop policy if exists "collector_keys: own row" on public.collector_keys;
create policy "collector_keys: own row" on public.collector_keys
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- The collector's active searches, found by its key's hash (nothing else is reachable with it).
create or replace function public.collector_searches(p_key_hash text)
returns setof public.saved_searches
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return; end if;
  select user_id into owner from public.collector_keys where key_hash = p_key_hash;
  if owner is null then return; end if;
  update public.collector_keys set last_used = now() where user_id = owner;
  return query select * from public.saved_searches where user_id = owner and active order by id;
end;
$$;

-- Listings found for one of the key owner's searches: new ones added, known ones' price and last-seen updated (a new
-- price is added to their history). At most 200 per call. Returns how many were new.
create or replace function public.collector_add(p_key_hash text, p_search bigint, p_rows jsonb, p_run text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner  uuid;
  r      jsonb;
  added  integer := 0;
  was    public.found_listings;
  v_price integer;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return -1; end if;
  select user_id into owner from public.collector_keys where key_hash = p_key_hash;
  if owner is null then return -1; end if;
  if not exists (select 1 from public.saved_searches where id = p_search and user_id = owner) then return -1; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 200 then return -1; end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    v_price := (r->>'price')::integer;
    select * into was from public.found_listings where search_id = p_search and url = r->>'url';
    if was.id is null then
      insert into public.found_listings (user_id, search_id, url, source, car, price, vin, prices)
      values (owner, p_search, r->>'url', r->>'source', r->'car', v_price, nullif(r->>'vin', ''),
              jsonb_build_array(jsonb_build_object('p', v_price, 'at', now())));
      added := added + 1;
    else
      update public.found_listings
         set car = r->'car', price = v_price, last_seen = now(), vin = coalesce(nullif(r->>'vin', ''), was.vin),
             prices = case when was.price is distinct from v_price
                           then (case when jsonb_array_length(was.prices) >= 40 then was.prices - 0 else was.prices end)
                                || jsonb_build_array(jsonb_build_object('p', v_price, 'at', now()))
                           else was.prices end
       where id = was.id;
    end if;
    was := null;
  end loop;

  if p_run = 'dealer' then
    update public.saved_searches set last_dealer_run = now() where id = p_search;
  elsif p_run = 'collector' then
    update public.saved_searches set last_collector_run = now() where id = p_search;
  end if;
  return added;
end;
$$;

revoke all on function public.collector_searches(text) from public, anon, authenticated;
revoke all on function public.collector_add(text, bigint, jsonb, text) from public, anon, authenticated;
grant execute on function public.collector_searches(text) to anon;
grant execute on function public.collector_add(text, bigint, jsonb, text) to anon;
