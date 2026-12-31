import type { AskRow, CheckingRow, HeldLists, ReviewRow } from "@/components/searches/HeldBoard";
import { carName } from "@/lib/deal/market";
import { mi, usd } from "@/lib/format";
import { zipToState } from "@/lib/geo/zip";
import { recommends } from "@/lib/push/policy";
import { askFirst, carKey, movedPicks, ruledOut, type Grouped } from "@/lib/searches/best";
import { placeAndCost, twinsOf, type BoardItem, type BoardView } from "@/lib/searches/board-view";
import { optionsOf, type DeepAnswers } from "@/lib/searches/car-options";
import { carReport, reviewCard } from "@/lib/searches/car-report";
import type { DeepOf } from "@/lib/searches/deep-lookup";
import { headlineBody } from "@/lib/searches/deep-result";
import { freeReport } from "@/lib/searches/eligibility";
import { goneText } from "@/lib/searches/listed";
import { noLongerListed } from "@/lib/searches/listed-plan";
import { byCarKey, sellerMessage, titleDoubt, type Reviewed } from "@/lib/searches/review";
import { reportHref } from "@/lib/searches/run-view";

/**
 * The held page's lists, from the same decisions and counts as the board (lib/searches/board-view). `notes`: VinVerdict's
 * own earlier notes, for the cars it once recommended that aren't picks now. Pure.
 */
export function heldLists({ items, deep, deepOf, view, notes, now }: {
  items: BoardItem[];
  deep: DeepAnswers;
  deepOf: DeepOf;
  view: Pick<BoardView, "groups" | "counts">;
  notes: { kind: string; title: string; url: string | null; created_at: string }[];
  now: Date;
}): HeldLists {
  const { groups, counts } = view;
  const opts = (r: Reviewed) => optionsOf(r, deep, now);
  const zipOf = new Map(items.map((i) => [i.search.id, i.zip]));
  const stateOf = (x: Pick<Grouped, "search">) => zipToState(zipOf.get(x.search.id) ?? "") ?? null;
  const nameOf = (r: Reviewed) => carName(r.car) || "This car";
  const base = (x: Pick<Grouped, "search" | "r">) => ({ key: `${x.search.id}:${x.r.id}`, name: nameOf(x.r), url: x.r.url, ...opts(x.r) });
  // No "under a typical price" for any of them: a comparison needs a settled cash price and a known history.
  const meta = (x: Pick<Grouped, "search" | "r">) => [x.r.car.miles != null ? mi(x.r.car.miles) : "miles not shown", placeAndCost(x.r, zipOf.get(x.search.id) ?? null).place].filter(Boolean).join(", ");

  // The concern first, the facts with their sources, this VIN's own prices, one action.
  const reviewRow = (x: Grouped): ReviewRow => ({ ...base(x), meta: meta(x), ...reviewCard({ r: x.r, decision: x.decision, twins: twinsOf(items, x.r), state: stateOf(x) }), report: reportHref(x.r) });
  const checkingRow = (x: Grouped): CheckingRow => ({ ...base(x), money: `${usd(x.r.price)} asking`, meta: meta(x), reason: x.decision.reason, action: x.decision.action, tally: x.decision.tally, offers: x.decision.price.card, report: reportHref(x.r), free: freeReport(x.r) });
  const askRow = ({ search, r }: Pick<Grouped, "search" | "r">): AskRow => {
    const { otdAt } = placeAndCost(r, zipOf.get(search.id) ?? null);
    const total = (price: number) => {
      const o = otdAt(price);
      return o ? Math.round(o.total) : null;
    };
    return { ...base({ search, r }), id: r.id, track: r.track ?? null, money: usd(r.price), meta: meta({ search, r }), titleFirst: titleDoubt(r), message: sellerMessage(r, items.find((i) => i.search.id === search.id)?.reviewed ?? [], total) };
  };
  // Cars that lack only the deep check come under their own heading (the next checks are theirs).
  const ready = new Set(groups.ready);
  // Cars VinVerdict's own earlier notes recommended that aren't picks now.
  const noted = notes.filter((n) => n.kind !== "shared" && recommends(n.title)).map((n) => ({ title: n.title, url: n.url, at: n.created_at }));
  // Each car once, still for sale and not ruled out, the cheapest against its kind first.
  const claims = new Set<string>();
  const claimed = groups.every
    .filter((x) => x.decision.title.state === "seller" && x.decision.outcome === "checking" && !claims.has(carKey(x.r)) && !!claims.add(carKey(x.r)))
    .sort((a, b) => (b.r.below ?? -Infinity) - (a.r.below ?? -Infinity) || byCarKey(a.r, b.r));
  return {
    said: claimed.slice(0, 12).map(checkingRow),
    finish: groups.finish.map((x) => ({ ...base(x), money: usd(x.r.price), meta: meta(x), summary: x.summary, action: x.decision.action, offers: x.decision.price.card, free: x.free, paste: `${reportHref(x.r)}#paste`, message: carReport({ r: x.r, decision: x.decision, twins: twinsOf(items, x.r), state: stateOf(x), now }).message, report: reportHref(x.r) })),
    titles: groups.titles.slice(0, 8).map((x) => ({ ...base(x), money: usd(x.r.price), meta: meta(x), summary: `${x.decision.reason}.`, action: freeReport(x.r) ? "Open the dealer's free report and paste it here" : x.decision.action, offers: x.decision.price.card, free: freeReport(x.r), paste: `${reportHref(x.r)}#paste`, message: carReport({ r: x.r, decision: x.decision, twins: twinsOf(items, x.r), state: stateOf(x), now }).message, report: reportHref(x.r) })),
    ready: groups.ready.slice(0, 8).map(checkingRow),
    review: groups.review.slice(0, 6).map(reviewRow),
    checking: groups.checking.filter((x) => !ready.has(x)).slice(0, 8).map(checkingRow),
    hurt: groups.hurt.slice(0, 6).map(reviewRow),
    ask: askFirst(items).map(askRow),
    moved: movedPicks(noted, groups.every, now).slice(0, 12).map((m) => ({ key: m.key, name: `${nameOf(m.r)}, ${usd(m.r.price)}`, was: m.was, on: new Date(m.on).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" }), now: m.now, report: reportHref(m.r), url: m.r.url, ...opts(m.r) })),
    ruledOut: ruledOut(items, deepOf).map((x) => ({ ...base(x), key: x.deep.key, name: `${nameOf(x.r)}, ${usd(x.r.price)}`, why: headlineBody(x.deep) || x.deep.reasons[0] || "the deep check said skip" })),
    excluded: groups.excluded.filter((x) => x.deep?.decision !== "skip").slice(0, 12).map((x) => ({ ...base(x), name: `${nameOf(x.r)}, ${usd(x.r.price)}`, why: x.decision.reason, report: reportHref(x.r) })),
    gone: noLongerListed(items).map((x) => ({ ...base(x), money: usd(x.r.price), when: goneText(x.r.gone!), url: x.r.gone!.url, urls: [x.r.url, ...x.r.alsoOn.map((a) => a.url)] })),
    // Out of every car with that outcome, the same counts the board gives.
    totals: { review: counts.review - groups.titles.length, titles: groups.titles.length, ready: groups.ready.length, checking: counts.checking - groups.ready.length, hurt: groups.hurt.length, excluded: counts.excluded - groups.hurt.length, said: claimed.length },
  };
}
