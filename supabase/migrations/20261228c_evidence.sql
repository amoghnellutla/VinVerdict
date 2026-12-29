-- VinVerdict: every fact behind a car, kept as it was read (2026-12-28). Run once in the Supabase SQL editor, after
-- 20261206c_collector_automation.sql (the collector's keys). Safe to run again. Until it's run the site works the facts
-- out from what's saved today and says that older readings weren't kept.
--
-- Rows are only ever added. Nobody signed in, and none of the functions below, can change or remove one: a correction is
-- a new row that names the hash of what it corrects (`replaces`), and lib/profile/evidence decides whether it may. A
-- trigger refuses every update, also from a function written later. Each row belongs to one owner, and says whether it's
-- about the car (its VIN), one offer, one seller or the model.
--
-- What is kept: the fact, who made the record, its own date, when it was read, and at most 240 characters of the words
-- behind it. Never a whole report, an ad's text, a photo, a name, a phone number or an address.
--
-- Room (the free plan's database is 500 MB, for everything): a row is about 450 bytes and its three indexes about 300, so
-- 0.75 KB. Only cars worth it are kept: promising offers, picks, and anything with bad news, about 40 cars a day with 15
-- facts each; a fact read again unchanged adds no row. That's 600 rows or 0.45 MB a day, 160 MB a year. So each owner has
-- room for 150,000 rows (110 MB); past that only bad news is still added, up to 200,000 (150 MB). Nothing is removed by
-- itself. When it fills up, the site says so and he can run this himself here, which keeps all bad news and every
-- correction:
--   delete from public.profile_evidence where not adverse and replaces is null and read_at < now() - interval '180 days';

create table if not exists public.profile_evidence (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references auth.users (id) on delete cascade,
  -- The car and the listing it was read on. One of the two is always there, except for a fact about the model (EPA's MPG).
  vin          text check (vin is null or vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  offer        text check (offer is null or length(offer) between 1 and 300),
  -- The car the row was filed under: a record that names another VIN keeps its own in `vin`.
  about        text not null check (length(about) between 1 and 300),
  seller       text check (seller is null or length(seller) <= 300),
  scope        text not null check (scope in ('vehicle', 'offer', 'seller', 'model')),
  ref          text not null check (length(ref) between 1 and 300),
  field        text not null check (field ~ '^[a-z][a-z-]{1,39}$'),
  value        jsonb not null check (jsonb_typeof(value) in ('string', 'number', 'boolean', 'null') and pg_column_size(value) <= 400),
  unit         text check (unit is null or length(unit) <= 40),
  adverse      boolean not null,
  origin       text not null check (length(origin) between 1 and 160),
  quotes       text check (quotes is null or length(quotes) <= 60),
  event_id     text check (event_id is null or length(event_id) <= 160),
  url          text check (url is null or (url ~ '^https?://' and length(url) <= 1000)),
  words        text check (words is null or length(words) <= 240),
  retrieval    text not null check (retrieval in ('ok', 'blocked', 'failed', 'empty', 'not-found')),
  extractor    text not null check (extractor ~ '^[a-z0-9@.-]{1,40}$'),
  effective_at timestamptz,
  read_at      timestamptz not null check (read_at <= created_at + interval '1 hour'),
  hash         text not null check (hash ~ '^[0-9a-f]{32}$'),
  replaces     text check (replaces is null or (replaces ~ '^[0-9a-f]{32}$' and replaces <> hash)),
  created_at   timestamptz not null default now(),
  check (vin is not null or offer is not null or scope = 'model')
);
create index if not exists profile_evidence_about on public.profile_evidence (user_id, about, id desc);
create index if not exists profile_evidence_hash on public.profile_evidence (user_id, hash, id desc);

alter table public.profile_evidence enable row level security;
drop policy if exists "profile_evidence: read own" on public.profile_evidence;
create policy "profile_evidence: read own" on public.profile_evidence
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "profile_evidence: two-step login" on public.profile_evidence;
create policy "profile_evidence: two-step login" on public.profile_evidence
  as restrictive for select to authenticated using ((select auth.jwt() ->> 'aal') = 'aal2');
revoke all on public.profile_evidence from anon;
revoke insert, update, delete, truncate on public.profile_evidence from authenticated;
grant select on public.profile_evidence to authenticated;

create or replace function public.profile_evidence_fixed()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'profile_evidence rows are never changed: add a correction instead';
end;
$$;
drop trigger if exists profile_evidence_fixed on public.profile_evidence;
create trigger profile_evidence_fixed before update on public.profile_evidence
  for each row execute function public.profile_evidence_fixed();
revoke all on function public.profile_evidence_fixed() from public, anon, authenticated;

-- Adds up to 500 observations for the key's owner. One that says the same as the newest row of its kind (same car, field,
-- record maker, event and listing) adds nothing; one that went away and came back is a new row. A bad row is skipped and
-- counted. A correction is taken only when the row it names is this owner's, about the same car and field.
-- {"ok", "added", "same", "refused", "full"}; full: rows left out because his room is used up.
create or replace function public.collector_evidence_add(p_key_hash text, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
  item jsonb;
  added integer := 0;
  same integer := 0;
  refused integer := 0;
  over integer := 0;
  held bigint;
  last_hash text;
  is_bad boolean;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return jsonb_build_object('ok', false); end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or pg_column_size(p_items) > 600000 then return jsonb_build_object('ok', false); end if;
  select user_id into owner from public.collector_keys where key_hash = p_key_hash;
  if owner is null then return jsonb_build_object('ok', false); end if;
  -- One call at a time for an owner, so two runs can't both add the same reading.
  perform pg_catalog.pg_advisory_xact_lock(20261229, pg_catalog.hashtext(owner::text));
  select count(*) into held from public.profile_evidence where user_id = owner;
  for item in select value from jsonb_array_elements(p_items) limit 500 loop
    begin
      is_bad := (item ->> 'adverse')::boolean;
      if held + added >= 200000 or (held + added >= 150000 and not (is_bad or item ->> 'replaces' is not null)) then
        over := over + 1;
        continue;
      end if;
      select e.hash into last_hash from public.profile_evidence e
        where e.user_id = owner and e.about = item ->> 'about' and e.field = item ->> 'field' and e.origin = item ->> 'origin'
          and e.event_id is not distinct from nullif(item ->> 'event_id', '') and e.offer is not distinct from nullif(item ->> 'offer', '')
          and e.quotes is not distinct from nullif(item ->> 'quotes', '')
        order by e.id desc limit 1;
      if last_hash = item ->> 'hash' then
        same := same + 1;
        continue;
      end if;
      if item ->> 'replaces' is not null and not exists (
        select 1 from public.profile_evidence e
        where e.user_id = owner and e.hash = item ->> 'replaces' and e.about = item ->> 'about' and e.field = item ->> 'field') then
        refused := refused + 1;
        continue;
      end if;
      insert into public.profile_evidence (user_id, vin, offer, about, seller, scope, ref, field, value, unit, adverse, origin, quotes, event_id, url, words, retrieval, extractor, effective_at, read_at, hash, replaces)
      values (owner, nullif(item ->> 'vin', ''), nullif(item ->> 'offer', ''), item ->> 'about', nullif(item ->> 'seller', ''), item ->> 'scope', item ->> 'ref', item ->> 'field',
        coalesce(item -> 'value', 'null'::jsonb), nullif(item ->> 'unit', ''), is_bad, item ->> 'origin', nullif(item ->> 'quotes', ''), nullif(item ->> 'event_id', ''), nullif(item ->> 'url', ''),
        nullif(item ->> 'words', ''), item ->> 'retrieval', item ->> 'extractor', (item ->> 'effective_at')::timestamptz, (item ->> 'read_at')::timestamptz, item ->> 'hash', nullif(item ->> 'replaces', ''));
      added := added + 1;
    exception when others then
      -- One bad row (a check failed) never stops the rest.
      refused := refused + 1;
    end;
  end loop;
  return jsonb_build_object('ok', true, 'added', added, 'same', same, 'refused', refused, 'full', over);
end;
$$;

-- What's kept about these cars (up to 60 VINs or listings), for the key's owner only: all bad news and corrections first,
-- then the newest of the rest, at most 2,000 rows.
create or replace function public.collector_evidence_for(p_key_hash text, p_about jsonb)
returns setof public.profile_evidence
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  owner uuid;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return; end if;
  if p_about is null or jsonb_typeof(p_about) <> 'array' or jsonb_array_length(p_about) > 60 then return; end if;
  select k.user_id into owner from public.collector_keys k where k.key_hash = p_key_hash;
  if owner is null then return; end if;
  return query
    select e.* from public.profile_evidence e
    where e.user_id = owner and e.about in (select jsonb_array_elements_text(p_about))
    order by (e.adverse or e.replaces is not null) desc, e.id desc limit 2000;
end;
$$;

-- The nationwide profile's pause as the newest run report that says anything about it has it (lib/profile/guard), for the
-- key's owner: a PC that lost its own copy, or a second machine with the key, is paused all the same. Read only.
-- {"known", "guard"}: "guard" is null when that report says there's no pause, or when none says anything.
create or replace function public.collector_guard(p_key_hash text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  owner uuid;
  kept jsonb;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return jsonb_build_object('known', false); end if;
  select k.user_id into owner from public.collector_keys k where k.key_hash = p_key_hash;
  if owner is null then return jsonb_build_object('known', false); end if;
  select r.report -> 'guard' into kept from public.collector_runs r where r.user_id = owner and r.report ? 'guard' order by r.ran_at desc, r.id desc limit 1;
  return jsonb_build_object('known', true, 'guard', coalesce(kept, 'null'::jsonb));
end;
$$;

revoke all on function public.collector_guard(text) from public, anon, authenticated;
grant execute on function public.collector_guard(text) to anon;
revoke all on function public.collector_evidence_add(text, jsonb) from public, anon, authenticated;
revoke all on function public.collector_evidence_for(text, jsonb) from public, anon, authenticated;
grant execute on function public.collector_evidence_add(text, jsonb) to anon;
grant execute on function public.collector_evidence_for(text, jsonb) to anon;
