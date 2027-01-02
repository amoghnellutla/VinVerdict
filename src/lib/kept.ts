import "server-only";

/**
 * Work kept in this server's memory between requests (Amogh, 2027-01-02: "everything should be fast"). Judging thousands of
 * cars took most of every page's time, and each page did it again. An answer is used again only for the same login (`key`
 * names it), while nothing it was worked out from has changed (`sig`, read from the database each time) and for a few
 * minutes at most, as freshness counts from the clock too. Two pages asking at once share one piece of work. Nothing is
 * written anywhere: it's gone with the server.
 */
type Entry = { sig: string; soft: string; at: number; until: number; value: Promise<unknown> };
const KEPT = new Map<string, Entry>();
/** One owner's board, runs and market rows, and a little room. */
const MOST = 8;

/**
 * `ms`: how long this answer may be used again; 0 for one that isn't whole (a read that failed). `soft`: what may change under
 * it for two minutes: cars a search is saving while he looks, never anything he did himself.
 */
export const SOFT_MS = 2 * 60_000;
export function keptFor<T>(key: string, sig: string, make: () => Promise<T>, ms: (value: T) => number, soft = ""): Promise<T> {
  const had = KEPT.get(key);
  if (had && had.sig === sig && Date.now() < had.until && (had.soft === soft || Date.now() - had.at < SOFT_MS)) return had.value as Promise<T>;
  // Until it's done the time isn't known: shared meanwhile, a minute at most.
  const entry: Entry = { sig, soft, at: Date.now(), until: Date.now() + 60_000, value: make() };
  const drop = () => { if (KEPT.get(key) === entry) KEPT.delete(key); };
  entry.value.then((v) => { const left = ms(v as T); if (left > 0) entry.until = Date.now() + left; else drop(); }, drop);
  KEPT.delete(key);
  KEPT.set(key, entry);
  while (KEPT.size > MOST) KEPT.delete(KEPT.keys().next().value!);
  return entry.value as Promise<T>;
}
