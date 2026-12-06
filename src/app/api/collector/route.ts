import { NextResponse } from "next/server";
import { cardToCar, collectSource, COLLECT_MAX, COLLECT_PAGE_CHARS } from "@/lib/deal/collect";
import { feeFor } from "@/lib/deal/fees";
import { rateLimit } from "@/lib/rate-limit";
import { matches, nearMiss, sourceOf, toRow, type SavedSearch } from "@/lib/searches/match";
import { collectorHash, fromRow } from "@/lib/searches/store";
import { createSupabase } from "@/lib/supabase/server";

/**
 * The owner's PC collector (tools/auto_collect.py), which has no browser login: every request carries the private
 * collector key made in Settings, and is refused without it. It can only (1) read the key owner's active saved
 * searches, (2) get the Collect bookmark's code (so the PC reads pages exactly like the tested bookmark), and
 * (3) add cards it found to one of those searches, through the collector_add database function (the tables are
 * otherwise closed to it). Cards are read and matched here, the same way the Collect page reads them.
 */

const MAX_BODY = 1_500_000;
const KEY = /^vvc_[0-9a-f]{48}$/;

const bad = (message: string, status = 400) => NextResponse.json({ error: message }, { status });

export async function POST(request: Request) {
  const raw = await request.text();
  if (raw.length > MAX_BODY) return bad("Too large.", 413);
  let body: { key?: unknown; op?: unknown; search?: unknown; items?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return bad("Not JSON.");
  }
  if (typeof body.key !== "string" || !KEY.test(body.key)) return bad("A collector key is required.", 401);
  const hash = collectorHash(body.key);
  if (!rateLimit(`collector:${hash.slice(0, 16)}`, 120, 60_000)) return bad("Too many requests.", 429);

  const db = await createSupabase();
  const { data, error } = await db.rpc("collector_searches", { p_key_hash: hash });
  if (error) return bad("The searches couldn't be read (has the migration been run?).", 503);
  const searches = ((data ?? []) as Parameters<typeof fromRow>[0][]).map(fromRow);
  if (body.op === "searches") {
    // An unknown key reads as no searches (it can't tell a wrong key from an empty list): say so plainly.
    if (!searches.length) return NextResponse.json({ searches: [], note: "No active searches for this key (or the key was replaced)." });
    return NextResponse.json({ searches });
  }
  if (!searches.length) return bad("Unknown key, or no active searches.", 401);

  if (body.op === "script") return NextResponse.json({ script: collectSource(new URL(request.url).origin) });

  if (body.op === "add") {
    const s = searches.find((x) => x.id === body.search);
    if (!s) return bad("That search isn't one of this key's active searches.", 404);
    const items = Array.isArray(body.items) ? body.items.slice(0, COLLECT_MAX + 20) : [];
    const rows = items
      .flatMap((x) => {
        const it = x as { u?: unknown; t?: unknown; p?: unknown };
        if (typeof it.u !== "string" || typeof it.t !== "string") return [];
        try {
          const url = new URL(it.u);
          if (url.protocol !== "https:" && url.protocol !== "http:") return [];
          return [{ u: url.toString(), t: it.t.slice(0, it.p === 1 ? COLLECT_PAGE_CHARS : 400) }];
        } catch {
          return [];
        }
      })
      .map((card) => cardToCar(card, new URL(card.u).hostname))
      .filter((c): c is NonNullable<typeof c> => c !== null)
      .map((c) => ({ ...c, fee: feeFor({ seller: c.seller, price: c.price, feesIncluded: c.feesIncluded, state: c.state }) }))
      .flatMap((c) => {
        if (matches(c, s as SavedSearch)) return [c];
        const miss = nearMiss(c, s as SavedSearch);
        return miss ? [{ ...c, miss }] : [];
      })
      .map((c) => toRow(c, sourceOf(c.url!)))
      .filter((r): r is NonNullable<typeof r> => r !== null)
      .slice(0, 200);
    const added = await db.rpc("collector_add", { p_key_hash: hash, p_search: s.id, p_rows: rows, p_run: "collector" });
    if (added.error || (added.data as number) < 0) return bad("Couldn't save the listings.", 503);
    // Which cards fit: the collector opens those (new ones) for their miles, VIN and words.
    return NextResponse.json({ read: items.length, matched: rows.length, added: added.data as number, kept: rows.map((r) => r.url) });
  }
  return bad("Unknown request.");
}
