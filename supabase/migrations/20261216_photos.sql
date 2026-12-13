-- VinVerdict: photo memory (plan step 4, photo forensics). The fingerprints of listing photos VinVerdict has read
-- (lib/photos: five 64-bit perceptual hashes from the Rust engine in engines/photo-print; four are kept), with the
-- listing each came from, its price and place. Never the photos themselves. A listing's photos are compared with every
-- photo seen before: the same car's photos under another listing, price or place (stolen photos, a dealer posing as
-- private, a relisted car's true age), and stock or placeholder photos used by many listings.
--
-- Run once in the Supabase SQL editor (after 20261209_collector_runs.sql, which made collector_keys). Safe to run again.
-- About 100 bytes a photo: 200,000 photos (the cap per owner) is about 20 MB, well inside the free plan.

create table if not exists public.photo_prints (
  id          bigint generated always as identity primary key,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  listing     text not null check (char_length(listing) <= 600),
  host        text not null check (char_length(host) <= 80),
  photo       smallint not null check (photo between 0 and 39),
  v           smallint not null default 1 check (v between 1 and 99),
  p           bigint not null,
  d           bigint not null,
  c           bigint not null,
  s           bigint not null,
  price       integer check (price is null or price between 0 and 1000000),
  place       text check (place is null or char_length(place) <= 80),
  car         text check (car is null or char_length(car) <= 120),
  first_seen  timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  unique (user_id, listing, photo)
);
create index if not exists photo_prints_owner on public.photo_prints (user_id, last_seen desc);

alter table public.photo_prints enable row level security;
drop policy if exists "photo_prints: read own" on public.photo_prints;
create policy "photo_prints: read own" on public.photo_prints
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "photo_prints: add own" on public.photo_prints;
create policy "photo_prints: add own" on public.photo_prints
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "photo_prints: update own" on public.photo_prints;
create policy "photo_prints: update own" on public.photo_prints
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "photo_prints: two-step login" on public.photo_prints;
create policy "photo_prints: two-step login" on public.photo_prints
  as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'aal') = 'aal2')
  with check ((select auth.jwt() ->> 'aal') = 'aal2');
revoke all on public.photo_prints from anon;
revoke delete on public.photo_prints from authenticated;

-- The stored photos that could be the same as any of the given ones (`p_prints`: [{i, p, c, s, m}], bigints as text),
-- from other listings than `p_listing`: a loose first cut, every pair lib/photos/print.ts samePhoto could accept; the
-- exact rule runs in the app. Runs as the caller (row-level security: his own rows only). At most 400 rows.
create or replace function public.photo_twins(p_prints jsonb, p_listing text)
returns table (i integer, listing text, host text, photo smallint, p bigint, d bigint, c bigint, s bigint,
               price integer, place text, car text, first_seen timestamptz, last_seen timestamptz)
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (
    select (e->>'i')::integer as i, (e->>'p')::bigint as qp, (e->>'c')::bigint as qc, (e->>'s')::bigint as qs, (e->>'m')::bigint as qm
    from jsonb_array_elements(case when jsonb_typeof(p_prints) = 'array' then p_prints else '[]'::jsonb end) with ordinality as t(e, n)
    where n <= 40
  )
  select q.i, r.listing, r.host, r.photo, r.p, r.d, r.c, r.s, r.price, r.place, r.car, r.first_seen, r.last_seen
  from public.photo_prints r
  join q on bit_count((r.p # q.qp)::bit(64)) <= 6
         or bit_count((r.s # q.qs)::bit(64)) <= 4
         or bit_count((r.p # q.qc)::bit(64)) <= 4
         or bit_count((r.c # q.qp)::bit(64)) <= 4
         or bit_count((r.p # q.qm)::bit(64)) <= 4
  where r.user_id = (select auth.uid()) and r.listing <> p_listing and r.v = 1
  limit 400;
$$;
revoke all on function public.photo_twins(jsonb, text) from public, anon;
grant execute on function public.photo_twins(jsonb, text) to authenticated;

-- The PC collector (its private key's hash only) adds the prints of the listings it reads, for the key's owner.
-- `p_rows`: [{listing, host, photo, p, d, c, s, price, place, car}], at most 400. Returns how many were stored, or -1
-- when the key or the rows aren't valid. Keeps at most 200,000 prints per owner (the oldest seen go first).
create or replace function public.collector_add_photos(p_key_hash text, p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner  uuid;
  r      jsonb;
  stored integer := 0;
  total  bigint;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return -1; end if;
  select user_id into owner from public.collector_keys where key_hash = p_key_hash;
  if owner is null then return -1; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 400 then return -1; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    begin
      insert into public.photo_prints (user_id, listing, host, photo, p, d, c, s, price, place, car)
      values (owner, r->>'listing', r->>'host', (r->>'photo')::smallint, (r->>'p')::bigint, (r->>'d')::bigint,
              (r->>'c')::bigint, (r->>'s')::bigint, (r->>'price')::integer, left(r->>'place', 80), left(r->>'car', 120))
      on conflict (user_id, listing, photo) do update
        set p = excluded.p, d = excluded.d, c = excluded.c, s = excluded.s, price = coalesce(excluded.price, public.photo_prints.price),
            place = coalesce(excluded.place, public.photo_prints.place), car = coalesce(excluded.car, public.photo_prints.car),
            last_seen = now();
      stored := stored + 1;
    exception when others then
      -- A row that breaks a rule (a huge address, a bad number) is skipped; the others are still kept.
      null;
    end;
  end loop;
  select count(*) into total from public.photo_prints where user_id = owner;
  if total > 200000 then
    delete from public.photo_prints where id in (
      select id from public.photo_prints where user_id = owner order by last_seen asc limit (total - 200000));
  end if;
  return stored;
end;
$$;
revoke all on function public.collector_add_photos(text, jsonb) from public, anon, authenticated;
grant execute on function public.collector_add_photos(text, jsonb) to anon;
