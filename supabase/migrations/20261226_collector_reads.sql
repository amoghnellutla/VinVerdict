-- Two read-only functions for the PC collector (2026-12-26, "verify before showing"). Run once in the Supabase SQL editor.
-- Until then the site still works, and is stricter: a search with 500 or more saved cars can't back a phone note, so notes
-- that recommend a car wait, and deep checks are judged by the strictest rules (clean title, no accidents).
--
-- Both only read. Both need a valid collector key (its SHA-256, 64 hex characters) and only ever answer about that key's owner.

-- The rest of a search's saved cars, 1,000 at a time in id order. `collector_found` stops at the 500 cheapest, so bad news
-- about the same VIN on a dearer listing could be missed.
create or replace function public.collector_found_page(p_key_hash text, p_search bigint, p_after bigint)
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
    where search_id = p_search and user_id = owner and id > coalesce(p_after, 0) and last_seen >= now() - interval '21 days'
    order by id limit 1000;
end;
$$;

-- The owner's saved rules (Settings, My rules), so the collector judges a car as the page does. Only the rules leave the
-- account record: no email, no name. `known` is false for a key that isn't valid.
create or replace function public.collector_rules(p_key_hash text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  owner uuid;
  saved jsonb;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return jsonb_build_object('known', false); end if;
  select user_id into owner from public.collector_keys where key_hash = p_key_hash;
  if owner is null then return jsonb_build_object('known', false); end if;
  select u.raw_user_meta_data -> 'vv_rules' into saved from auth.users u where u.id = owner;
  return jsonb_build_object('known', true, 'rules', saved);
end;
$$;

revoke all on function public.collector_found_page(text, bigint, bigint) from public, anon, authenticated;
revoke all on function public.collector_rules(text) from public, anon, authenticated;
grant execute on function public.collector_found_page(text, bigint, bigint) to anon;
grant execute on function public.collector_rules(text) to anon;
