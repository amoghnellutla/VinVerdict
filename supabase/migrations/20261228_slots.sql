-- VinVerdict: one coordinator per search slot, across his PC and a cloud machine (2026-12-28). Run once in the Supabase
-- SQL editor, after 20261226_collector_reads.sql. Safe to run again. Until it's run the site says the slots aren't set
-- up, the PC works alone exactly as before, and the cloud run does nothing.
--
-- Four times a day (0, 6, 12 and 18 UTC) the nationwide search has one slot. Whoever claims it gets a token from a
-- sequence that only goes up, and a lease it renews while it works. A claim after a lost lease gets a higher token, and
-- from then on anything sent with the older one is refused (profile_add, profile_add_run), so a machine that wakes up
-- late can't write over newer work. The owner reads his own slots with a two-step login; the collector's key reaches them
-- only through the functions below, each only for that key's own owner.

create sequence if not exists public.profile_slot_tokens;
revoke all on sequence public.profile_slot_tokens from public, anon, authenticated;

create table if not exists public.profile_slots (
  user_id     uuid not null references auth.users (id) on delete cascade,
  profile     text not null check (profile ~ '^[a-z0-9-]{1,40}$'),
  slot        timestamptz not null,
  worker      text not null check (worker in ('pc', 'cloud')),
  token       bigint not null,
  -- partial: a cloud machine did what it can without a browser. The PC may still claim it and do the rest.
  state       text not null check (state in ('running', 'partial', 'done')),
  lease_until timestamptz not null,
  -- How far the work was when it was last confirmed: cursors, areas and counts, never listings.
  watermark   jsonb not null default '{}'::jsonb check (jsonb_typeof(watermark) = 'object' and pg_column_size(watermark) <= 20000),
  claimed_at  timestamptz not null default now(),
  finished_at timestamptz,
  primary key (user_id, profile, slot)
);
create index if not exists profile_slots_token on public.profile_slots (user_id, profile, token desc);

alter table public.profile_slots enable row level security;
drop policy if exists "profile_slots: own rows" on public.profile_slots;
create policy "profile_slots: own rows" on public.profile_slots
  for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists "profile_slots: two-step login" on public.profile_slots;
create policy "profile_slots: two-step login" on public.profile_slots
  as restrictive for select to authenticated
  using ((select auth.jwt() ->> 'aal') = 'aal2');
revoke all on public.profile_slots from anon;
revoke insert, update, delete, truncate on public.profile_slots from authenticated;

-- Used by the functions below only (nobody may call them): the key's owner, and whether a token is the newest one, on a
-- slot still being worked on. The caller holds the lock (profile_lock), so nothing can change in between.
create or replace function public.profile_key_owner(p_key_hash text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select user_id from public.collector_keys where p_key_hash ~ '^[0-9a-f]{64}$' and key_hash = p_key_hash;
$$;

create or replace function public.profile_lock(p_owner uuid, p_profile text)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_owner::text || '|' || p_profile, 0));
$$;

create or replace function public.profile_token_ok(p_owner uuid, p_profile text, p_token bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select s.token = p_token and s.state = 'running' from public.profile_slots s
    where s.user_id = p_owner and s.profile = p_profile order by s.token desc limit 1), false);
$$;

