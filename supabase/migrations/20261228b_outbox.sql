-- VinVerdict: what the nationwide sedan search told the owner about each offer, so one state of one offer is told once,
-- and bad news that comes later gets exactly one correction. Run once in the Supabase SQL editor, after 20261213_push.sql
-- (and 20261215_share.sql). Safe to run again. Until it's run, that search sends nothing to a phone (its board still
-- shows everything); every other note works as before.
--
-- push_outbox: one row for each offer (a VIN and its seller) and state (price, passed or promising, what's against it).
--   The row and its note in push_inbox are written together or not at all. `sending_at` is set right before the note is
--   handed to a phone, so a crash in between still counts as told. A note closed unsent leaves it empty: never told.
-- The PC collector has no login, only its key's hash: through three functions it can add notes for the key's owner, say
-- which are being sent, and read which were told. Nothing else.
-- One more function reads the owner's other listings of the same cars, so a note knows the bad news the board knows.
-- It also makes collector_rules (20261226_collector_reads.sql) answer with what he entered for a patient buy, so a phone
-- note works out a car's cost as his own page does.

create table if not exists public.push_outbox (
  user_id    uuid not null references auth.users (id) on delete cascade,
  offer      text not null check (length(offer) between 1 and 160),
  state      text not null check (length(state) between 1 and 300),
  kind       text not null check (kind in ('lead', 'best', 'fix')),
  price      integer check (price between 1 and 10000000),
  url        text check (url is null or (url ~ '^https://' and length(url) <= 1000)),
  inbox_id   bigint references public.push_inbox (id) on delete set null,
  created_at timestamptz not null default now(),
  sending_at timestamptz,
  primary key (user_id, offer, state)
);
create index if not exists push_outbox_told on public.push_outbox (user_id, sending_at desc) where sending_at is not null;
create index if not exists push_outbox_inbox on public.push_outbox (inbox_id) where inbox_id is not null;

alter table public.push_outbox enable row level security;
drop policy if exists "push_outbox: read own" on public.push_outbox;
create policy "push_outbox: read own" on public.push_outbox
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "push_outbox: two-step login" on public.push_outbox;
create policy "push_outbox: two-step login" on public.push_outbox
  as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'aal') = 'aal2')
  with check ((select auth.jwt() ->> 'aal') = 'aal2');
-- The owner reads it; only the functions below write it.
revoke all on public.push_outbox from anon, authenticated;
grant select on public.push_outbox to authenticated;

