/**
 * Reading a list whole. Supabase answers at most 1,000 rows a request and says nothing about the rest, and
 * `collector_found` (20261206c) gives the 500 cheapest: a search past either lost cars, or another listing's bad news
 * about the same VIN, with no word. Here a list is read to its end, or it says it wasn't. Pure (the caller asks).
 */

type Err = { code?: string; message?: string };
type Answer = { data: unknown; error: Err | null; count?: number | null };

/** Rows one request gives at most (Supabase's own limit). */
export const PAGE = 1_000;
/** What `collector_found` gives at most: this many means there may be more. */
export const COLLECTOR_CUT = 500;

/**
 * Every row, a page at a time, each page starting after the last row's id (a row added or updated meanwhile never shifts
 * a page). Done at the exact count the first page gave, or at an empty page; a failed page or more than `max` rows is an
 * error, never part of the rows. `at`: the same list from a place in it: the pages after the first are then asked for together,
 * and read one after another only when what came isn't every row (one was taken off or added in between).
 */
export async function readAll<T extends { id: number }>(page: (after: number | null) => PromiseLike<Answer>, max = 20_000, at?: (from: number, to: number) => PromiseLike<Answer>): Promise<{ rows: T[]; error: null } | { rows: null; error: Err }> {
  const rows: T[] = [];
  let total: number | null = null;
  while (rows.length < max) {
    const r = await page(rows.length ? rows[rows.length - 1].id : null);
    if (r.error || !Array.isArray(r.data)) return { rows: null, error: r.error ?? { message: "no rows in the answer" } };
    if (!rows.length) total = r.count ?? null;
    rows.push(...(r.data as T[]));
    if (at && rows.length === PAGE && total != null && total > PAGE && total <= max) {
      const rest: Answer[] = await Promise.all(Array.from({ length: Math.ceil(total / PAGE) - 1 }, (_, k) => at((k + 1) * PAGE, (k + 2) * PAGE - 1)));
      const all: Map<number, T> = new Map([...rows, ...rest.flatMap((x) => (!x.error && Array.isArray(x.data) ? (x.data as T[]) : []))].map((x) => [x.id, x]));
      if (all.size === total) return { rows: [...all.values()], error: null };
    }
    if (!r.data.length || (total != null && rows.length >= total)) return { rows, error: null };
  }
  return { rows: null, error: { message: `more than ${max} rows` } };
}

/** The first `max` rows in the page's own order (the newest listings, for the price model): fewer only when there are no more. */
export async function readFirst<T extends { id: number }>(page: (after: number | null) => PromiseLike<Answer>, max: number): Promise<{ rows: T[]; error: null } | { rows: null; error: Err }> {
  const rows: T[] = [];
  while (rows.length < max) {
    const r = await page(rows.length ? rows[rows.length - 1].id : null);
    if (r.error || !Array.isArray(r.data)) return { rows: null, error: r.error ?? { message: "no rows in the answer" } };
    rows.push(...(r.data as T[]));
    if (r.data.length < PAGE) break;
  }
  return { rows: rows.slice(0, max), error: null };
}

type Query = PromiseLike<Answer> & { select?: (cols: string) => Query; in?: (col: string, of: number[]) => Query };
type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<Answer> };
type Kept = { id: number; last_seen?: string; vin?: string | null; track?: unknown };

/**
 * A long list read again (2027-01-02). A run reads his whole list some twenty times, and the free plan counts all that the
 * database sends. Every change to a car's ad or price stamps `last_seen` (collector_add, store.ts); only its VIN and his
 * notes change without it. So those four columns are read whole, every time, and the full rows only of the cars that are new or
 * stamped since: the answer is the list as it is now, never an older one. Null: read it the plain way. In this server's
 * memory only, and given only to a key the database has just answered for.
 */
