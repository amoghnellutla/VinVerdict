-- VinVerdict: the price model (plan step 5, "price truth"). tools/train_price.py, on the owner's PC, trains a
-- gradient-boosted model each week on the owner's market table (clean-labelled asking prices) and keeps it here only
-- when it beats the current one on cars neither saw. The site reads the newest one with the owner's own session.
--
-- Run once in the Supabase SQL editor, after 20261209b_market_listings.sql. Safe to run again.

create table if not exists public.price_models (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  model       jsonb not null check (pg_column_size(model) <= 3000000),
  created_at  timestamptz not null default now()
);
create index if not exists price_models_newest on public.price_models (user_id, created_at desc);

alter table public.price_models enable row level security;
drop policy if exists "price_models: own rows" on public.price_models;
create policy "price_models: own rows" on public.price_models
  for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists "price_models: two-step login" on public.price_models;
create policy "price_models: two-step login" on public.price_models
  as restrictive for select to authenticated
  using ((select auth.jwt() ->> 'aal') = 'aal2');
revoke all on public.price_models from anon;
revoke insert, update, delete on public.price_models from authenticated;

-- The trainer's rows: the key owner's market listings seen in the last 180 days, 1,000 at a time after `p_after`,
-- with only the facts the model and the clean label read. Null when the key isn't valid.
create or replace function public.collector_market_rows(p_key_hash text, p_after bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select user_id into owner from public.collector_keys where key_hash = p_key_hash;
  if owner is null then return null; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', m.id, 'url', m.url, 'vin', m.vin, 'make', m.make, 'model', m.model, 'year', m.year, 'price', m.price,
      'miles', m.miles, 'first_seen', m.first_seen, 'last_seen', m.last_seen,
      'car', jsonb_build_object('cleanTitle', m.car->'cleanTitle', 'accident', m.car->'accident', 'adText', m.car->'adText',
                                'trim', m.car->'trim', 'seller', m.car->'seller', 'state', m.car->'state', 'hybrid', m.car->'hybrid')
    ) order by m.id)
    from (
      select * from public.market_listings
       where user_id = owner and id > coalesce(p_after, 0) and last_seen > now() - interval '180 days'
       order by id
       limit 1000
    ) m
  ), '[]'::jsonb);
end;
$$;

-- The current model (for the trainer to beat), or null.
create or replace function public.collector_model(p_key_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select user_id into owner from public.collector_keys where key_hash = p_key_hash;
  if owner is null then return null; end if;
  return (select model from public.price_models where user_id = owner order by created_at desc limit 1);
end;
$$;

-- Keeps a new model (checked by the app first). Returns its id, or -1 when the key isn't valid. The 6 newest are kept.
create or replace function public.collector_put_model(p_key_hash text, p_model jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner  uuid;
  new_id bigint;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return -1; end if;
  select user_id into owner from public.collector_keys where key_hash = p_key_hash;
  if owner is null then return -1; end if;
  if jsonb_typeof(p_model) <> 'object' then return -1; end if;
  insert into public.price_models (user_id, model) values (owner, p_model) returning id into new_id;
  delete from public.price_models
   where user_id = owner
     and id not in (select id from public.price_models where user_id = owner order by created_at desc limit 6);
  return new_id;
end;
$$;

revoke all on function public.collector_market_rows(text, bigint) from public;
revoke all on function public.collector_model(text) from public;
revoke all on function public.collector_put_model(text, jsonb) from public;
grant execute on function public.collector_market_rows(text, bigint) to anon, authenticated;
grant execute on function public.collector_model(text) to anon, authenticated;
grant execute on function public.collector_put_model(text, jsonb) to anon, authenticated;