-- Notes for the key's owner, up to 40 a call: each one's row and its inbox note, or neither. A state already told, or
-- still waiting to go, is skipped; one whose note was closed unsent may be queued again. `quiet`: the row alone, counted
-- as told (another offer of the same VIN whose correction goes in one note). Returns how many notes were added.
create or replace function public.collector_outbox_add(p_key_hash text, p_items jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
  item jsonb;
  added integer := 0;
  n integer;
  note bigint;
  quiet boolean;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return 0; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or pg_column_size(p_items) > 120000 then return 0; end if;
  select user_id into owner from public.collector_keys where key_hash = p_key_hash;
  if owner is null then return 0; end if;
  -- One call at a time for an owner: two runs at once can't both find a state free.
  perform pg_advisory_xact_lock(20261228, hashtext(owner::text));
  for item in select value from jsonb_array_elements(p_items) limit 40 loop
    begin
      quiet := coalesce((item ->> 'quiet')::boolean, false);
      insert into public.push_outbox (user_id, offer, state, kind, price, url, sending_at)
      values (owner, item ->> 'offer', item ->> 'state', item ->> 'kind', (item ->> 'price')::integer, nullif(item ->> 'url', ''), case when quiet then now() end)
      on conflict do nothing;
      get diagnostics n = row_count;
      if n = 0 and not quiet then
        update public.push_outbox o set created_at = now(), inbox_id = null
          where o.user_id = owner and o.offer = item ->> 'offer' and o.state = item ->> 'state' and o.sending_at is null
            and not exists (select 1 from public.push_inbox i where i.id = o.inbox_id and i.sent_at is null);
        get diagnostics n = row_count;
      end if;
      if n = 1 and not quiet then
        insert into public.push_inbox (user_id, kind, title, lines, url, message, due_at)
        values (
          owner, 'urgent', item ->> 'title', coalesce(item -> 'lines', '[]'::jsonb), nullif(item ->> 'url', ''), nullif(item ->> 'message', ''),
          greatest(now(), least(coalesce((item ->> 'due_at')::timestamptz, now()), now() + interval '2 days'))
        )
        returning id into note;
        update public.push_outbox set inbox_id = note where user_id = owner and offer = item ->> 'offer' and state = item ->> 'state';
        added := added + 1;
      end if;
    exception when others then
      -- One bad note (a check failed) never stops the rest, and leaves neither row.
      null;
    end;
  end loop;
  delete from public.push_inbox
    where user_id = owner and id not in (select id from public.push_inbox where user_id = owner order by created_at desc limit 300);
  delete from public.push_outbox where user_id = owner and created_at < now() - interval '180 days';
  return added;
end;
$$;

-- These notes are about to be handed to his phone (p_sending), or no device took them: that takes the telling back, but
-- never for a note another run has sent since. Returns true when it's on record.
create or replace function public.collector_outbox_mark(p_key_hash text, p_ids bigint[], p_sending boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return false; end if;
  if p_ids is null or p_sending is null or cardinality(p_ids) > 100 then return false; end if;
  select user_id into owner from public.collector_keys where key_hash = p_key_hash;
  if owner is null then return false; end if;
  update public.push_outbox set sending_at = case when p_sending then coalesce(sending_at, now()) end
    where user_id = owner and inbox_id = any (p_ids)
      and (p_sending or exists (select 1 from public.push_inbox i where i.id = inbox_id and i.user_id = owner and i.sent_at is null));
  return true;
end;
$$;

-- What was told, newest first (at most 400).
create or replace function public.collector_outbox_told(p_key_hash text)
returns table (offer text, state text, kind text, price integer, url text, told_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return; end if;
  select k.user_id into owner from public.collector_keys k where k.key_hash = p_key_hash;
  if owner is null then return; end if;
  return query
    select o.offer, o.state, o.kind, o.price, o.url, o.sending_at from public.push_outbox o
    where o.user_id = owner and o.sending_at is not null
    order by o.sending_at desc, o.created_at desc limit 400;
end;
$$;

-- The owner's saved rules, and his own costs for a patient buy (Settings). Only these two leave the account record: no
-- email, no name, and not how much cash he has (its most to spend and what to keep). `known` is false for a key that isn't valid.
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
  patient jsonb;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return jsonb_build_object('known', false); end if;
  select user_id into owner from public.collector_keys where key_hash = p_key_hash;
  if owner is null then return jsonb_build_object('known', false); end if;
  select u.raw_user_meta_data -> 'vv_rules', u.raw_user_meta_data -> 'vv_patient' into saved, patient from auth.users u where u.id = owner;
  return jsonb_build_object('known', true, 'rules', saved, 'patient', case when jsonb_typeof(patient) = 'object' then patient - 'maxHome' - 'reserve' end);
end;
$$;

-- The owner's other listings of the cars his active searches show now: in a search he paused, or not seen for 21 days.
-- The board reads them for bad news about a car; without this a phone note could recommend a car the board excludes.
create or replace function public.collector_found_twins(p_key_hash text)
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
  return query
    with shown as (
      select f.id, f.vin from public.found_listings f join public.saved_searches s on s.id = f.search_id
      where f.user_id = owner and s.active and f.last_seen >= now() - interval '21 days' and f.vin is not null
    )
    select o.* from public.found_listings o
    where o.user_id = owner and o.vin in (select vin from shown) and not exists (select 1 from shown where shown.id = o.id)
    order by o.last_seen desc limit 1000;
end;
$$;

revoke all on function public.collector_found_twins(text) from public, anon, authenticated;
grant execute on function public.collector_found_twins(text) to anon;
revoke all on function public.collector_rules(text) from public, anon, authenticated;
grant execute on function public.collector_rules(text) to anon;
revoke all on function public.collector_outbox_add(text, jsonb) from public, anon, authenticated;
revoke all on function public.collector_outbox_mark(text, bigint[], boolean) from public, anon, authenticated;
revoke all on function public.collector_outbox_told(text) from public, anon, authenticated;
grant execute on function public.collector_outbox_add(text, jsonb) to anon;
grant execute on function public.collector_outbox_mark(text, bigint[], boolean) to anon;
grant execute on function public.collector_outbox_told(text) to anon;
