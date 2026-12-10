-- VinVerdict: the market table (Amogh 2026-12-09: "store all the data and feed to ML algorithms… strictly clean title
-- cars and no accidents"). Every Camry Hybrid and Accord Hybrid listing the PC collector reads, over budget or not, kept
-- as comparison data (never shown as a candidate): price, miles, year, trim, VIN, seller, place, the page's own facts
-- (title and accident words ride in `car`), first and last seen, and every price change. A listing that stops showing up
-- keeps its last price and dates ("last listed at $X after N days"). Clean-title labels are worked out when it's read
-- (lib/market/labels.ts), so a later finding re-labels old rows.
--
-- Run once in the Supabase SQL editor, after 20261209_collector_runs.sql. Safe to run again.

create table if not exists public.market_listings (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  url         text not null check (char_length(url) <= 1000),
  source      text not null check (char_length(source) <= 60),
  vin         text check (vin is null or vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  make        text check (char_length(make) <= 40),
  model       text check (char_length(model) <= 60),
  year        integer check (year is null or year between 1990 and 2100),
  price       integer not null check (price between 500 and 500000),
  miles       integer check (miles is null or miles between 0 and 1000000),
  car         jsonb not null check (pg_column_size(car) <= 20000),
  prices      jsonb not null default '[]'::jsonb check (pg_column_size(prices) <= 8000),
  first_seen  timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  unique (user_id, url)
);
create index if not exists market_listings_model on public.market_listings (user_id, make, model, year);
create index if not exists market_listings_vin on public.market_listings (user_id, vin);
create index if not exists market_listings_seen on public.market_listings (user_id, last_seen desc);

alter table public.market_listings enable row level security;
drop policy if exists "market_listings: own rows" on public.market_listings;
create policy "market_listings: own rows" on public.market_listings
  for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists "market_listings: two-step login" on public.market_listings;
create policy "market_listings: two-step login" on public.market_listings
  as restrictive for select to authenticated
  using ((select auth.jwt() ->> 'aal') = 'aal2');
revoke all on public.market_listings from anon;

-- The PC collector (its private key's hash only) adds or refreshes rows for the key's owner. Returns how many were new,
-- or -1 when the key or the rows aren't valid. At most 300 rows a call; at most 60,000 rows kept per owner.
create or replace function public.collector_add_market(p_key_hash text, p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner  uuid;
  r      jsonb;
  added  integer := 0;
  was    public.market_listings;
  v_price integer;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return -1; end if;
  select user_id into owner from public.collector_keys where key_hash = p_key_hash;
  if owner is null then return -1; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 300 then return -1; end if;

  for r in select * from jsonb_array_elements(p_rows) loop
   -- A row that breaks a rule (a bad VIN, a huge page) is skipped; the others are still kept.
   begin
    v_price := (r->>'price')::integer;
    if v_price is null or v_price < 500 or v_price > 500000 then continue; end if;
    select * into was from public.market_listings where user_id = owner and url = r->>'url';
    if was.id is null then
      insert into public.market_listings (user_id, url, source, vin, make, model, year, price, miles, car, prices)
      values (owner, r->>'url', r->>'source', nullif(r->>'vin', ''), r->>'make', r->>'model', (r->>'year')::integer, v_price,
              (r->>'miles')::integer, r->'car', jsonb_build_array(jsonb_build_object('p', v_price, 'at', now())));
      added := added + 1;
    else
      update public.market_listings
         set car = r->'car', price = v_price, last_seen = now(), vin = coalesce(nullif(r->>'vin', ''), was.vin),
             miles = coalesce((r->>'miles')::integer, was.miles),
             prices = case when was.price is distinct from v_price
                           then (case when jsonb_array_length(was.prices) >= 40 then was.prices - 0 else was.prices end)
                                || jsonb_build_array(jsonb_build_object('p', v_price, 'at', now()))
                           else was.prices end
       where id = was.id;
    end if;
   exception when others then
    null;
   end;
    was := null;
  end loop;

  -- Keep the newest 60,000 per owner.
  delete from public.market_listings
   where user_id = owner and id in (
     select id from public.market_listings where user_id = owner order by last_seen desc offset 60000);
  return added;
end;
$$;

revoke all on function public.collector_add_market(text, jsonb) from public, anon, authenticated;
grant execute on function public.collector_add_market(text, jsonb) to anon;
