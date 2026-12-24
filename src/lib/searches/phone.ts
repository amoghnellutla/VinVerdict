/**
 * The phone notifications a collector run sends (Amogh, 2026-12-12). Pure.
 *
 * - Urgent, right away: a deep check that says Strong candidate, a Great deal with everything verified (a VIN NHTSA
 *   confirms, a clean title, no accident mentioned), and (Amogh, 2026-12-22) a Good deal with the same checks that is
 *   under 100,000 miles with its clean title on record (`sendNow`). Silent at night (the collector picks the sound).
 * - The rest goes in a 12 PM digest: deep checks worth a closer look, and new cars worth a look. A Skip is never sent.
 *
 * His layout: the car on top, then only the facts that decide it, one per line, "Label: value":
 *   Strong candidate: 2019 Camry Hybrid LE
 *   Title: Clean (verified)
 *   Price: $15,000 (fair $14.2k–15.8k)
 *   Color: Black
 *   Miles: 100k
 * A line whose fact isn't known is left out; "verified" only for a record (a history report, Carfax via a dealer feed),
 * never for the ad's own word.
 */

import { carName } from "@/lib/deal/market";
import type { DeepResult } from "./deep-result";
import { cleanTitleFrom, newAccountDoubt, newGoodDeals, phoneWorthy, sellerMessage, type Reviewed } from "./review";
import type { RunView } from "./run-view";

export type PhoneNote = { title: string; lines: string[]; url: string };
export type DigestItem = { line: string; url: string };
export type PhoneNotes = { urgent: PhoneNote[]; digest: DigestItem[] };

