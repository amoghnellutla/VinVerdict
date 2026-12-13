import { NextResponse } from "next/server";
import { myRulesAction } from "@/app/actions/rules";
import { currentUser } from "@/lib/auth/session";
import { COLLECT_MAX } from "@/lib/deal/collect";
import { carOfCard, sentCards } from "@/lib/deal/cards";
import { LENS_HEADER, LENS_SITES } from "@/lib/lens/sites";
import { rateCard, type LensRating } from "@/lib/lens/rate";
import { listGenRows } from "@/lib/market/store";
import { rateLimit } from "@/lib/rate-limit";
import { maxAskingFor } from "@/lib/rules/rules";
import { deepCheck } from "@/lib/searches/deep-check";
import { headlineBody, withRules } from "@/lib/searches/deep-result";
import type { GenRow } from "@/lib/searches/generation-price";
import { matches, readTrack, sourceOf, toRow, TRACK_STATUS, type Track, type TrackStatus } from "@/lib/searches/match";
import { listSearches, setTrack, upsertFound } from "@/lib/searches/store";
import { createSupabase } from "@/lib/supabase/server";
import { DECISION_TEXT } from "@/lib/verdict/analyst";

/**
 * Lens, the Chrome extension (plan step 3). Answers about listings on the page the owner is looking at, in his own
 * browser, on a page he opened:
 * - `rate`: the badges for the listing cards on a results page (lib/lens/rate);
 * - `listing`: the same for one listing's own page, with each of his rules (the side panel);
 * - `check`: VinVerdict's full check of that listing, the same as Auto search's deep check, without the paid price
 *   check (NHTSA and the free AI analyst only; his rules applied again after);
 * - `track`: Not interested / Save to Auto search, into the tracker of the Auto search that covers the car.
 * Nothing paid runs here: prices come from the market table already collected, and his rules from his account.
 *
 * His own VinVerdict login (the session cookie, sent by Chrome for the extension) is the only way in: no key lives in
 * the extension. A page on another site can't use his login here: the cookie is SameSite=Lax (not sent on another
 * site's POST), and the x-vinverdict-lens header can't be sent cross-site without a CORS preflight this route never
 * answers.
 */

// The full check waits for the free AI analyst (about 30 seconds at most).
export const maxDuration = 60;

const MAX_BODY = 200_000;
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
const onSite = (u: string) => {
  try {
    const h = new URL(u).hostname;
    return LENS_SITES.some((s) => h === s || h.endsWith(`.${s}`));
  } catch {
    return false;
  }
};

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

/** What he's done with these listings in Auto search (his own rows only: row-level security). */
async function knownOf(urls: string[]): Promise<Map<string, { ids: number[]; track: Track | null }>> {
  const known = new Map<string, { ids: number[]; track: Track | null }>();
  if (!urls.length) return known;
  try {
    const db = await createSupabase();
    const { data } = await db.from("found_listings").select("id, url, track").in("url", urls.slice(0, COLLECT_MAX));
    for (const r of (data ?? []) as { id: number; url: string; track: unknown }[]) {
      const t = r.track && typeof r.track === "object" ? readTrack(r.track as Parameters<typeof readTrack>[0]) : null;
      const had = known.get(r.url);
      // The same listing in two searches: "passed" in either wins.
      known.set(r.url, { ids: [...(had?.ids ?? []), r.id], track: had?.track?.status === "passed" ? had.track : t?.status ? t : (had?.track ?? null) });
    }
  } catch {
    // Tracker status is extra: the badges still come without it.
  }
  return known;
}

