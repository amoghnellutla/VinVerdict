import { NextResponse } from "next/server";
import { myRulesAction } from "@/app/actions/rules";
import { loadBreaks } from "@/lib/breaks/data";
import { account, privileged } from "@/lib/plan/entitlements";
import { COLLECT_MAX } from "@/lib/deal/collect";
import { carOfCard, sentCards } from "@/lib/deal/cards";
import { LISTING_LINK } from "@/lib/deal/listing-link";
import { carName, type MarketCar } from "@/lib/deal/market";
import { adAsListing, noteWithChat, readChat, reviewChat, type ChatAd, type ChatDecode } from "@/lib/lens/chat";
import { parseListing } from "@/lib/listing/parse";
import { decodeVin } from "@/lib/nhtsa/client";
import { checkReplies } from "@/lib/seller-replies";
import { LENS_HEADER, LENS_SITES } from "@/lib/lens/sites";
import { cardsToAdd } from "@/lib/lens/adopt";
import { rateCard, type LensRating } from "@/lib/lens/rate";
import { listGenRows } from "@/lib/market/store";
import { rateLimit } from "@/lib/rate-limit";
import { maxAskingFor } from "@/lib/rules/rules";
import { deepCheck } from "@/lib/searches/deep-check";
import { policyFor } from "@/lib/profile/policy";
import { cappedUnder, headlineBody, rulesUnder, withRules } from "@/lib/searches/deep-result";
import type { GenRow } from "@/lib/searches/generation-price";
import { matches, plugIn, readTrack, sourceOf, toRow, TRACK_STATUS, type Track, type TrackStatus } from "@/lib/searches/match";
import { listSearches, setFoundVin, setTrack, upsertFound } from "@/lib/searches/store";
import { createSupabase } from "@/lib/supabase/server";
import { photosForAi, printPhotos } from "@/lib/photos/read";
import { memorySize, savePrints, twinRows } from "@/lib/photos/store";
import { findTwins, twinLines } from "@/lib/photos/twins";
import { DECISION_TEXT } from "@/lib/verdict/analyst";
import { aiJson } from "@/lib/ai/client";
import { PROVIDER_NAME } from "@/lib/ai/providers";
import { checkPhotos, photoFindings, photoMessages } from "@/lib/ai/photo-read";
import { marketFamily } from "@/lib/market/rows";
import { loadGbm } from "@/lib/value/gbm/store";
import { outsideGbm, priceCar } from "@/lib/value/gbm/model";

