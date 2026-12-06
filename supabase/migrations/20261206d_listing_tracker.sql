-- VinVerdict: the negotiation tracker (Amogh 2026-12-06): per found car, where things stand with the seller (contacted,
-- replied, offer made, test drive, bought, passed), the out-the-door number they quoted, and a note. Kept with the
-- listing, so it follows the car on every device. Run once after 20261206c_collector_automation.sql. Safe to run again.
-- The collector's collector_add never touches it.
alter table public.found_listings add column if not exists track jsonb check (track is null or pg_column_size(track) <= 4000);
