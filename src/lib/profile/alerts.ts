/**
 * The nationwide profile's phone notes. "Promising, still checking" is a flag on an unfinished car (./facts `leadOf`),
 * never a recommendation; "Passed every check" is the shared decision's own pick; "Correction" takes either back. Each
 * offer (a VIN and its seller, however many sites show it) is told once for each material state: its price, whether it
 * passed, and whether its history is in. What was told is kept by supabase/migrations/20261228b_outbox.sql; without it
 * nothing here is sent, because nothing could be corrected. Pure.
 */
import { carName } from "@/lib/deal/market";
import { notADrop } from "@/lib/deal/offers";
import type { Grouped } from "@/lib/searches/best";
import type { Decision } from "@/lib/searches/eligibility";
import { HOLD_HOURS, nextAt, notedPrice, QUIET_UNTIL, quietHours, type DueRow } from "@/lib/push/policy";
import { sameSeller, type Reviewed } from "@/lib/searches/review";
import { listingKey } from "@/lib/searches/run-view";
import { LEAST } from "@/lib/searches/real-price";
import { gatesOf, inOrder, leadOf, outcomeOf, sentence, vinOf, type CarFacts, type Lead } from "./facts";
import { sellerDraft } from "./message";
import type { GateId, Money } from "./types";
import { deliveredWords, LEAD_STATUS } from "./view";

export type NoteKind = "lead" | "best" | "fix";
const HEAD: Record<NoteKind, string> = { lead: "Promising, still checking: ", best: "Passed every check: ", fix: "Correction: " };
/** Which of these notes a title is; null for every other note. */
export const noteKind = (title: string): NoteKind | null => (Object.keys(HEAD) as NoteKind[]).find((k) => title.startsWith(HEAD[k])) ?? null;

/**
 * What a note already on the Alerts page may still say: null while it holds. `row`: its car on the board now; `on`:
 * whether the nationwide rules are on; undefined for any other note. A correction always stands.
 */
export function noteNow(title: string, row: { outcome: string; status: string; reason: string } | null, on: boolean): string | null | undefined {
  const kind = noteKind(title);
  if (!kind) return undefined;
  if (kind === "fix") return null;
  if (!on) return "The nationwide sedan rules are paused, so this car isn't being checked by them";
  if (!row) return "It's no longer among the cars your active searches have found";
  return row.outcome === "best" || (kind === "lead" && row.status === LEAD_STATUS) ? null : row.reason;
}

/** lead and best are worth a note; bad: known against it now; open: nothing to say (research, unread, not confirmed lately). */
export type Flag = "lead" | "best" | "bad" | "open";
export type Standing = { vin: string; seller: string; offer: string; x: Grouped; urls: string[]; price: number; flag: Flag; bad: string | null; lead: Lead; money: Money | null };

/** What a seller goes by: a dealer's name without its company ending, "private", or "?" when no listing says. */
const sellerName = (r: Pick<Reviewed, "car">) =>
  r.car.seller === "private" ? "private" : (r.car.dealer ?? "").toLowerCase().replace(/\b(inc|llc|ltd|co|corp)\b\.?/g, "").replace(/[^a-z0-9]+/g, " ").trim().slice(0, 100) || "?";
const offerId = (vin: string, seller: string) => `${vin}|${seller}`;
const splitOffer = (offer: string) => { const i = offer.indexOf("|"); return { vin: offer.slice(0, i), seller: offer.slice(i + 1) }; };
/** The same VIN from one seller, as far as either listing says who sells it. */
const sameOffer = (a: { vin: string; seller: string }, b: { vin: string; seller: string }) => a.vin === b.vin && (a.seller === b.seller || a.seller === "?" || b.seller === "?");

/** What's known against it now, in words; null when nothing is. Not being confirmed lately, or his own Pass, isn't bad news. */
function badOf(x: Grouped): string | null {
  const { r, decision: d } = x;
  if (r.gone) return "It's no longer listed";
  const g = inOrder(gatesOf(d) ?? []);
  const against = g.find((y) => y.state === "fail") ?? g.find((y) => y.state === "conflict");
  if (against) return against.text;
  return (d.outcome === "excluded" && d.code !== "passed") || d.outcome === "review" ? d.reason : null;
}