/**
 * Lens, the Chrome extension (plan step 3). Answers about listings on the page the owner is looking at, in his own
 * browser, on a page he opened:
 * - `rate`: the badges for the listing cards on a results page (lib/lens/rate);
 * - `listing`: the same for one listing's own page, with each of his rules (the side panel);
 * - `check`: VinVerdict's full check of that listing, the same as Auto search's deep check, without the paid price
 *   check (NHTSA and the free AI analyst only; his rules applied again after);
 * - `track`: Not interested / Save to Auto search, into the tracker of the Auto search that covers the car;
 * - `chat`: the seller chat copilot (lib/lens/chat): what the seller wrote in a Messenger thread about a listing, read
 *   into facts (the VIN decoded by NHTSA, free), what doesn't add up, and the next message; with `save`, into the
 *   car's tracker (his lowest price, a note line, "Replied") and the VIN onto Auto search's row when it fits the ad.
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
  const user = await account();
  if (!user) return json({ error: "Log in to VinVerdict first.", login: true }, 401);
  // Lens is the Hunt Pass's tool (docs/BUSINESS.md): the owner's and Pass holders' only.
  if (!privileged(user)) return json({ error: "Lens is part of the Hunt Pass (coming soon)." }, 403);
  if (!rateLimit(`lens:${user.id}`, 60, 60_000)) return json({ error: "Too many pages in a minute: wait a moment." }, 429);

  const raw = await request.text();
  if (raw.length > MAX_BODY) return json({ error: "Too much at once." }, 413);
  let body: { op?: unknown; from?: unknown; items?: unknown; u?: unknown; t?: unknown; status?: unknown; seller?: unknown; mine?: unknown; save?: unknown; photos?: unknown };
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
    const cars = cards.flatMap((card) => {
      const car = carOfCard(card);
      return car && onSite(card.u) ? [{ u: card.u, car }] : [];
    });
    // Cards that fit one of his active searches and Auto search doesn't have yet go into it, as the collector's page
    // reads would: his own Chrome passes the checks that refuse the collector's browser (TrueCar's Press & Hold).
    const added = new Map<string, string>();
    const searches = await listSearches();
    if (searches.ok) {
      for (const [id, add] of cardsToAdd(cars, searches.value, new Set(known.keys()))) {
        if ((await upsertFound(id, add)).ok) {
          const name = searches.value.find((s) => s.id === id)?.name ?? "your search";
          for (const r of add) added.set(r.url, name);
        }
      }
    }
    const out: Omit<LensRating, "fit">[] = [];
    for (const { u, car } of cars) {
      // A card's rules list stays on the server: the badges and the dim reason already say what's broken.
      const r = rateCard(car, u, rows ?? [], rules.rules, known.get(u)?.track);
      const into = added.get(u);
      const badges = into ? [...r.badges, { tone: "info" as const, text: "Added to Auto search", why: `It fits your search "${into}", so Lens saved it there, as the PC's run would.` }] : r.badges;
      out.push({ u: r.u, name: r.name, price: r.price, miles: r.miles, badges, dim: r.dim });
    }
    return json({ ok: true, priced: rows != null, cards: out, added: added.size });
  }

  if (body.op === "chat") return chat(body);
  if (body.op === "remember") return remember(body.items, user.id);

  // One listing's own page (the side panel): its whole text, as the collector reads an opened listing.
  if (body.op !== "listing" && body.op !== "check" && body.op !== "track" && body.op !== "photos" && body.op !== "look") return json({ error: "Unknown request." }, 400);
  const card = sentCards([{ u: body.u, t: body.t, p: 1 }], 1)[0];
  if (!card || !onSite(card.u)) return json({ error: "Lens checks listings on the listing sites only." }, 400);
  const car = carOfCard(card);
  if (!car) return json({ error: "VinVerdict couldn't read a car on this page: it needs the year, make, model and price." }, 422);
  car.url = card.u;
  const [rules, known] = await Promise.all([myRulesAction(), knownOf([card.u])]);
  if (!rules) return json({ error: "Log in to VinVerdict first.", login: true }, 401);
  const mine = known.get(card.u);

  if (body.op === "listing") {
    const [rows, gbm] = await Promise.all([genRows(), loadGbm()]);
    // The price model (plan step 5): only for the cars it learned from (Camry and Accord Hybrids, never a plug-in).
    const priceable = gbm && marketFamily(car) && !plugIn({ model: car.model, trim: car.trim, url: car.url, adText: car.adText });
    const model = priceable ? { answer: priceCar(gbm, car, car.price), why: outsideGbm(gbm, car) } : null;
    // What breaks next (plan step 6): the hybrid's own owner reports at this car's miles, with the maker's bulletins.
    const isPlugIn = plugIn({ model: car.model, trim: car.trim, url: car.url, adText: car.adText });
    const breaks = isPlugIn ? null : loadBreaks({ make: car.make, model: car.model, year: car.year, miles: car.miles ?? null, hybrid: car.hybrid ?? null });
    return json({ ok: true, rating: rateCard(car, card.u, rows ?? [], rules.rules, mine?.track), tracked: mine?.track?.status ?? null, inSearch: !!mine, model, breaks });
  }

  if (body.op === "photos") {
    if (!rateLimit(`lens-photos:${user.id}`, 20, 10 * 60_000)) return json({ error: "That's 20 listings' photos in 10 minutes: wait a few minutes." }, 429);
    const urls = (Array.isArray(body.photos) ? body.photos : []).filter((x): x is string => typeof x === "string" && x.length <= 2_000).slice(0, 12);
    const { printed, skipped, failed } = await printPhotos(urls, { max: 12, untilMs: Date.now() + 20_000 });
    const facts = { listing: card.u, host: new URL(card.u).hostname, price: car.price, place: car.city ? [car.city, car.state].filter(Boolean).join(", ") : null, car: rateCard(car, card.u, [], rules.rules, null).name };
    const [rows, saved, memory] = await Promise.all([twinRows(card.u, printed), savePrints(facts, printed), memorySize()]);
    const needsSql = (!rows.ok && rows.reason === "no-table") || (!saved.ok && saved.reason === "no-table");
    const found = rows.ok ? findTwins(printed.map(({ i, print }) => ({ i, print })), rows.value) : { twins: [], stock: [] };
    return json({ ok: true, needsSql, read: printed.length, skipped, failed, memory: needsSql ? null : memory, lines: twinLines({ price: facts.price, place: facts.place, printed: printed.length }, found), compared: rows.ok });
  }

  // "Look for damage in the photos": up to 6 of the listing's photos read by a free vision model, its answer limited to
  // a fixed list of signs and checked in code (the VIN's check digit, the odometer against the ad). Photos are read in
  // memory for this one call and never kept.
  if (body.op === "look") {
    if (!rateLimit(`lens-look:${user.id}`, 6, 10 * 60_000)) return json({ error: "That's 6 photo reads in 10 minutes: wait a few minutes." }, 429);
    const urls = (Array.isArray(body.photos) ? body.photos : []).filter((x): x is string => typeof x === "string" && x.length <= 2_000).slice(0, 12);
    const started = Date.now();
    const { photos, skipped, failed } = await photosForAi(urls, { max: 6, untilMs: started + 12_000 });
    if (!photos.length) return json({ error: skipped && !failed ? "These photos aren't on the listing site's own image host, so VinVerdict doesn't read them." : "Couldn't load the listing's photos just now. Try again." }, 422);
    const r = await aiJson({ messages: photoMessages(photos.map((x) => x.jpeg)), vision: true, validate: checkPhotos(photos.length), maxTokens: 900, deadlineMs: Math.max(10_000, 50_000 - (Date.now() - started)) });
    if (!r.ok) return json({ error: r.reason === "unconfigured" ? "The free AI isn't set up on this server." : "The free AI is busy right now. Try again in a minute." }, 503);
    // The model numbers the photos it was sent; the page names them by their place in the listing.
    const reads = r.data.map((x) => ({ ...x, n: photos[x.n - 1].i + 1 }));
    const findings = photoFindings(reads, { miles: car.miles ?? null, vin: car.vin ?? null });
    return json({ ok: true, read: photos.length, of: urls.length, by: PROVIDER_NAME[r.provider], findings, shows: reads.map((x) => ({ n: x.n, shows: x.shows })) });
  }

  if (body.op === "check") {
    if (!rateLimit(`lens-check:${user.id}`, 8, 10 * 60_000)) return json({ error: "That's 8 full checks in 10 minutes: wait a few minutes." }, 429);
    const searches = await listSearches();
    const covering = searches.ok ? searches.value.filter((s) => s.active && matches(car, s)) : [];
    const started = Date.now();
    const { result: d } = await deepCheck(
      { url: card.u, price: car.price, vin: car.vin, car },
      {
        search: { maxPrice: searches.ok && policyFor(searches.value) ? null : maxAskingFor(rules.rules, car).max },
        zip: covering[0]?.zip ?? null,
        claim: async () => "Lens makes no metered lookup.",
        untilMs: started + 45_000,
        noPrice: "Lens runs the free checks only. For the price check and the car's listing history, open it in VinVerdict and press Check price & history.",
      },
    );
    const policy = searches.ok ? policyFor(searches.value) : null;
    const shown = cappedUnder(policy, withRules(d, rulesUnder(policy, rules.rules)));
    return json({ ok: true, check: { ...shown, decisionText: DECISION_TEXT[shown.decision], headlineText: headlineBody(shown) } });
  }

  // Not interested / Save to Auto search: into the tracker of every Auto search that already has the listing, else of
  // the first active search the car fits (a car none of his searches looks for has nothing to be hidden from).
  const status = body.status === null ? null : TRACK_STATUS.find((x) => x === body.status);
  if (status === undefined) return json({ error: "Unknown tracker status." }, 400);
  const ids = await rowsFor(card.u, car, mine?.ids ?? []);
  if (ids === "none") return json({ error: status === "passed" ? "None of your Auto searches looks for this car, so there's nothing to hide it from." : "None of your Auto searches looks for this car: add one in Auto search (or change My rules) first." }, 409);
  if (ids === "failed") return json({ error: "Couldn't save it just now. Try again." }, 503);
  const was = mine?.track;
  const track: Track = readTrack({ status, quote: was?.quote ?? null, note: was?.note ?? "", history: was?.history ?? null, nicb: was?.nicb ?? null });
  for (const id of ids) {
    const r = await setTrack(id, track);
    if (!r.ok) return json({ error: "Couldn't save it just now. Try again." }, 503);
  }
  return json({ ok: true, tracked: track.status as TrackStatus | null, inSearch: ids.length > 0 });
}


/** Auto search's rows for a listing: the ones it has, else a new row in the first active search the car fits. */
async function rowsFor(u: string, car: MarketCar, have: number[]): Promise<number[] | "none" | "failed"> {
  if (have.length) return have;
  const searches = await listSearches();
  const s = searches.ok ? searches.value.find((x) => x.active && matches(car, x)) : undefined;
  if (!s) return "none";
  const row = toRow(car, sourceOf(u));
  if (!row || !(await upsertFound(s.id, [row])).ok) return "failed";
  const ids = (await knownOf([u])).get(u)?.ids ?? [];
  return ids.length ? ids : "failed";
}

