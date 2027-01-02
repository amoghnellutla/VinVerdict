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

type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<Answer> };
/**
 * A search's rows for the collector's key. `cut`: they may not be all of them, so another listing of a car, with bad
 * news, may be missing: nothing can be recommended from them (lib/searches/eligibility `records-unread`). Past 500 the
 * rest comes from `collector_found_page`, a page at a time, once its SQL has been run. Null when nothing could be read.
 */
export async function collectorFound<T extends { id: number }>(db: Rpc, hash: string, search: number): Promise<{ rows: T[] | null; cut: boolean }> {
  const f = await db.rpc("collector_found", { p_key_hash: hash, p_search: search });
  if (f.error || !Array.isArray(f.data)) return { rows: null, cut: true };
  const first = f.data as T[];
  if (first.length < COLLECTOR_CUT) return { rows: first, cut: false };
  const all = await readAll<T>((after) => db.rpc("collector_found_page", { p_key_hash: hash, p_search: search, p_after: after ?? 0 }));
  return all.rows ? { rows: all.rows, cut: false } : { rows: first, cut: true };
}