const LISTS = new Map<string, Map<number, Kept>>();
const LISTS_KEPT = 8;
export const THIN = "id,last_seen,vin,track";
/** Ids asked for by name in one request (they go in its address); past it the whole page is read. */
const BY_NAME = 300;
const keep = (name: string, rows: Kept[]) => {
  LISTS.delete(name);
  if (rows.length < COLLECTOR_CUT || !rows.every((r) => r.last_seen)) return;
  LISTS.set(name, new Map(rows.map((r) => [r.id, r])));
  for (const k of LISTS.keys()) if (LISTS.size > LISTS_KEPT) LISTS.delete(k);
};
/** `thin`: a page's four columns. `full`: that page's rows, or only the ones named. */
type Pages = { thin: (after: number) => PromiseLike<Answer> | null; full: (after: number, ids: number[] | null) => PromiseLike<Answer> };
async function changedOnly<T extends Kept>(page: Pages, had: Map<number, Kept>): Promise<T[] | null> {
  const out: T[] = [];
  for (let after = 0; ; ) {
    const q = page.thin(after);
    if (!q) return null;
    const thin = await q;
    if (thin.error || !Array.isArray(thin.data)) return null;
    const rows = thin.data as Kept[];
    if (!rows.length) return out;
    const stale = rows.filter((r) => had.get(r.id)?.last_seen !== r.last_seen).map((r) => r.id);
    const full = new Map<number, T>();
    if (stale.length) {
      const got = await page.full(after, stale.length <= BY_NAME ? stale : null);
      if (got.error || !Array.isArray(got.data)) return null;
      for (const r of got.data as T[]) full.set(r.id, r);
    }
    const isStale = new Set(stale);
    for (const r of rows) {
      const fresh = full.get(r.id);
      if (fresh) out.push(fresh);
      // Taken off between the two requests: it isn't on the list any more.
      else if (!isStale.has(r.id)) out.push({ ...(had.get(r.id) as T), vin: r.vin, track: r.track });
    }
    after = rows[rows.length - 1].id;
  }
}

/**
 * A list read whole by `whole`, or, when this server read it before, only what changed since (`page`). `name` says whose list
 * it is; what's kept is given only for the ids the database has just answered with. Null rows as `whole` says.
 */
export async function readAgain<T extends Kept>(name: string, page: Pages, whole: () => Promise<{ rows: T[]; error: null } | { rows: null; error: Err }>): Promise<{ rows: T[]; error: null } | { rows: null; error: Err }> {
  const had = LISTS.get(name);
  const rows = had ? await changedOnly<T>(page, had) : null;
  if (rows) {
    keep(name, rows);
    return { rows: structuredClone(rows), error: null };
  }
  LISTS.delete(name);
  const all = await whole();
  if (!all.rows) return all;
  keep(name, all.rows);
  return { rows: structuredClone(all.rows), error: null };
}

/**
 * A search's rows for the collector's key. `cut`: they may not be all of them, so another listing of a car, with bad
 * news, may be missing: nothing can be recommended from them (lib/searches/eligibility `records-unread`). Past 500 the
 * rest comes from `collector_found_page`, a page at a time, once its SQL has been run. Null when nothing could be read.
 */
export async function collectorFound<T extends { id: number }>(db: Rpc, hash: string, search: number): Promise<{ rows: T[] | null; cut: boolean }> {
  const page = (after: number | null) => db.rpc("collector_found_page", { p_key_hash: hash, p_search: search, p_after: after ?? 0 }) as Query;
  const name = `${hash}|${search}`;
  const had = LISTS.get(name);
  if (had) {
    const pages: Pages = { thin: (after) => page(after).select?.(THIN) ?? null, full: (after, ids) => { const q = page(after); return ids && q.in ? q.in("id", ids) : q; } };
    const rows = await changedOnly<T & Kept>(pages, had);
    // A list that got short is read as short ones are, cheapest first.
    if (rows && rows.length >= COLLECTOR_CUT) {
      keep(name, rows);
      return { rows: structuredClone(rows), cut: false };
    }
    LISTS.delete(name);
  }
  const f = await db.rpc("collector_found", { p_key_hash: hash, p_search: search });
  if (f.error || !Array.isArray(f.data)) return { rows: null, cut: true };
  const first = f.data as T[];
  if (first.length < COLLECTOR_CUT) return { rows: first, cut: false };
  const all = await readAll<T>(page);
  if (all.rows) keep(name, all.rows);
  return all.rows ? { rows: structuredClone(all.rows), cut: false } : { rows: first, cut: true };
}