const OWN = new RegExp(LISTING_LINK, "i");
const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").slice(0, max) : "");

/** The seller chat copilot: one Messenger thread about a listing (see the file's comment). */
async function chat(body: { u?: unknown; t?: unknown; seller?: unknown; mine?: unknown; save?: unknown }) {
  const seller = text(body.seller, 8_000);
  const mine = text(body.mine, 4_000);
  const title = text(body.t, 400);
  if (!seller.trim() && !mine.trim()) return json({ error: "Lens didn't find any messages in this chat yet." }, 422);
  let u: string | null = null;
  if (typeof body.u === "string" && body.u) {
    try {
      const url = new URL(body.u);
      u = url.protocol === "https:" && onSite(url.toString()) && OWN.test(url.toString()) ? `${url.origin}${url.pathname}` : null;
    } catch {
      u = null;
    }
    if (!u) return json({ error: "Lens links a chat to a listing on the listing sites only." }, 400);
  }

  // The ad: Auto search's row for the listing when it has one, else what the chat's own title says.
  let row: { id: number; car: MarketCar; price: number; track: Track | null } | null = null;
  if (u) {
    try {
      const db = await createSupabase();
      const { data } = await db.from("found_listings").select("id, car, price, track").eq("url", u).limit(1);
      const r = (data ?? [])[0] as { id: number; car: MarketCar; price: number; track: unknown } | undefined;
      if (r?.car) row = { id: r.id, car: r.car, price: r.price, track: r.track && typeof r.track === "object" ? readTrack(r.track as Parameters<typeof readTrack>[0]) : null };
    } catch {
      row = null;
    }
  }
  const fromTitle = title ? parseListing(title) : null;
  const ad: ChatAd | null = row
    ? { ...row.car, price: row.price }
    : fromTitle?.year && fromTitle.make && fromTitle.model
      ? { year: fromTitle.year, make: fromTitle.make, model: fromTitle.model, hybrid: fromTitle.adHybrid ?? null, price: fromTitle.price, miles: fromTitle.miles, cleanTitle: null, accident: null, seller: null }
      : null;

  const facts = readChat(seller, ad?.price ?? null);
  let decoded: ChatDecode | null = null;
  if (facts.vin) {
    try {
      decoded = await decodeVin(facts.vin);
    } catch {
      decoded = null; // NHTSA down: the VIN shows as "passes the check digit", nothing claimed about it
    }
  }
  const review = reviewChat(ad, facts, decoded, checkReplies(seller, adAsListing(ad)), seller, mine);
  const name = ad?.year && ad.make && ad.model ? carName({ ...(row?.car ?? {}), year: ad.year, make: ad.make, model: ad.model, hybrid: ad.hybrid } as MarketCar) : null;
  const out = { ok: true, ad: ad ? { name, price: ad.price, inSearch: !!row } : null, review, canSave: !!u };
  if (body.save !== true) return json(out);

  // Saved into the car's tracker: his lowest price (when it's under the ad's), the chat line, and "Replied".
  if (!u) return json({ error: "Open the listing from this chat once, so Lens knows which car it is." }, 409);
  const car = row?.car ?? (title ? carOfCard({ u, t: title, g: null }) : null);
  if (!car) return json({ error: "VinVerdict couldn't tell which car this chat is about. Open the listing and use Save to Auto search there first." }, 409);
  const known = await knownOf([u]);
  const ids = await rowsFor(u, { ...car, url: u }, known.get(u)?.ids ?? []);
  if (ids === "none") return json({ error: "None of your Auto searches looks for this car: add one in Auto search (or change My rules) first." }, 409);
  if (ids === "failed") return json({ error: "Couldn't save it just now. Try again." }, 503);
  const was = known.get(u)?.track ?? row?.track ?? null;
  const quote = facts.lowest != null && (ad?.price == null || facts.lowest <= ad.price) ? facts.lowest : (was?.quote ?? null);
  const status: TrackStatus | null = !was?.status || was.status === "contacted" ? "replied" : was.status;
  const track = readTrack({ status, quote, note: noteWithChat(was?.note ?? "", review.note), history: was?.history ?? null, nicb: was?.nicb ?? null });
  for (const id of ids) {
    if (!(await setTrack(id, track)).ok) return json({ error: "Couldn't save it just now. Try again." }, 503);
  }
  const vinSaved = review.vinFits && facts.vin ? (await setFoundVin(ids, facts.vin)).ok : false;
  return json({ ...out, saved: { status: track.status, quote: track.quote, vin: vinSaved } });
}