-- Claims a slot. Refused while another machine's lease is live (but the PC, which can do the whole job, takes over from
-- the cloud), once it's done, and for a slot older than the newest one claimed. p_token: the token this very machine
-- held before it stopped, which lets it carry on at once instead of waiting for its own lease to end.
create or replace function public.profile_slot_claim(p_key_hash text, p_profile text, p_slot timestamptz, p_worker text, p_lease integer, p_token bigint default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid := public.profile_key_owner(p_key_hash);
  was   public.profile_slots;
  prev  public.profile_slots;
  t     bigint;
begin
  if owner is null then return jsonb_build_object('ok', false, 'why', 'key'); end if;
  if p_profile is null or p_profile !~ '^[a-z0-9-]{1,40}$' or p_worker is null or p_worker not in ('pc', 'cloud')
     or p_lease is null or p_lease < 60 or p_lease > 3600
     or p_slot is null or p_slot > now() + interval '5 minutes' or p_slot < now() - interval '1 day'
     or extract(epoch from p_slot)::bigint % 21600 <> 0 then
    return jsonb_build_object('ok', false, 'why', 'bad');
  end if;
  perform public.profile_lock(owner, p_profile);
  select * into prev from public.profile_slots s where s.user_id = owner and s.profile = p_profile and s.state <> 'running' and s.slot < p_slot order by s.slot desc limit 1;
  select * into was from public.profile_slots s where s.user_id = owner and s.profile = p_profile and s.slot = p_slot;
  if exists (select 1 from public.profile_slots s where s.user_id = owner and s.profile = p_profile and s.slot > p_slot) then
    return jsonb_build_object('ok', false, 'why', 'newer');
  end if;
  if was.token is not null then
    if was.state = 'done' then return jsonb_build_object('ok', false, 'why', 'done', 'worker', was.worker); end if;
    if was.state = 'partial' and p_worker = 'cloud' then return jsonb_build_object('ok', false, 'why', 'partial', 'worker', was.worker); end if;
    if was.state = 'running' and was.lease_until > now() and was.token is distinct from p_token and not (p_worker = 'pc' and was.worker = 'cloud') then
      return jsonb_build_object('ok', false, 'why', 'busy', 'worker', was.worker, 'until', was.lease_until);
    end if;
  end if;
  t := nextval('public.profile_slot_tokens');
  insert into public.profile_slots as s (user_id, profile, slot, worker, token, state, lease_until)
    values (owner, p_profile, p_slot, p_worker, t, 'running', now() + make_interval(secs => p_lease))
    on conflict (user_id, profile, slot) do update
      set worker = excluded.worker, token = excluded.token, state = 'running', lease_until = excluded.lease_until, claimed_at = now(), finished_at = null;
  delete from public.profile_slots s where s.user_id = owner and s.profile = p_profile and s.slot < now() - interval '60 days';
  return jsonb_build_object('ok', true, 'token', t, 'watermark', coalesce(was.watermark, '{}'::jsonb), 'last',
    case when prev.token is null then null else jsonb_build_object('slot', prev.slot, 'worker', prev.worker, 'state', prev.state, 'watermark', prev.watermark) end);
end;
$$;

-- Keeps the lease, with how far the work is. False: this token isn't the newest any more, so stop.
create or replace function public.profile_slot_renew(p_key_hash text, p_profile text, p_token bigint, p_lease integer, p_watermark jsonb default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid := public.profile_key_owner(p_key_hash);
begin
  if owner is null or p_lease is null or p_lease < 60 or p_lease > 3600 then return false; end if;
  if p_watermark is not null and (jsonb_typeof(p_watermark) <> 'object' or pg_column_size(p_watermark) > 20000) then return false; end if;
  perform public.profile_lock(owner, p_profile);
  if not public.profile_token_ok(owner, p_profile, p_token) then return false; end if;
  update public.profile_slots set lease_until = now() + make_interval(secs => p_lease), watermark = coalesce(p_watermark, watermark)
    where user_id = owner and profile = p_profile and token = p_token;
  return true;
end;
$$;

-- Ends the slot. A cloud machine's is always "partial": it can't read the sites that need a browser.
create or replace function public.profile_slot_finish(p_key_hash text, p_profile text, p_token bigint, p_done boolean, p_watermark jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid := public.profile_key_owner(p_key_hash);
begin
  if owner is null or p_watermark is null or jsonb_typeof(p_watermark) <> 'object' or pg_column_size(p_watermark) > 20000 then return false; end if;
  perform public.profile_lock(owner, p_profile);
  if not public.profile_token_ok(owner, p_profile, p_token) then return false; end if;
  update public.profile_slots set state = case when coalesce(p_done, false) and worker = 'pc' then 'done' else 'partial' end,
      watermark = p_watermark, lease_until = now(), finished_at = now()
    where user_id = owner and profile = p_profile and token = p_token;
  return true;
end;
$$;

-- The last slots, newest first (at most 40): who had each one, and how far it got.
create or replace function public.profile_slot_list(p_key_hash text, p_profile text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.slot desc), '[]'::jsonb) from (
    select s.slot, s.worker, s.state, s.lease_until, s.claimed_at, s.finished_at, s.watermark from public.profile_slots s
    where s.user_id = public.profile_key_owner(p_key_hash) and s.profile = p_profile order by s.slot desc limit 40) x;
$$;

-- collector_add and collector_add_run for a slot's worker: the token is checked and the rows written in one transaction.
-- -2 / false: the token isn't the newest, and nothing was written.
create or replace function public.profile_add(p_key_hash text, p_profile text, p_token bigint, p_search bigint, p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid := public.profile_key_owner(p_key_hash);
begin
  if owner is null then return -1; end if;
  perform public.profile_lock(owner, p_profile);
  if not public.profile_token_ok(owner, p_profile, p_token) then return -2; end if;
  return public.collector_add(p_key_hash, p_search, p_rows, 'collector');
end;
$$;

create or replace function public.profile_add_run(p_key_hash text, p_profile text, p_token bigint, p_report jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid := public.profile_key_owner(p_key_hash);
begin
  if owner is null then return false; end if;
  perform public.profile_lock(owner, p_profile);
  if not public.profile_token_ok(owner, p_profile, p_token) then return false; end if;
  perform public.collector_add_run(p_key_hash, p_report);
  return true;
end;
$$;

-- What's saved for these very links (one page's cards), so a card never writes over what an opened page said, without
-- reading a search of thousands of cars for every page.
create or replace function public.collector_found_urls(p_key_hash text, p_search bigint, p_urls jsonb)
returns setof public.found_listings
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  owner uuid := public.profile_key_owner(p_key_hash);
begin
  if owner is null or p_urls is null or jsonb_typeof(p_urls) <> 'array' or jsonb_array_length(p_urls) > 200 then return; end if;
  return query select f.* from public.found_listings f
    where f.search_id = p_search and f.user_id = owner and f.url in (select jsonb_array_elements_text(p_urls));
end;
$$;

revoke all on function public.profile_key_owner(text) from public, anon, authenticated;
revoke all on function public.profile_lock(uuid, text) from public, anon, authenticated;
revoke all on function public.profile_token_ok(uuid, text, bigint) from public, anon, authenticated;
revoke all on function public.profile_slot_claim(text, text, timestamptz, text, integer, bigint) from public, anon, authenticated;
revoke all on function public.profile_slot_renew(text, text, bigint, integer, jsonb) from public, anon, authenticated;
revoke all on function public.profile_slot_finish(text, text, bigint, boolean, jsonb) from public, anon, authenticated;
revoke all on function public.profile_slot_list(text, text) from public, anon, authenticated;
revoke all on function public.profile_add(text, text, bigint, bigint, jsonb) from public, anon, authenticated;
revoke all on function public.profile_add_run(text, text, bigint, jsonb) from public, anon, authenticated;
revoke all on function public.collector_found_urls(text, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.profile_slot_claim(text, text, timestamptz, text, integer, bigint) to anon;
grant execute on function public.profile_slot_renew(text, text, bigint, integer, jsonb) to anon;
grant execute on function public.profile_slot_finish(text, text, bigint, boolean, jsonb) to anon;
grant execute on function public.profile_slot_list(text, text) to anon;
grant execute on function public.profile_add(text, text, bigint, bigint, jsonb) to anon;
grant execute on function public.profile_add_run(text, text, bigint, jsonb) to anon;
grant execute on function public.collector_found_urls(text, bigint, jsonb) to anon;