const ORDER: Record<Flag, number> = { best: 0, lead: 1, open: 2, bad: 3 };
/** Each offer once, from every decided row: its best-standing listing speaks for it, its mirrors only add their addresses. */
export function standings(decided: Grouped[], facts: (x: Grouped) => CarFacts): Standing[] {
  const byVin = new Map<string, Grouped[]>();
  for (const x of decided) {
    const vin = vinOf(x.r);
    // No VIN, no note: nothing could be matched to it later.
    if (vin) byVin.set(vin, [...(byVin.get(vin) ?? []), x]);
  }
  const out: Standing[] = [];
  for (const [vin, rows] of [...byVin].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    // Named sellers first, by name, so the rows' order never matters. A copy that doesn't name its seller joins the only
    // one it can be, or the one asking the same; between two it speaks for neither, or its price would be put on the wrong offer.
    const sorted = [...rows].sort((a, b) => Number(sellerName(a.r) === "?") - Number(sellerName(b.r) === "?") || (sellerName(a.r) < sellerName(b.r) ? -1 : sellerName(a.r) > sellerName(b.r) ? 1 : a.r.url < b.r.url ? -1 : 1));
    const groups: Grouped[][] = [];
    for (const x of sorted) {
      const same = groups.find((y) => sellerName(y[0].r) === sellerName(x.r));
      const maybe = same || sellerName(x.r) !== "?" ? [] : groups.filter((y) => sameSeller(y[0].r, x.r));
      const g = same ?? (maybe.length === 1 ? maybe[0] : maybe.find((y) => y.some((z) => z.r.price === x.r.price)));
      if (g) g.push(x);
      else if (!maybe.length) groups.push([x]);
    }
    for (const g of groups) {
      const each = g.map((x) => {
        const money = facts(x).money;
        const lead = leadOf(x, money);
        const bad = badOf(x);
        const flag: Flag = bad ? "bad" : outcomeOf(x.decision) === "best" ? "best" : lead.state === "promising" ? "lead" : "open";
        return { x, money, lead, bad, flag };
      }).sort((a, b) => ORDER[a.flag] - ORDER[b.flag] || a.x.r.price - b.x.r.price || (a.x.r.url < b.x.r.url ? -1 : 1));
      const top = each[0];
      const seller = sellerName(g[0].r);
      out.push({ vin, seller, offer: offerId(vin, seller), ...top, price: top.x.r.price, urls: g.flatMap((x) => [x.r.url, ...x.r.alsoOn.map((a) => a.url)]) });
    }
  }
  return out;
}

const HISTORY: GateId[] = ["title", "accidents"];
/**
 * What there is to tell about an offer, as a key: its price to the dollar, promising or passed, what's against it, and
 * whether its title and accident history are in. Not in it: words, scores, dates, sites, the order of anything.
 */
export function materialState(d: Decision, flag: Flag, price: number): string {
  const g = gatesOf(d) ?? [];
  const against = g.filter((x) => x.state === "fail" || x.state === "conflict").map((x) => `${x.id}:${x.state}`).sort().join(",");
  const history = HISTORY.every((id) => g.find((x) => x.id === id)?.state === "pass") ? "history" : "no-history";
  return [flag, Math.round(price), against || "-", history].join("|").slice(0, 280);
}

