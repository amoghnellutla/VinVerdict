-- VinVerdict: Auto search runs by itself, and the free-quota meter counts every login (run once, after
-- 20261206b_search_market.sql; safe to run again).
--
-- 1. api_usage_total(): this month's MarketCheck / Auto.dev calls summed over EVERY login. One API key serves the
--    owner and the test account, so the "stop before 95% of the free quota" check must see the total, not one login's
--    share. Counts only: nothing else is readable through it.
-- 2. The PC collector (no browser login, its private key's hash only) can now also: add to the key owner's usage meter
--    when it runs the daily dealer search, read what one of the owner's searches has found (to say "2 new good deals"
--    rather than "new listings"), and save a search's national price picture.

create or replace function public.api_usage_total()
returns table (provider text, calls bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select u.provider, sum(u.calls)::bigint
  from public.api_usage u
  where u.month = to_char(now() at time zone 'utc', 'YYYY-MM')
  group by u.provider;
$$;

create or replace function public.collector_add_usage(p_key_hash text, p_provider text, p_calls integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return; end if;
  if p_provider not in ('marketcheck', 'autodev') or p_calls is null or p_calls < 1 or p_calls > 20 then return; end if;
  select user_id into owner from public.collector_keys where key_hash = p_key_hash;
  if owner is null then return; end if;
  insert into public.api_usage (user_id, month, provider, calls)
  values (owner, to_char(now() at time zone 'utc', 'YYYY-MM'), p_provider, p_calls)
  on conflict (user_id, month, provider) do update set calls = public.api_usage.calls + excluded.calls;
end;
$$;

create or replace function public.collector_found(p_key_hash text, p_search bigint)
returns setof public.found_listings
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  owner uuid;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return; end if;
  select user_id into owner from public.collector_keys where key_hash = p_key_hash;
  if owner is null then return; end if;
  return query select * from public.found_listings
    where search_id = p_search and user_id = owner and last_seen >= now() - interval '21 days'
    order by price limit 500;
end;
$$;

create or replace function public.collector_set_market(p_key_hash text, p_search bigint, p_market jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return; end if;
  if jsonb_typeof(p_market) <> 'object' or pg_column_size(p_market) > 2000 then return; end if;
  select user_id into owner from public.collector_keys where key_hash = p_key_hash;
  if owner is null then return; end if;
  update public.saved_searches set market = p_market where id = p_search and user_id = owner;
end;
$$;

revoke all on function public.api_usage_total() from public, anon, authenticated;
revoke all on function public.collector_add_usage(text, text, integer) from public, anon, authenticated;
revoke all on function public.collector_found(text, bigint) from public, anon, authenticated;
revoke all on function public.collector_set_market(text, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.api_usage_total() to anon, authenticated;
grant execute on function public.collector_add_usage(text, text, integer) to anon;
grant execute on function public.collector_found(text, bigint) to anon;
grant execute on function public.collector_set_market(text, bigint, jsonb) to anon;

-- 3. Demo visitors' live price checks this month (a count, nothing else) for the collector's quota check, which has no
--    login: without it, the "stop before 95%" check would miss up to 190 MarketCheck calls a month.
grant execute on function public.guest_month_usage() to anon;
