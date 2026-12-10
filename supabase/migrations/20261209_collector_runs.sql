-- VinVerdict: the PC collector's run reports on the website (Amogh 2026-12-09: "needs to be automated and easily shown
-- to me automatically"): each run's pages searched (linked, with listings read / fit / new) and the listings that fit,
-- shown on the Auto search page. Run once in the Supabase SQL editor, after 20261206e_web_research.sql. Safe to run again.
--
-- The collector has no browser login, only its private key's hash: it can add a run (collector_add_run) for the key's
-- owner and nothing else. The owner reads their own runs (row-level security, two-step login). The 20 newest are kept.

create table if not exists public.collector_runs (
  id       bigint generated always as identity primary key,
  user_id  uuid not null references auth.users (id) on delete cascade,
  ran_at   timestamptz not null default now(),
  report   jsonb not null check (pg_column_size(report) <= 200000)
);
create index if not exists collector_runs_user on public.collector_runs (user_id, ran_at desc);

alter table public.collector_runs enable row level security;
drop policy if exists "collector_runs: own rows" on public.collector_runs;
create policy "collector_runs: own rows" on public.collector_runs
  for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists "collector_runs: two-step login" on public.collector_runs;
create policy "collector_runs: two-step login" on public.collector_runs
  as restrictive for select to authenticated
  using ((select auth.jwt() ->> 'aal') = 'aal2');
revoke all on public.collector_runs from anon;

create or replace function public.collector_add_run(p_key_hash text, p_report jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return; end if;
  if p_report is null or jsonb_typeof(p_report) <> 'object' or pg_column_size(p_report) > 200000 then return; end if;
  select user_id into owner from public.collector_keys where key_hash = p_key_hash;
  if owner is null then return; end if;
  insert into public.collector_runs (user_id, report) values (owner, p_report);
  -- Keep the 20 newest runs.
  delete from public.collector_runs
    where user_id = owner and id not in (select id from public.collector_runs where user_id = owner order by ran_at desc limit 20);
end;
$$;

revoke all on function public.collector_add_run(text, jsonb) from public, anon, authenticated;
grant execute on function public.collector_add_run(text, jsonb) to anon;