/** One note that went to his phone, or was being handed to it (collector_outbox_told). */
export type Told = { offer: string; state: string; kind: NoteKind; price: number | null; url: string | null; at: string };
export type OutboxItem = { offer: string; state: string; kind: NoteKind; price: number; url: string | null; title: string; lines: string[]; message: string | null; due_at: string; quiet?: true };

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const https = (url: string) => (/^https:\/\//.test(url) && url.length <= 1_000 ? url : null);
const LINE = 160;
/** Cut at a word, never through one. */
const cut = (t: string, n: number) => (t.length <= n ? t : `${t.slice(0, n - 1).replace(/\s+\S*$/, "")}…`);
/** Every missing proof by name, over as many lines as it takes. */
function missingLines(missing: string[]): string[] {
  const out: string[] = [];
  let line = "Still missing:";
  missing.forEach((m, i) => {
    const word = `${m}${i < missing.length - 1 ? "," : "."}`;
    if (`${line} ${word}`.length > LINE) {
      out.push(line);
      line = word[0].toUpperCase() + word.slice(1);
    } else line = `${line} ${word}`;
  });
  return [...out, line];
}
const titleOf = (kind: NoteKind, r: Reviewed, price: number) => `${HEAD[kind]}${cut(carName(r.car) || "a car", 120 - HEAD[kind].length - 24)}, ${usd(price)}${r.car.miles != null ? `, ${Math.round(r.car.miles / 1_000)}k mi` : ""}`;

function note(s: Standing, kind: "lead" | "best", state: string, dueAt: string): OutboxItem {
  const { r, decision } = s.x;
  const cost = [s.money ? `${deliveredWords(s.money)}.` : null, s.money ? cut(sentence(s.money.comps.text), LINE) : null];
  const lines = kind === "lead" ? [...cost, ...missingLines(s.lead.missing), "Its checks go on by themselves."] : [...cost, "Next: confirm it's still for sale, then see it in person."];
  return { offer: s.offer, state, kind, price: s.price, url: https(r.url), title: titleOf(kind, r, s.price), lines: lines.filter((l): l is string => !!l).slice(0, 6), message: kind === "lead" ? sellerDraft(r, decision) : null, due_at: dueAt };
}
/** Its listing now names another car: what the note said was about a VIN that isn't there any more. */
const OTHER_VIN = "Its listing now shows another VIN, so what was said is no longer about the car on it.";
function correction(s: Standing, was: Told, dueAt: string, why = s.bad!): OutboxItem {
  const said = was.kind === "best" ? "passed every check" : "was promising";
  return {
    offer: was.offer, state: `fix|${was.state}`.slice(0, 300), kind: "fix", price: s.price, url: https(s.x.r.url), title: titleOf("fix", s.x.r, s.price),
    lines: [`An earlier note said it ${said}. That no longer holds.`, cut(sentence(why), LINE)], message: null, due_at: dueAt,
  };
}

/** A car taken back may pass every check again (the bad record was another car's, it was listed again): said at most this often. */
const AGAIN = 2;
/** New notes at most in one go; the rest are still untold, so they come with the next search. */
export const NEW_NOTES = 10;

/**
 * What to queue now. `told`: every note that reached him, newest first. An offer's newest note that said something good
 * is taken back once when something is known against it (one note for a VIN, however many offers it was told as). A good
 * state goes out when it's new for the offer: not one told before, nor the lesser one after the better at the same price.
 * After a correction only passing every check starts over: he was told not to count on it, and that's no longer so.
 */
export function notesFor(all: Standing[], told: Told[], now: Date, tz: string): OutboxItem[] {
  const dueAt = (quietHours(now, tz) ? nextAt(now, tz, QUIET_UNTIL) : now).toISOString();
  const fixes: OutboxItem[] = [];
  const seen = new Set<string>();
  const loud = new Set<string>();
  for (const t of told) {
    if (seen.has(t.offer)) continue;
    seen.add(t.offer);
    if (t.kind === "fix") continue;
    const s = all.find((x) => x.offer === t.offer) ?? all.find((x) => sameOffer(x, splitOffer(t.offer)));
    if (!s) {
      const now = t.url ? all.find((x) => x.vin !== splitOffer(t.offer).vin && x.urls.some((u) => listingKey(u) === listingKey(t.url!))) : undefined;
      if (now) {
        // One listing told of under two seller names is taken back once.
        const once = `${splitOffer(t.offer).vin}|${listingKey(t.url!)}`;
        const f = correction(now, t, dueAt, OTHER_VIN);
        fixes.push(loud.has(once) ? { ...f, quiet: true } : f);
        loud.add(once);
      }
      continue;
    }
    if (s.flag !== "bad") continue;
    const f = correction(s, t, dueAt);
    fixes.push(loud.has(s.vin) ? { ...f, quiet: true } : f);
    loud.add(s.vin);
  }
  const fresh = all.flatMap((s): OutboxItem[] => {
    if (s.flag !== "best" && s.flag !== "lead") return [];
    const mine = told.filter((t) => sameOffer(splitOffer(t.offer), s));
    // Taken back, and what was against it no longer shows but isn't settled either: not promising again on that.
    if (s.flag === "lead" && mine[0]?.kind === "fix") return [];
    const fixes = s.flag === "best" ? mine.filter((t) => t.kind === "fix").length : 0;
    if (fixes > AGAIN) return [];
    const before = (fixes ? mine.slice(0, mine.findIndex((t) => t.kind === "fix")) : mine).filter((t) => t.kind !== "fix");
    // The lowest price he was told: a price that goes up and comes back down isn't news.
    // A number that wasn't the car's price (lib/searches/real-price) isn't one he was told.
    const least = Math.min(...before.map((t) => (t.price != null && t.price >= LEAST * s.price ? t.price : Infinity)));
    // Nor is one a few dollars lower: a real price drop is $100 or more, and not a fee moved out of the price.
    const low = least - s.price >= 100 && !notADrop(s.x.r.car, least, s.price) ? s.price : Math.min(least, before.length ? Infinity : s.price);
    const state = `${materialState(s.x.decision, s.flag, low)}${fixes ? `|again${fixes}` : ""}`;
    if (before.some((t) => t.state === state)) return [];
    if (s.flag === "lead" && before.some((t) => t.kind === "best" && (t.price ?? Infinity) <= s.price)) return [];
    const n = note(s, s.flag, state, dueAt);
    return [fixes ? { ...n, lines: ["An earlier note took this car back. What it named no longer shows.", ...n.lines].slice(0, 6) } : n];
  }).sort((a, b) => Number(b.kind === "best") - Number(a.kind === "best") || a.price - b.price || (a.offer < b.offer ? -1 : 1));
  return [...fixes, ...fresh.slice(0, NEW_NOTES)];
}

/** Whether its cost at home went up by $100 or more since the note was written ("$12,973 to $13,359 delivered (estimate)."). */
function costsMoreNow(n: DueRow, m: Money | null): boolean {
  const line = Array.isArray(n.lines) ? n.lines.find((l): l is string => typeof l === "string" && / delivered \(estimate\)/.test(l)) : undefined;
  const said = line?.split(" delivered")[0].match(/\$[\d,]+/g)?.map((x) => Number(x.replace(/[$,]/g, "")));
  if (!said?.length || !m) return false;
  return m.delivered.low - said[0] >= 100 || (said[1] != null && (m.delivered.high ?? Infinity) - said[1] >= 100);
}

/**
 * These notes, judged again right before they're sent: one goes only while what it says is still so. `standing` null: the
 * cars couldn't be judged, so every one waits. A good note that lacks only a read waits up to HOLD_HOURS; one with
 * something against it, a price or a cost at home that went up (a required fee read since), or a newer note for its offer is closed unsent, and so was never told.
 */
export function sortNotes(due: DueRow[], standing: Standing[] | null, now: Date): { close: number[]; hold: number[] } {
  const out = { close: [] as number[], hold: [] as number[] };
  const mine = due.flatMap((n) => { const kind = noteKind(n.title); return kind && n.kind !== "shared" ? [{ n, kind }] : []; });
  if (!standing) return { close: [], hold: mine.map((x) => x.n.id) };
  const at = new Map(standing.flatMap((s) => s.urls.map((u) => [listingKey(u), s] as const)));
  const newest = new Map<string, number>();
  const of = (n: DueRow) => (n.url ? at.get(listingKey(n.url)) : undefined);
  for (const { n, kind } of mine) { const s = of(n); if (s && kind !== "fix") newest.set(s.offer, Math.max(newest.get(s.offer) ?? 0, n.id)); }
  for (const { n, kind } of mine) {
    const s = of(n);
    const told = notedPrice(n);
    if (!s) out.close.push(n.id);
    else if (kind === "fix") { if (s.flag !== "bad" && !(Array.isArray(n.lines) && n.lines.includes(OTHER_VIN))) out.close.push(n.id); }
    else if (s.flag === "bad" || newest.get(s.offer) !== n.id || (told != null && s.price - told >= 100) || costsMoreNow(n, s.money) || (kind === "lead" && s.flag === "best")) out.close.push(n.id);
    else if (s.flag !== kind) (now.getTime() - Date.parse(n.created_at) < HOLD_HOURS * 3_600_000 ? out.hold : out.close).push(n.id);
  }
  return out;
}
