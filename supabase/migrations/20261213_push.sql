-- VinVerdict: notifications to the owner's phone through the installed VinVerdict app (Web Push), and the inbox that
-- keeps every one of them (Amogh 2026-12-13: "VinVerdict everywhere", step 1, in place of ntfy). Run once in the
-- Supabase SQL editor, after 20261209b_market_listings.sql. Safe to run again.
--
-- push_devices: each phone or browser that turned notifications on (its Web Push address and keys). The owner adds,
--   reads and removes their own, after the two-step login.
-- push_inbox: every note VinVerdict makes for the owner (a Strong candidate, a car for the 12 PM digest, ...), sent
--   or waiting (night notes wait for 7 AM, the digest for 12 PM). The owner reads them and marks them read.
-- The PC collector has no login, only its key's hash: through five functions it can add notes for the key's owner,
-- read the owner's devices (to send them), the notes that are due and how many are unread, and record what was sent.
-- Nothing else.

create table if not exists public.push_devices (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint   text not null unique check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  p256dh     text not null check (length(p256dh) between 40 and 200),
  auth       text not null check (length(auth) between 16 and 60),
  label      text not null default 'Phone' check (length(label) <= 60),
  tz         text not null default 'America/New_York' check (length(tz) <= 60),
  created_at timestamptz not null default now(),
  last_ok    timestamptz,
  fails      integer not null default 0
);
create index if not exists push_devices_user on public.push_devices (user_id);

alter table public.push_devices enable row level security;
drop policy if exists "push_devices: own rows" on public.push_devices;
create policy "push_devices: own rows" on public.push_devices
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
drop policy if exists "push_devices: two-step login" on public.push_devices;
create policy "push_devices: two-step login" on public.push_devices
  as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'aal') = 'aal2')
  with check ((select auth.jwt() ->> 'aal') = 'aal2');
revoke all on public.push_devices from anon;

create table if not exists public.push_inbox (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  kind       text not null check (kind in ('urgent', 'digest', 'fresh')),
  title      text not null check (length(title) between 1 and 120),
  lines      jsonb not null default '[]' check (jsonb_typeof(lines) = 'array' and pg_column_size(lines) <= 4000),
  url        text check (url is null or (url ~ '^https://' and length(url) <= 1000)),
  message    text check (message is null or length(message) <= 1500),
  car_key    text check (car_key is null or length(car_key) <= 300),
  created_at timestamptz not null default now(),
  due_at     timestamptz not null default now(),
  sent_at    timestamptz,
  read_at    timestamptz
);
create index if not exists push_inbox_user on public.push_inbox (user_id, created_at desc);
create index if not exists push_inbox_due on public.push_inbox (user_id, due_at) where sent_at is null;
-- Each car once per kind: a car already sent as urgent never comes again as urgent.
create unique index if not exists push_inbox_once on public.push_inbox (user_id, kind, car_key) where car_key is not null;

alter table public.push_inbox enable row level security;
drop policy if exists "push_inbox: read own" on public.push_inbox;
create policy "push_inbox: read own" on public.push_inbox
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "push_inbox: mark own" on public.push_inbox;
create policy "push_inbox: mark own" on public.push_inbox
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "push_inbox: delete own" on public.push_inbox;
create policy "push_inbox: delete own" on public.push_inbox
  for delete to authenticated using (user_id = (select auth.uid()));
drop policy if exists "push_inbox: two-step login" on public.push_inbox;
create policy "push_inbox: two-step login" on public.push_inbox
  as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'aal') = 'aal2')
  with check ((select auth.jwt() ->> 'aal') = 'aal2');
revoke all on public.push_inbox from anon;
-- The owner may only mark a note read: no other column changes, no new notes (those come through the functions).
revoke insert, update on public.push_inbox from authenticated;
grant update (read_at) on public.push_inbox to authenticated;

