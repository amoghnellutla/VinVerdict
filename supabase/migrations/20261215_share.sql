-- Share to VinVerdict from the iPhone (plan step 2c). Run once in the Supabase SQL editor, after
-- 20261213_push.sql and 20261214_agent.sql.
--
-- An iOS Shortcut in the share sheet sends a listing's link (or a screenshot's text, read on the phone) with the
-- owner's share key. The key can do one thing: ask the owner's PC to check a listing. The PC agent reads the page in
-- its own browser (logged in to Facebook) and sends it to VinVerdict with the collector key, which runs the full check
-- and sends the answer to the phone. A share key can't read or change cars, searches, runs or devices, and can't
-- spend the paid lookups by itself: only the PC's collector key can.

-- 1. The share key: one per owner, only its SHA-256 hash is kept. The owner makes, sees (dates only) and deletes it.
create table if not exists public.share_keys (
  user_id    uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  key_hash   text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  last_used  timestamptz
);

alter table public.share_keys enable row level security;
drop policy if exists "share_keys: read own" on public.share_keys;
create policy "share_keys: read own" on public.share_keys
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "share_keys: add own" on public.share_keys;
create policy "share_keys: add own" on public.share_keys
  for insert to authenticated with check (user_id = (select auth.uid()) and last_used is null);
drop policy if exists "share_keys: delete own" on public.share_keys;
create policy "share_keys: delete own" on public.share_keys
  for delete to authenticated using (user_id = (select auth.uid()));
drop policy if exists "share_keys: two-step login" on public.share_keys;
create policy "share_keys: two-step login" on public.share_keys
  as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'aal') = 'aal2')
  with check ((select auth.jwt() ->> 'aal') = 'aal2');
revoke all on public.share_keys from anon;
revoke update on public.share_keys from authenticated;

-- 2. A "read" request can carry a screenshot's text (the link goes in arg).
alter table public.agent_commands add column if not exists body text check (body is null or length(body) <= 8000);

-- 3. The answer to a shared listing is kept in the inbox with the full check (decision, money, confirmed, assumed).
alter table public.push_inbox drop constraint if exists push_inbox_kind_check;
alter table public.push_inbox add constraint push_inbox_kind_check check (kind in ('urgent', 'digest', 'fresh', 'shared'));
alter table public.push_inbox add column if not exists detail jsonb
  check (detail is null or (jsonb_typeof(detail) = 'object' and pg_column_size(detail) <= 16000));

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
      insert into public.push_inbox (user_id, kind, title, lines, url, message, car_key, due_at, detail)
      values (
        owner,
        item ->> 'kind',
        item ->> 'title',
        coalesce(item -> 'lines', '[]'::jsonb),
        nullif(item ->> 'url', ''),
        nullif(item ->> 'message', ''),
        nullif(item ->> 'car_key', ''),
        greatest(now(), least(coalesce((item ->> 'due_at')::timestamptz, now()), now() + interval '2 days')),
        case when jsonb_typeof(item -> 'detail') = 'object' then item -> 'detail' end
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

-- 4. The PC's heartbeat hands it the text too. A shared listing waits up to 12 hours for the PC (it's still worth
-- checking in the morning); every other command still expires after 15 minutes (a "run now" from yesterday never
-- starts a run today). The return type changes, so the function is dropped first.
drop function if exists public.agent_beat(text, jsonb);
create function public.agent_beat(p_key_hash text, p_status jsonb)
returns table (id bigint, kind text, arg text, body text)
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
    where c.user_id = owner and c.taken_at is null and c.kind <> 'read' and c.created_at < now() - interval '15 minutes';
  update public.agent_commands c set taken_at = now(), done_at = now(), ok = false, result = 'Expired: the PC was off for 12 hours after you shared it.'
    where c.user_id = owner and c.taken_at is null and c.kind = 'read' and c.created_at < now() - interval '12 hours';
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
    returning c.id, c.kind, c.arg, c.body;
end;
$$;
revoke all on function public.agent_beat(text, jsonb) from public, anon, authenticated;
grant execute on function public.agent_beat(text, jsonb) to anon;

-- 5. The Shortcut's one call: asks the owner's PC to check a link or a screenshot's text. At most 40 a day; the same
-- link twice in 10 minutes is one ask. Says whether the PC is on (it beat in the last 90 seconds).
create or replace function public.share_ask(p_key_hash text, p_url text, p_text text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
  seen timestamptz;
  n integer;
  new_id bigint;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return jsonb_build_object('ok', false, 'why', 'key'); end if;
  select k.user_id into owner from public.share_keys k where k.key_hash = p_key_hash;
  if owner is null then return jsonb_build_object('ok', false, 'why', 'key'); end if;
  if (p_url is null) = (p_text is null) then return jsonb_build_object('ok', false, 'why', 'bad'); end if;
  if p_url is not null and (p_url !~ '^https://' or length(p_url) > 1000) then return jsonb_build_object('ok', false, 'why', 'bad'); end if;
  if p_text is not null and (length(p_text) < 20 or length(p_text) > 8000) then return jsonb_build_object('ok', false, 'why', 'bad'); end if;
  select s.seen_at into seen from public.agent_status s where s.user_id = owner;
  update public.share_keys set last_used = now() where user_id = owner;
  if p_url is not null and exists (
    select 1 from public.agent_commands c
    where c.user_id = owner and c.kind = 'read' and c.arg = p_url and c.created_at > now() - interval '10 minutes'
  ) then
    return jsonb_build_object('ok', true, 'again', true, 'pc', coalesce(seen > now() - interval '90 seconds', false));
  end if;
  select count(*) into n from public.agent_commands c
    where c.user_id = owner and c.kind = 'read' and c.created_at > now() - interval '1 day';
  if n >= 40 then return jsonb_build_object('ok', false, 'why', 'limit'); end if;
  insert into public.agent_commands (user_id, kind, arg, body) values (owner, 'read', p_url, p_text) returning id into new_id;
  return jsonb_build_object('ok', true, 'id', new_id, 'pc', coalesce(seen > now() - interval '90 seconds', false));
exception when others then
  -- The 30-in-10-minutes trigger on agent_commands.
  return jsonb_build_object('ok', false, 'why', 'limit');
end;
$$;
revoke all on function public.share_ask(text, text, text) from public, anon, authenticated;
grant execute on function public.share_ask(text, text, text) to anon;
