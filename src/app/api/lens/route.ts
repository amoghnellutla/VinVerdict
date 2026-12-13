import { NextResponse } from "next/server";
import { myRulesAction } from "@/app/actions/rules";
import { currentUser } from "@/lib/auth/session";
import { COLLECT_MAX } from "@/lib/deal/collect";
import { carOfCard, sentCards } from "@/lib/deal/cards";
import { LENS_HEADER, LENS_SITES } from "@/lib/lens/sites";
import { rateCard, type LensRating } from "@/lib/lens/rate";
import { listGenRows } from "@/lib/market/store";
import { rateLimit } from "@/lib/rate-limit";
import type { GenRow } from "@/lib/searches/generation-price";
import { readTrack, type TrackStatus } from "@/lib/searches/match";
import { createSupabase } from "@/lib/supabase/server";

/**
 * Lens, the Chrome extension (plan step 3): the badges for the listing cards on the page the owner is looking at.
 * The extension sends the cards' text (read in his own browser, from a page he opened) and gets back each card's
 * badges and whether it breaks his rules (lib/lens/rate). Nothing paid runs here: the generation prices come from the
 * market table already collected, and his rules from his account.
 *
 * His own VinVerdict login (the session cookie, sent by Chrome for the extension) is the only way in: no key lives in
 * the extension. A page on another site can't use his login here: the cookie is SameSite=Lax (not sent on another
 * site's POST), and the X-VinVerdict-Lens header can't be sent cross-site without a CORS preflight this route never
 * answers.
 */

const MAX_BODY = 200_000;
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

// The generation prices change slowly (the collector adds listings a few times a day): read once per server instance
// every 10 minutes, not on every scroll.
let genCache: { at: number; rows: GenRow[] } | null = null;
async function genRows(): Promise<GenRow[] | null> {
  if (genCache && Date.now() - genCache.at < 10 * 60_000) return genCache.rows;
  const r = await listGenRows(90);
  if (!r.ok) return null;
  genCache = { at: Date.now(), rows: r.value };
  return r.value;
}

export async function POST(request: Request) {
  if (request.headers.get(LENS_HEADER) !== "1") return json({ error: "Lens requests only." }, 400);
  const user = await currentUser();
  if (!user) return json({ error: "Log in to VinVerdict first.", login: true }, 401);
  if (!rateLimit(`lens:${user.id}`, 60, 60_000)) return json({ error: "Too many pages in a minute: wait a moment." }, 429);

  const raw = await request.text();
  if (raw.length > MAX_BODY) return json({ error: "Too much at once." }, 413);
  let body: { op?: unknown; from?: unknown; items?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "Not JSON." }, 400);
  }
  if (body.op === "hello") return json({ ok: true, email: user.email });
  if (body.op !== "rate") return json({ error: "Unknown request." }, 400);
  if (typeof body.from !== "string" || !LENS_SITES.some((s) => body.from === s || (body.from as string).endsWith(`.${s}`))) {
    return json({ error: "Lens reads listing sites only." }, 400);
  }

  const cards = sentCards(body.items, COLLECT_MAX);
  const [rows, rules] = await Promise.all([genRows(), myRulesAction()]);
  if (!rules) return json({ error: "Log in to VinVerdict first.", login: true }, 401);

  // What he's done with these listings in Auto search (his own rows only: row-level security).
  const known = new Map<string, { status: TrackStatus | null }>();
  const urls = cards.map((c) => c.u);
  if (urls.length) {
    try {
      const db = await createSupabase();
      const { data } = await db.from("found_listings").select("url, track").in("url", urls);
      for (const r of (data ?? []) as { url: string; track: unknown }[]) {
        const t = r.track && typeof r.track === "object" ? readTrack(r.track as Parameters<typeof readTrack>[0]) : null;
        if (t?.status && known.get(r.url)?.status !== "passed") known.set(r.url, { status: t.status });
      }
    } catch {
      // Tracker status is extra: the badges still come without it.
    }
  }

  const out: LensRating[] = [];
  for (const card of cards) {
    const car = carOfCard(card);
    if (car) out.push(rateCard(car, card.u, rows ?? [], rules.rules, known.get(card.u)));
  }
  return json({ ok: true, priced: rows != null, cards: out });
}
