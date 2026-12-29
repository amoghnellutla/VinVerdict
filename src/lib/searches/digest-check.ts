/**
 * The PC collector's waiting phone notes, checked again right before they're sent (app/api/collector op "digest").
 * The PC keeps its own list for the 12 PM ntfy digest, and on Dec 25 it sent "Worth a look: 2014 Accord Hybrid Touring
 * ... clean title (seller says)" hours after the rules had stopped allowing that car. Now it sends only what this
 * answers "backed", in the words made here from today's rows, by the same rules as a queued Web Push note
 * (lib/searches/run-view `withdrawn` and `notBacked`): no rule of its own. Pure.
 */

import { carName } from "@/lib/deal/market";
import type { BuyerPolicy } from "@/lib/profile/policy";
import { decide, twinsByVin } from "./eligibility";
import { digestLine } from "./phone";
import type { Reviewed } from "./review";
import type { DeepOf } from "./deep-lookup";
import { backing, listingKey, withdrawn } from "./run-view";

/** As many as the PC's list holds. */
export const DIGEST_MAX = 40;

/** One waiting note: its listing, the price it says, and whether it recommends the car or says what's missing ("To check: ..."). */
export type DigestAsk = { url: string; price: number; kind: "recommend" | "check" };
/**
 * `backed`: send `line` now. `dropped`: never send it, `reason` says why. `unconfirmed`: something couldn't be read,
 * so nothing is known either way: don't send, ask again later.
 */
export type DigestAnswer = { url: string; state: "backed" | "dropped" | "unconfirmed"; reason: string; line: string | null; price: number | null };

/** The PC's items, checked: null when it isn't a list; an item that isn't understood is left out (and so gets no answer). */
export function cleanDigest(raw: unknown): DigestAsk[] | null {
  if (!Array.isArray(raw)) return null;
  const out = new Map<string, DigestAsk>();
  for (const x of raw.slice(0, DIGEST_MAX)) {
    const { url, price, kind } = (x ?? {}) as Record<string, unknown>;
    if (typeof url !== "string" || url.length > 1_000 || !/^https:\/\//.test(url) || !URL.canParse(url)) continue;
    if (typeof price !== "number" || !Number.isInteger(price) || price < 1 || price > 1_000_000) continue;
    if (kind !== "recommend" && kind !== "check") continue;
    if (!out.has(url)) out.set(url, { url, price, kind });
  }
  return [...out.values()];
}

const HEAD = { great: "Great deal", good: "Good deal", fair: "Worth a look", overpay: "Worth a look" } as const;
const usd = (n: number) => `$${n.toLocaleString("en-US")}`;

/**
 * Each item's answer. `reviewed`: his searches' rows reviewed now, or null when any of them couldn't be read. `deepOf`: the
 * deep checks' answers with his rules applied, as every surface has them; null when they or his rules couldn't be read
 * (then nothing can be recommended, and nothing is dropped for it either).
 */
export function digestCheck(items: DigestAsk[], reviewed: Reviewed[] | null, deepOf: DeepOf | null = null, policy: BuyerPolicy | null = null): DigestAnswer[] {
  const answer = (url: string, state: DigestAnswer["state"], reason: string, line: string | null = null, price: number | null = null): DigestAnswer => ({ url, state, reason: reason.slice(0, 200), line, price });
  // The nationwide rules send their own notes (lib/profile/alerts): one queued by the old rules isn't sent beside them.
  if (policy) return items.map((x) => answer(x.url, "dropped", "The nationwide sedan rules send their own notes"));
  if (!reviewed) return items.map((x) => answer(x.url, "unconfirmed", "Your saved searches couldn't be read"));
  const urls = items.map((x) => x.url);
  const gone = withdrawn(urls, reviewed, new Map(items.map((x) => [x.url, x.price])));
  const no = backing(urls, reviewed, deepOf ?? undefined);
  const twins = twinsByVin([{ reviewed }]);
  return items.map(({ url, price, kind }) => {
    const out = gone.get(url);
    if (out) return answer(url, "dropped", out);
    const key = listingKey(url);
    const rows = reviewed
      .filter((r) => [r.url, ...r.alsoOn.map((a) => a.url)].some((u) => listingKey(u) === key))
      .map((r) => ({ r, d: decide(r, { twins: twins.get((r.vin ?? r.car.vin ?? "").toUpperCase()), deep: deepOf?.(r) }) }));
    const why = no.get(url)?.why;
    if (!rows.length) return answer(url, "dropped", why ?? "No longer among the cars that fit your searches");
    // The verdict is `notBacked`'s; the row only gives the words.
    const pick = !why;
    const { r, d } = rows.find((x) => x.d.outcome === (pick ? "best" : "checking")) ?? rows[0];
    if (why) {
      // NHTSA or the AI didn't answer in time: the car isn't worse than it was, it just can't be judged now.
      if (d.outcome === "checking" && r.vinStatus === "no-answer") return answer(url, "unconfirmed", "NHTSA hasn't answered for this VIN yet");
      if (kind === "recommend" && no.get(url)!.wait) return answer(url, "unconfirmed", deepOf ? d.reason : "Its deep check, or your rules, couldn't be read");
      if (kind === "recommend" || d.outcome !== "checking") return answer(url, "dropped", why);
    }
    // The car can be shown from its copy on another site, at that copy's price.
    if (r.price - price >= 100) return answer(url, "dropped", `The price went up since this note: ${usd(price)} then, ${usd(r.price)} now`);
    // A clean title is said only from a record or a history summary, never on the seller's word.
    const title = d.title.state === "record" || d.title.state === "summary" ? d.title.text : null;
    const line = pick
      ? digestLine(HEAD[r.tier ?? "fair"], carName(r.car), r.price, null, r.car.miles, title)
      : digestLine("To check", carName(r.car), r.price, null, r.car.miles, d.reason);
    return answer(url, "backed", pick ? "Still recommended" : "Still worth checking", line, r.price);
  });
}