/**
 * The photo memory grows as he browses: each result card's first photo (a thumbnail), printed and kept for its
 * listing. Up to 40 cards a call, 15 seconds at most; cards on another site's address or with a photo on a host not
 * on the list are skipped. Answers how many were kept (nothing else: the badges already came from `rate`).
 */
async function remember(items: unknown, userId: string) {
  if (!rateLimit(`lens-remember:${userId}`, 30, 10 * 60_000)) return json({ ok: true, kept: 0, wait: true });
  const list = (Array.isArray(items) ? items : []).slice(0, 40).flatMap((x) => {
    const it = (x ?? {}) as { u?: unknown; t?: unknown; i?: unknown };
    if (typeof it.u !== "string" || typeof it.t !== "string" || typeof it.i !== "string" || !onSite(it.u)) return [];
    const card = sentCards([{ u: it.u, t: it.t }], 1)[0];
    const car = card ? carOfCard(card) : null;
    return card && car ? [{ card, car, photo: it.i }] : [];
  }).filter((x, k, all) => all.findIndex((y) => y.photo === x.photo) === k);
  const { printed } = await printPhotos(list.map((x) => x.photo), { max: 40, untilMs: Date.now() + 15_000 });
  const saved = await Promise.all(printed.map((x) => {
    const { card, car } = list[x.i];
    const name = car.year && car.make && car.model ? carName(car) : null;
    return savePrints({ listing: card.u, host: new URL(card.u).hostname, price: car.price, place: car.city ? [car.city, car.state].filter(Boolean).join(", ") : null, car: name }, [{ ...x, i: 0 }]);
  }));
  return json({ ok: true, kept: saved.filter((r) => r.ok).length, needsSql: saved.some((r) => !r.ok && r.reason === "no-table") });
}