-- Notes for the key's owner: up to 40 a call, each checked; a car already noted for that kind is skipped.
-- Returns how many were added. The newest 300 notes are kept.
create or replace function public.collector_push_add(p_key_hash text, p_items jsonb)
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
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return 0; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or pg_column_size(p_items) > 120000 then return 0; end if;
  select user_id into owner from public.collector_keys where key_hash = p_key_hash;
  if owner is null then return 0; end if;
  for item in select value from jsonb_array_elements(p_items) limit 40 loop
    begin
      insert into public.push_inbox (user_id, kind, title, lines, url, message, car_key, due_at)
      values (
        owner,
        item ->> 'kind',
        item ->> 'title',
        coalesce(item -> 'lines', '[]'::jsonb),
        nullif(item ->> 'url', ''),
        nullif(item ->> 'message', ''),
        nullif(item ->> 'car_key', ''),
        greatest(now(), least(coalesce((item ->> 'due_at')::timestamptz, now()), now() + interval '2 days'))
      )
      on conflict do nothing;
      get diagnostics n = row_count;
      added := added + n;
    exception when others then
      -- One bad note (a check failed) never stops the rest.
      null;
    end;
  end loop;
  delete from public.push_inbox
    where user_id = owner and id not in (select id from public.push_inbox where user_id = owner order by created_at desc limit 300);
  return added;
end;
$$;

-- The owner's devices, to send them the due notes (newest first, at most 10).
create or replace function public.collector_push_devices(p_key_hash text)
returns table (id uuid, endpoint text, p256dh text, auth text, tz text)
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
    select d.id, d.endpoint, d.p256dh, d.auth, d.tz from public.push_devices d
    where d.user_id = owner order by d.created_at desc limit 10;
end;
$$;

-- The notes that are due and not sent yet, oldest first (at most 60).
create or replace function public.collector_push_due(p_key_hash text)
returns table (id bigint, kind text, title text, lines jsonb, url text, created_at timestamptz)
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
    select i.id, i.kind, i.title, i.lines, i.url, i.created_at from public.push_inbox i
    where i.user_id = owner and i.sent_at is null and i.due_at <= now()
    order by i.created_at limit 60;
end;
$$;

-- How many sent notes the owner hasn't opened yet (the number on the app's icon).
create or replace function public.collector_push_unread(p_key_hash text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return 0; end if;
  select k.user_id into owner from public.collector_keys k where k.key_hash = p_key_hash;
  if owner is null then return 0; end if;
  return (select count(*) from public.push_inbox i where i.user_id = owner and i.sent_at is not null and i.read_at is null);
end;
$$;

-- What was sent: the notes marked sent; each device's result (a device the push service says is gone is removed,
-- one that keeps failing is removed after 20 failures).
create or replace function public.collector_push_done(p_key_hash text, p_sent bigint[], p_ok uuid[], p_gone uuid[], p_failed uuid[])
returns void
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
  update public.push_inbox set sent_at = now() where user_id = owner and id = any (coalesce(p_sent, '{}')) and sent_at is null;
  update public.push_devices set last_ok = now(), fails = 0 where user_id = owner and id = any (coalesce(p_ok, '{}'));
  delete from public.push_devices where user_id = owner and id = any (coalesce(p_gone, '{}'));
  update public.push_devices set fails = fails + 1 where user_id = owner and id = any (coalesce(p_failed, '{}'));
  delete from public.push_devices where user_id = owner and fails >= 20;
end;
$$;

revoke all on function public.collector_push_add(text, jsonb) from public, anon, authenticated;
revoke all on function public.collector_push_devices(text) from public, anon, authenticated;
revoke all on function public.collector_push_due(text) from public, anon, authenticated;
revoke all on function public.collector_push_unread(text) from public, anon, authenticated;
revoke all on function public.collector_push_done(text, bigint[], uuid[], uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.collector_push_add(text, jsonb) to anon;
grant execute on function public.collector_push_devices(text) to anon;
grant execute on function public.collector_push_due(text) to anon;
grant execute on function public.collector_push_unread(text) to anon;
grant execute on function public.collector_push_done(text, bigint[], uuid[], uuid[], uuid[]) to anon;
