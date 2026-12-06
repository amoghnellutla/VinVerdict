-- VinVerdict: each saved search keeps the national price picture from its last daily search (count, 10th and 25th
-- percentile and middle asking price of every similar car for sale in the US), so a listing far under all of them is
-- called too cheap to trust even when the search has found only a few cars. Run once after 20261206_saved_searches.sql.
alter table public.saved_searches add column if not exists market jsonb check (market is null or pg_column_size(market) <= 2000);