const k = (n: number) => `$${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
const dollars = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
/** "2016 Toyota Camry Hybrid XLE" → "2016 Camry Hybrid XLE": the make is known from the model. */
export const shortName = (name: string) => name.replace(/^(\d{4}) (?:Toyota|Honda) /, "$1 ").trim();
/** 100,000 → "100k"; 97,400 → "97k"; under 1,000 as it is. */
export const milesShort = (m: number | null | undefined) => (m == null || !(m >= 0) ? null : m >= 1000 ? `${Math.round(m / 1000)}k` : String(Math.round(m)));
const colorWord = (c: string | null | undefined) => {
  const t = (c ?? "").trim();
  return t && t.length <= 30 && !/^(n\/?a|unknown|other|-)$/i.test(t) ? t[0].toUpperCase() + t.slice(1).toLowerCase() : null;
};

/** The title line: "Clean (verified)" only for a record; the ad's word is the seller's. */
export function titleWords(status: "clean" | "branded" | "unknown", verified: boolean): string {
  return status === "clean" ? (verified ? "Clean (verified)" : "Clean (seller says, not verified)") : status === "branded" ? "Branded" : "Not on record yet";
}

function note(head: string, name: string, f: { title: string; price: number; fair: [number, number] | null; color: string | null; miles: number | null }, url: string): PhoneNote {
  const lines = [
    `Title: ${f.title}`,
    `Price: ${dollars(f.price)}${f.fair ? ` (fair ${k(f.fair[0])}–${k(f.fair[1]).slice(1)})` : ""}`,
    colorWord(f.color) ? `Color: ${colorWord(f.color)}` : null,
    milesShort(f.miles) ? `Miles: ${milesShort(f.miles)}` : null,
  ].filter((x): x is string => !!x);
  return { title: `${head}: ${shortName(name)}`, lines, url };
}

/** A deep check's answer as a note (Strong candidate, urgent). */
export function deepNote(d: DeepResult): PhoneNote {
  return note("Strong candidate", d.name, {
    title: titleWords(d.fit.title.status, d.fit.title.from === "your history report"),
    price: d.price,
    fair: d.money ? [d.money.low, d.money.high] : null,
    color: d.fit.color,
    miles: d.miles ?? null,
  }, d.url);
}

/**
 * Whether a new deal goes to the phone right away: a Great deal with everything verified (`phoneWorthy`), or (Amogh,
 * 2026-12-22) a Good deal with the same checks, under 100,000 miles (known, never assumed), whose clean title is on
 * record: his history report, or Carfax through a dealer feed. The ad's own "clean title" isn't enough here.
 */
export function sendNow(r: Reviewed): boolean {
  if (!phoneWorthy(r)) return false;
  if (r.tier === "great") return true;
  const from = cleanTitleFrom(r);
  const miles = r.car.miles;
  return r.tier === "good" && miles != null && miles > 0 && miles < 100_000 && (from === "you" || from === "carfax");
}

/** A new deal that goes now (`sendNow`), as a note (urgent). */
export function dealNote(r: Reviewed, head = "Great deal"): PhoneNote {
  const from = cleanTitleFrom(r);
  return note(head, carName(r.car), {
    title: from ? titleWords("clean", from !== "listing") : titleWords("unknown", false),
    price: r.price,
    fair: null,
    color: r.car.color,
    miles: r.car.miles,
  }, r.url);
}

const DIGEST_HEAD: Record<string, string> = { "closer-look": "Closer look", great: "Great deal", good: "Good deal", fair: "Worth a look" };

/** One digest line: "Closer look: 2017 Accord Hybrid EX-L, $13,300 (fair $12.1k–13.9k), 118k mi, clean title (seller says)". */
export function digestLine(head: string, name: string, price: number, fair: [number, number] | null, miles: number | null, title: string | null): string {
  return [
    `${head}: ${shortName(name)}`,
    `${dollars(price)}${fair ? ` (fair ${k(fair[0])}–${k(fair[1]).slice(1)})` : ""}`,
    milesShort(miles) ? `${milesShort(miles)} mi` : null,
    title ? `${title[0].toLowerCase()}${title.slice(1)}` : null,
  ].filter(Boolean).join(", ");
}

/**
 * What a run sends to the phone: its own deep checks (`deep`, made during the run) and the new cars worth a look
 * (`view.worth` first found since `since`). A car with a deep check isn't also listed as worth a look.
 */
export function phoneNotes(deep: DeepResult[], view: RunView, since: string): PhoneNotes {
  const t = Date.parse(since);
  const ran = deep.filter((d) => Date.parse(d.at) >= t);
  // A deep check with a buyer's report (v2) is its own note, kept with the report when it's made: not twice.
  const mine = ran.filter((d) => d.decision !== "skip" && !d.report);
  const checked = new Set(ran.map((d) => d.url));
  const urgent: PhoneNote[] = mine.filter((d) => d.decision === "strong").map(deepNote);
  const digest: DigestItem[] = mine.filter((d) => d.decision === "closer-look").map((d) => ({
    line: digestLine(DIGEST_HEAD["closer-look"], d.name, d.price, d.money ? [d.money.low, d.money.high] : null, d.miles ?? null,
      d.fit.title.status === "clean" ? `clean title (${d.fit.title.from === "your history report" ? "verified" : "seller says"})` : null),
    url: d.url,
  }));
  for (const c of view.worth) {
    const r = c.r!;
    // A new account selling well under typical is never a phone alert, not even in the digest (review NEW_ACCOUNT_FLAG).
    if (!Number.isFinite(t) || Date.parse(r.firstSeen) < t || checked.has(r.url) || newAccountDoubt(r)) continue;
    if (sendNow(r)) urgent.push(dealNote(r, r.tier === "great" ? "Great deal" : "Good deal"));
    else {
      const from = cleanTitleFrom(r);
      digest.push({ line: digestLine(DIGEST_HEAD[r.tier ?? "fair"] ?? "Worth a look", carName(r.car), r.price, null, r.car.miles, from ? `clean title (${from === "listing" ? "seller says" : "verified"})` : null), url: r.url });
    }
  }
  return { urgent: urgent.slice(0, 5), digest: digest.slice(0, 20) };
}

/**
 * The Craigslist fast lane's notes (lib/searches/fast-lane): of the cars the PC just found minutes after they were
 * posted (`urls`), a deal that goes now (`sendNow`: a verified Great deal, or a Good one under 100k miles with a clean title on record) goes as "Just listed", with when it was posted (the PC
 * reads the post's own time) and where; the other new good deals wait for the 12 PM digest like any run's. The same
 * bar as a run's notes (`newGoodDeals`, `phoneWorthy`): nothing that only looks cheap.
 */
export function fastNotes(reviewed: Reviewed[], urls: Set<string>, posted: Record<string, number>, tz: string): PhoneNotes {
  const fresh = new Set(newGoodDeals(reviewed.filter((r) => urls.has(r.url)), "1970-01-01T00:00:00Z").map((d) => d.url));
  const urgent: PhoneNote[] = [];
  const digest: DigestItem[] = [];
  for (const r of reviewed) {
    if (!fresh.has(r.url) || newAccountDoubt(r)) continue;
    if (sendNow(r)) {
      const n = dealNote(r, "Just listed");
      const at = posted[r.url];
      const where = [r.car.city, r.car.state].filter(Boolean).join(", ");
      const when = at ? new Date(at * 1000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }) : null;
      if (when || where) n.lines.push(`Posted${when ? ` ${when}` : ""}${where ? ` in ${where}` : ""}`);
      urgent.push(n);
    } else {
      const from = cleanTitleFrom(r);
      digest.push({ line: digestLine(DIGEST_HEAD[r.tier ?? "fair"] ?? "Worth a look", carName(r.car), r.price, null, r.car.miles, from ? `clean title (${from === "listing" ? "seller says" : "verified"})` : null), url: r.url });
    }
  }
  return { urgent: urgent.slice(0, 5), digest: digest.slice(0, 20) };
}

/** The seller message for each of these cars, from the search's own reviewed cars (the same words as the page's). */
export function messagesFor(urls: string[], all: Reviewed[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const url of urls) {
    const r = all.find((x) => x.url === url);
    if (r) out[url] = sellerMessage(r, all.filter((x) => x.searchId === r.searchId), () => null);
  }
  return out;
}

/**
 * The message to send each noted car's seller, ready to copy from the phone (what's missing first: the VIN, a photo of
 * the title, accidents), by listing address. The same words the Auto search page offers.
 */
export function noteMessages(notes: PhoneNotes, view: RunView): Record<string, string> {
  const all = [...view.worth, ...view.askTitle].map((c) => c.r).filter((r): r is Reviewed => !!r);
  return messagesFor([...notes.urgent.map((n) => n.url), ...notes.digest.map((d) => d.url)], all);
}