export async function POST(request: Request) {
  if (request.headers.get(LENS_HEADER) !== "1") return json({ error: "Lens requests only." }, 400);
  const user = await currentUser();
  if (!user) return json({ error: "Log in to VinVerdict first.", login: true }, 401);
  if (!rateLimit(`lens:${user.id}`, 60, 60_000)) return json({ error: "Too many pages in a minute: wait a moment." }, 429);

  const raw = await request.text();
  if (raw.length > MAX_BODY) return json({ error: "Too much at once." }, 413);
  let body: { op?: unknown; from?: unknown; items?: unknown; u?: unknown; t?: unknown; status?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "Not JSON." }, 400);
  }
  if (body.op === "hello") return json({ ok: true, email: user.email });

  if (body.op === "rate") {
    if (typeof body.from !== "string" || !LENS_SITES.some((s) => body.from === s || (body.from as string).endsWith(`.${s}`))) {
      return json({ error: "Lens reads listing sites only." }, 400);
    }
    const cards = sentCards(body.items, COLLECT_MAX);
    const [rows, rules, known] = await Promise.all([genRows(), myRulesAction(), knownOf(cards.map((c) => c.u))]);
    if (!rules) return json({ error: "Log in to VinVerdict first.", login: true }, 401);
    const out: Omit<LensRating, "fit">[] = [];
    for (const card of cards) {
      const car = carOfCard(card);
      if (!car) continue;
      // A card's rules list stays on the server: the badges and the dim reason already say what's broken.
      const r = rateCard(car, card.u, rows ?? [], rules.rules, known.get(card.u)?.track);
      out.push({ u: r.u, name: r.name, price: r.price, miles: r.miles, badges: r.badges, dim: r.dim });
    }
    return json({ ok: true, priced: rows != null, cards: out });
  }

  // One listing's own page (the side panel): its whole text, as the collector reads an opened listing.
  if (body.op !== "listing" && body.op !== "check" && body.op !== "track") return json({ error: "Unknown request." }, 400);
  const card = sentCards([{ u: body.u, t: body.t, p: 1 }], 1)[0];
  if (!card || !onSite(card.u)) return json({ error: "Lens checks listings on the listing sites only." }, 400);
  const car = carOfCard(card);
  if (!car) return json({ error: "VinVerdict couldn't read a car on this page: it needs the year, make, model and price." }, 422);
  car.url = card.u;
  const [rules, known] = await Promise.all([myRulesAction(), knownOf([card.u])]);
  if (!rules) return json({ error: "Log in to VinVerdict first.", login: true }, 401);
  const mine = known.get(card.u);

  if (body.op === "listing") {
    const rows = await genRows();
    return json({ ok: true, rating: rateCard(car, card.u, rows ?? [], rules.rules, mine?.track), tracked: mine?.track?.status ?? null, inSearch: !!mine });
  }

  if (body.op === "check") {
    if (!rateLimit(`lens-check:${user.id}`, 8, 10 * 60_000)) return json({ error: "That's 8 full checks in 10 minutes: wait a few minutes." }, 429);
    const searches = await listSearches();
    const covering = searches.ok ? searches.value.filter((s) => s.active && matches(car, s)) : [];
    const started = Date.now();
    const d = await deepCheck(
      { url: card.u, price: car.price, vin: car.vin, car },
      {
        search: { maxPrice: maxAskingFor(rules.rules, car).max },
        zip: covering[0]?.zip ?? null,
        record: async () => {},
        untilMs: started + 45_000,
        noPrice: "Lens runs the free checks only. For the price check and the car's listing history, open it in VinVerdict and press Check price & history.",
      },
    );
    const shown = withRules(d, rules.rules);
    return json({ ok: true, check: { ...shown, decisionText: DECISION_TEXT[shown.decision], headlineText: headlineBody(shown) } });
  }

  // Not interested / Save to Auto search: into the tracker of every Auto search that already has the listing, else of
  // the first active search the car fits (a car none of his searches looks for has nothing to be hidden from).
  const status = body.status === null ? null : TRACK_STATUS.find((x) => x === body.status);
  if (status === undefined) return json({ error: "Unknown tracker status." }, 400);
  let ids = mine?.ids ?? [];
  if (!ids.length) {
    const searches = await listSearches();
    const s = searches.ok ? searches.value.find((x) => x.active && matches(car, x)) : undefined;
    if (!s) return json({ error: status === "passed" ? "None of your Auto searches looks for this car, so there's nothing to hide it from." : "None of your Auto searches looks for this car: add one in Auto search (or change My rules) first." }, 409);
    const row = toRow(car, sourceOf(card.u));
    if (!row || !(await upsertFound(s.id, [row])).ok) return json({ error: "Couldn't save it just now. Try again." }, 503);
    ids = (await knownOf([card.u])).get(card.u)?.ids ?? [];
  }
  const was = mine?.track;
  const track: Track = readTrack({ status, quote: was?.quote ?? null, note: was?.note ?? "", history: was?.history ?? null, nicb: was?.nicb ?? null });
  for (const id of ids) {
    const r = await setTrack(id, track);
    if (!r.ok) return json({ error: "Couldn't save it just now. Try again." }, 503);
  }
  return json({ ok: true, tracked: track.status as TrackStatus | null, inSearch: ids.length > 0 });
}

