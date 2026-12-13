-- VinVerdict: the PC agent (agent/, Go) and the phone. The phone asks the PC to run a search now, snooze or skip the
-- next run, or turn the Craigslist fast lane on or off; the PC says it's on, whether a run is going and when the next
-- one is (Amogh 2026-12-13: "VinVerdict everywhere", step 2). Run once in the Supabase SQL editor, after
-- 20261213_push.sql. Safe to run again.
--
-- agent_status: one row per owner, what the PC last said (written only by agent_beat).
-- agent_commands: what the owner asked the PC to do, and its answer. The owner adds and reads his own, after the
--   two-step login; only the PC (through agent_beat / agent_done, by its collector key's hash) takes and answers them.
-- The PC has no login. It calls these two functions directly on Supabase with the public key and its collector key's
-- hash, every 20 seconds while it's on: nothing goes through Vercel, so the free plan's limits there aren't touched.

create table if not exists public.agent_status (
  user_id  uuid primary key references auth.users (id) on delete cascade,
  seen_at  timestamptz not null default now(),
  status   jsonb not null default '{}' check (jsonb_typeof(status) = 'object' and pg_column_size(status) <= 4000)
);

alter table public.agent_status enable row level security;
drop policy if exists "agent_status: read own" on public.agent_status;
create policy "agent_status: read own" on public.agent_status
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "agent_status: two-step login" on public.agent_status;
create policy "agent_status: two-step login" on public.agent_status
  as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'aal') = 'aal2');
revoke all on public.agent_status from anon;
revoke insert, update, delete on public.agent_status from authenticated;

create table if not exists public.agent_commands (
  id          bigint generated always as identity primary key,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind        text not null check (kind in ('run', 'snooze', 'skip', 'resume', 'fast-on', 'fast-off', 'read')),
  arg         text check (arg is null or length(arg) <= 1000),
  created_at  timestamptz not null default now(),
  taken_at    timestamptz,
  done_at     timestamptz,
  ok          boolean,
  result      text check (result is null or length(result) <= 300)
);
create index if not exists agent_commands_user on public.agent_commands (user_id, created_at desc);
create index if not exists agent_commands_open on public.agent_commands (user_id, created_at) where taken_at is null;

alter table public.agent_commands enable row level security;
drop policy if exists "agent_commands: read own" on public.agent_commands;
create policy "agent_commands: read own" on public.agent_commands
  for select to authenticated using (user_id = (select auth.uid()));
-- A new command is only ever a question: not taken, not answered.
drop policy if exists "agent_commands: ask own" on public.agent_commands;
create policy "agent_commands: ask own" on public.agent_commands
  for insert to authenticated
  with check (user_id = (select auth.uid()) and taken_at is null and done_at is null and ok is null and result is null);
drop policy if exists "agent_commands: delete own" on public.agent_commands;
create policy "agent_commands: delete own" on public.agent_commands
  for delete to authenticated using (user_id = (select auth.uid()));
drop policy if exists "agent_commands: two-step login" on public.agent_commands;
create policy "agent_commands: two-step login" on public.agent_commands
  as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'aal') = 'aal2')
  with check ((select auth.jwt() ->> 'aal') = 'aal2');
revoke all on public.agent_commands from anon;
revoke update on public.agent_commands from authenticated;

-- At most 30 commands in 10 minutes per owner (a stuck button can't flood the PC).
create or replace function public.agent_commands_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.agent_commands c where c.user_id = new.user_id and c.created_at > now() - interval '10 minutes') >= 30 then
    raise exception 'Too many requests to the PC for now.';
  end if;
  return new;
end;
$$;
drop trigger if exists agent_commands_limit on public.agent_commands;
create trigger agent_commands_limit before insert on public.agent_commands
  for each row execute function public.agent_commands_limit();
revoke all on function public.agent_commands_limit() from public, anon, authenticated;

-- The PC's heartbeat: saves what it says, and hands it the owner's new commands (at most 5, oldest first), marked
-- taken. A command the PC didn't pick up within 15 minutes (it was off or asleep) is answered "expired" instead, so a
-- "run now" from yesterday never starts a run today. The newest 100 commands are kept.
create or replace function public.agent_beat(p_key_hash text, p_status jsonb)
returns table (id bigint, kind text, arg text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return; end if;
  if p_status is null or jsonb_typeof(p_status) <> 'object' or pg_column_size(p_status) > 4000 then return; end if;
  select k.user_id into owner from public.collector_keys k where k.key_hash = p_key_hash;
  if owner is null then return; end if;
  insert into public.agent_status (user_id, seen_at, status) values (owner, now(), p_status)
    on conflict (user_id) do update set seen_at = now(), status = excluded.status;
  update public.agent_commands c set taken_at = now(), done_at = now(), ok = false, result = 'Expired: the PC was off or asleep when you asked.'
    where c.user_id = owner and c.taken_at is null and c.created_at < now() - interval '15 minutes';
  delete from public.agent_commands c
    where c.user_id = owner and c.id not in (select x.id from public.agent_commands x where x.user_id = owner order by x.created_at desc limit 100);
  return query
    with picked as (
      select c.id from public.agent_commands c
      where c.user_id = owner and c.taken_at is null
      order by c.created_at limit 5
      for update skip locked
    )
    update public.agent_commands c set taken_at = now()
    from picked where c.id = picked.id
    returning c.id, c.kind, c.arg;
end;
$$;

-- The PC's answer to one command.
create or replace function public.agent_done(p_key_hash text, p_id bigint, p_ok boolean, p_result text)
returns void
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
  update public.agent_commands c set done_at = now(), ok = coalesce(p_ok, false), result = left(coalesce(p_result, ''), 300)
    where c.user_id = owner and c.id = p_id and c.done_at is null;
end;
$$;

revoke all on function public.agent_beat(text, jsonb) from public, anon, authenticated;
revoke all on function public.agent_done(text, bigint, boolean, text) from public, anon, authenticated;
grant execute on function public.agent_beat(text, jsonb) to anon;
grant execute on function public.agent_done(text, bigint, boolean, text) to anon;
