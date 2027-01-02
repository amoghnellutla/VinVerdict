/**
 * have-a-look-audit.md (2027-01-01): what "Have a look" holds and why, before and after, for whoever checks the code.
 * It asks every surface that names these cars the same question (the board's counts, the lists the page draws, "Ask about
 * your cars", a car's own report) and fails when two of them disagree, when a car with a no-accident record has no place,
 * when a positive label has no record under it, or when the low-budget search is missing. How many cars are recommended is
 * never a reason to fail. Private by design: a car is its year, model, miles, price and a ten-character key, never a VIN,
 * an address, a seller or a word of an ad. Server only (hashing); it reads nothing and saves nothing.
 */
import { createHash } from "node:crypto";
import { askedCars } from "@/lib/assistant/cars-from";
import { mi, usd } from "@/lib/format";
import { GROUP_NAME, inBoardOrder, lookView, SECTION_NAME, statusWords, type LookInput, type Ordered } from "./look";
import { RANK_VERSION, WEIGHT } from "./look-rank";
import { entriesOf, listOf, PART_TEXT, PARTS, type Part } from "./look-state";
import { cleanRecord, HIGH_MILES, type Place, type Section } from "./place";
import type { Reviewed } from "./review";

/** One job in line: what it waits for, since when. */
export type LookTask = { state: string; at: string; name?: string };
export type LookState = { at: string; code: string; rank: string; counts: Record<Section, number>; groups: Record<string, number>; /** Each car's place, by its key. */ places: Record<string, string> };
export type LookAuditInput = Pick<LookInput, "decided" | "now" | "where" | "queued" | "target"> & {
  /** The code it was made with, and what the data is. */
  code: string;
  data: string;
  /** The last one's `state`: what changed since is worked out from it. */
  was?: LookState | null;
  /** Jobs waiting for a check; null when nobody said. */
  tasks?: LookTask[] | null;
  /** Cars that came back since they were held, as the PC reported them; null when nobody said. */
  recovered?: number | null;
  /** The low-budget nationwide search: when it last read a page, or null when there's none. */
  budget: { last: string } | null;
};
export type LookAudit = { md: string; problems: string[]; state: LookState };

export const offerKey = (url: string) => createHash("sha256").update(url).digest("hex").slice(0, 10);
/** What a reason may carry that names a car, a page or a person. */
const PRIVATE: [RegExp, string][] = [
  [/(?:https?:\/\/|www\.)\S+/gi, "(link)"], [/\b(?=[A-HJ-NPR-Z0-9]*\d)(?=[A-HJ-NPR-Z0-9]*[A-Z])[A-HJ-NPR-Z0-9]{17}\b/gi, "(VIN)"], [/\b[\w.+-]+@[\w-]+\.\w+\b/g, "(email)"],
  [/(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}\b/g, "(phone)"], [/\b(?:[a-z0-9-]+\.)+(?:com|net|org|biz|info|us|auto|cars|example)\b/gi, "(site)"], [/"[^"]{1,300}"/g, "(its ad's words)"],
];
const redact = (t: string) => PRIVATE.reduce((s, [re, to]) => s.replace(re, to), t).replace(/[|\n]/g, " ");

const nameOf = (r: Reviewed) => [r.car.year, r.car.model, r.car.hybrid && !/hybrid/i.test(r.car.model ?? "") ? "Hybrid" : null].filter(Boolean).join(" ") || "A car";
const placeText = (p: Place) => (p.group ? GROUP_NAME[p.group] : p.apart ? "Held: records disagree" : SECTION_NAME[p.section]);
const tally = (xs: string[]): [string, number][] => [...xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
const table = (head: string[], rows: (string | number)[][]) => (rows.length ? [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n") : "None.");
const round = (v: number) => Math.round(v);

/** Every history summary kept for a car, straight from its stored listings and the reports he attached: not what the rule made of them. */
function summaries(offers: Ordered["offers"]) {
  const vin = (offers[0].x.r.vin ?? offers[0].x.r.car.vin ?? "").toUpperCase();
  const all = offers.flatMap((o) => [o.x.r, ...(o.x.r.merged ?? [])]);
  const own = (v: string | null | undefined) => !v || !vin || v.toUpperCase() === vin;
  return [...all.flatMap((r) => (r.car.history && own(r.car.history.vin) ? [r.car.history] : [])), ...all.flatMap((r) => (r.track?.reports ?? []).filter((a) => own(a.vin)).map((a) => a.facts)), ...all.flatMap((r) => r.past ?? [])];
}

export function lookAudit(i: LookAuditInput): LookAudit {
  const problems: string[] = [];
  const bad = (t: string) => void problems.push(t);
  const cars = inBoardOrder(i.decided, i.now, i.where);
  const view = lookView(i);
  const lead = (c: Ordered) => c.offers[0];
  const keyOf = (c: Ordered) => offerKey(lead(c).x.r.url);
  const short = (c: Ordered) => `${keyOf(c)} ${nameOf(lead(c).x.r)}, ${c.rank.miles != null ? mi(c.rank.miles) : "miles not stated"}, ${usd(lead(c).x.r.price)}`;
  const byVin = new Map(cars.map((c) => [c.rank.key, c]));
  const d = (c: Ordered) => { const x = lead(c).x.decision; return x.behind ? { ...x, ...x.behind } : x; };

  // One place a car, and every car counted.
  const counts = { best: 0, look: 0, waiting: 0, investigating: 0, excluded: 0 } as Record<Section, number>;
  for (const c of cars) counts[lead(c).p.section]++;
  if (JSON.stringify(counts) !== JSON.stringify(view.counts)) bad(`The board counts ${JSON.stringify(view.counts)}, its cars say ${JSON.stringify(counts)}`);
  if (byVin.size !== cars.length) bad(`${cars.length - byVin.size} cars are in more than one place`);

  // What the page draws, with no filter on: each row in one list, and no row in none.
  const list = listOf(view, "default");
  const drawn = new Map<string, Part[]>();
  for (const part of PARTS) for (const e of entriesOf(list, [], part, i.now)) if (e.row) drawn.set(e.key, [...(drawn.get(e.key) ?? []), part]);
  const differ: string[] = [];
  for (const r of view.rows) {
    const c = byVin.get(r.key);
    const on = drawn.get(r.key) ?? [];
    if (!c) { differ.push(`a row of the board isn't one of its cars`); continue; }
    if (on.length !== 1) differ.push(`${keyOf(c)} is drawn in ${on.length} lists`);
    if (r.section !== lead(c).p.section || r.group !== lead(c).p.group) differ.push(`${keyOf(c)} is ${placeText(lead(c).p)} by its record and ${r.group ? GROUP_NAME[r.group] : SECTION_NAME[r.section]} on the board`);
  }
  // "Ask about your cars" and a car's own report read the same cars again.
  const asked = askedCars(i.decided, i.now, i.where);
  if (asked.length !== cars.length) differ.push(`the board has ${cars.length} cars and the questions see ${asked.length}`);
  asked.forEach((a, k) => {
    const c = cars[k];
    if (!c || a.url !== lead(c).x.r.url) return void differ.push(`the questions have another car at place ${k + 1}`);
    const { p } = lead(c);
    if (a.section !== p.section || a.group !== p.group || a.high !== c.rank.high || a.first !== (c.first === true)) differ.push(`${keyOf(c)} is placed otherwise for the questions`);
    if ((a.accidents === "none") !== cleanRecord(d(c))) differ.push(`${keyOf(c)}: the questions say "${a.accidents}" of its accidents`);
    if (p.section !== "best" && !statusWords(p).startsWith(placeText(p.group ? p : { ...p, apart: false }))) differ.push(`${keyOf(c)}: its own report names another place`);
  });
  const order = view.rows.filter((r) => r.section !== "waiting").map((r) => r.key).join();
  if (order !== cars.filter((c) => lead(c).p.section === "look" || lead(c).p.group).map((c) => c.rank.key).join()) differ.push("the board's order isn't the shared order");
  for (const t of differ) bad(`Surfaces disagree: ${t}`);

  // Every car whose record says no accidents has a place, and no other car carries the label.
  const records = cars.filter((c) => cleanRecord(d(c)));
  const placed = new Map(view.records.map((r) => [r.key, r]));
  for (const c of records) if (!placed.get(c.rank.key)?.where || !placed.get(c.rank.key)?.why) bad(`${keyOf(c)} has a no-accident record and no place or reason`);
  if (placed.size !== records.length) bad(`${records.length} cars have a no-accident record and the page lists ${placed.size}`);
  for (const r of view.rows) {
    const c = byVin.get(r.key);
    if (!c) continue;
    const label = r.cleanHistory || r.section === "look" || r.group === "pending" || r.words.some((w) => /^no accidents/i.test(w.text));
    if (!label) continue;
    // Asked of what's stored, not of the rule that made the label.
    const kept = summaries(c.offers);
    if (!kept.some((h) => h.accidents === 0 && h.provider)) bad(`${keyOf(c)} says "No accidents reported" and no stored report of this VIN does`);
    if (kept.some((h) => (h.accidents ?? 0) > 0)) bad(`${keyOf(c)} says "No accidents reported" and a stored report of this VIN has one`);
    if (r.words.some((w) => w.text === "History unconfirmed")) bad(`${keyOf(c)} is called both unconfirmed and clean`);
  }
  for (const r of view.rows) if (/accident-free|no accidents\b(?! (?:reported|were reported|, other))/i.test(JSON.stringify([r.words, r.why]))) bad(`A row words its history as a promise`);
  if (!i.budget) bad("The low-budget nationwide search is missing: no run of it was given");

  // What is on the page.
  const miles = view.rows.flatMap((r) => (r.sort.miles != null ? [r.sort.miles] : [])).sort((a, b) => a - b);
  const median = miles.length ? (miles[(miles.length - 1) >> 1] + miles[miles.length >> 1]) / 2 : null;
  const front = cars.filter((c) => view.rows.some((r) => r.key === c.rank.key) && lead(c).p.section !== "waiting");
  const state: LookState = {
    at: i.now.toISOString(), code: i.code, rank: RANK_VERSION, counts, groups: { ...view.groups, high: view.rows.filter((r) => r.high).length, first: view.rows.filter((r) => r.first).length, records: records.length },
    places: Object.fromEntries(cars.map((c) => [keyOf(c), lead(c).p.group ?? (lead(c).p.apart ? "apart" : lead(c).p.section)])),
  };
  const was = i.was ?? null;
  // A new name for a place isn't news: a car is newly in sight when it was in none of the lists, and gone when it's in none now.
  const sight = (p: string | undefined) => !!p && ["best", "look", "pending", "unconfirmed", "waiting"].includes(p);
  const moved = was ? cars.filter((c) => sight(state.places[keyOf(c)]) !== sight(was.places[keyOf(c)]) || (was.places[keyOf(c)] === "look") !== (state.places[keyOf(c)] === "look")) : [];
  const line = (c: Ordered): string => `- ${short(c)}: ${was?.places[keyOf(c)] ?? "not there"} before, ${placeText(lead(c).p)} now${lead(c).p.needs[0] ? ` (${redact(lead(c).p.needs[0].text)})` : ""}`;
  const surfaced = moved.filter((c) => sight(state.places[keyOf(c)]) && !sight(was!.places[keyOf(c)]));
  const suppressed = moved.filter((c) => !surfaced.includes(c));
  const investigated = cars.filter((c) => lead(c).p.section === "investigating");
  const waitingTasks = (i.tasks ?? []).filter((t) => t.state === "queued" || t.state === "running").sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const adverse = cars.filter((c) => d(c).accident.state === "reported" || d(c).title.state === "branded").slice(0, 3);
  const positive = records.find((c) => lead(c).p.section === "best" || lead(c).p.section === "look") ?? records.find((c) => lead(c).p.group === "pending");
  const ago = (t: string) => `${round((i.now.getTime() - Date.parse(t)) / 3_600_000)} h`;
  const why = (c: Ordered) => (c.rank.parts && c.rank.score != null ? `${c.rank.score.toFixed(1)} = miles ${round(c.rank.parts.miles)}, miles a year ${round(c.rank.parts.yearly)}, price ${round(c.rank.parts.price)}, cost ${round(c.rank.parts.cost)}` : "no score: too few cars like it") + (c.rank.exact ? "" : "; fee counted at its most");
  const groupOf = (c: Ordered) => `${c.first ? `${PART_TEXT.first}, ` : ""}${placeText(lead(c).p)}${c.rank.high && lead(c).p.section !== "excluded" ? ", higher mileage" : ""}`;
  const both = (name: string, now: number, old: number | undefined) => [name, was ? old ?? "not counted then" : "no earlier audit", now];

  const md = [
    "# Have a look: audit",
    `Made ${i.now.toISOString()} with code ${i.code}, order ${RANK_VERSION}. Data: ${i.data}. ${was ? `Compared with ${was.at} (code ${was.code}).` : "There's no earlier audit to compare with."}`,
    `**${problems.length ? `FAILED: ${problems.length} problem${problems.length === 1 ? "" : "s"}` : "Passed"}**`,
    ...(problems.length ? [problems.slice(0, 40).map((p) => `- ${redact(p)}`).join("\n"), ...(problems.length > 40 ? [`And ${problems.length - 40} more.`] : [])] : []),
    "How many cars are recommended is never a reason to fail.",
    "## Where the cars are (each once)",
    table(["Place", "Before", "Now"], [...(Object.keys(counts) as Section[]).map((s) => both(SECTION_NAME[s], counts[s], was?.counts[s])), ["All cars", was ? Object.values(was.counts).reduce((a, b) => a + b, 0) : "no earlier audit", cars.length]]),
    `${i.decided.length} offers of ${cars.length} cars.`,
    "## Shown in groups, still counted as investigated",
    table(["Group", "Before", "Now"], [
      both(PART_TEXT.pending, view.groups.pending, was?.groups.pending), both(PART_TEXT.unconfirmed, view.groups.unconfirmed, was?.groups.unconfirmed), both("  of them checked", view.groups.checked, was?.groups.checked), both("  of them in line", view.groups.queued, was?.groups.queued),
      both("  of them not checked yet", view.groups.needed, was?.groups.needed), both(`  of them under "${PART_TEXT.first}"`, state.groups.first, was?.groups.first), both("Held apart: records disagree", view.groups.apart, was?.groups.apart), both("Cost so much less that the title comes first", view.groups.risky, was?.groups.risky),
    ]),
    "## What the records say about accidents",
    table(["Evidence", "Cars"], [...tally(cars.map((c) => ({ none: d(c).accident.providers.length ? "A dated report says none were reported" : "Only his own check says none", reported: "Accident or damage reported", conflict: "Reports disagree", stale: "A report, too old", unavailable: "Couldn't be read", unknown: "Nothing on file" })[d(c).accident.state]))]),
    `Titles: ${tally(cars.map((c) => ({ record: "on a full record", summary: "on a dated summary", seller: "only the seller's word", branded: "branded", stale: "a record, too old", unknown: "nothing on file" })[d(c).title.state])).map(([t, n]) => `${n} ${t}`).join(", ")}.`,
    "## Every car with a no-accident record",
    table(["Car", "Where it is", "Why"], records.map((c) => { const r = placed.get(c.rank.key); return [short(c), r?.where ?? "NO PLACE", redact(r?.why ?? "NO REASON")]; })),
    "## Why the others aren't further up",
    table(["First reason", "Cars"], view.blockers.map((b) => [redact(b.text), b.n])),
    `Every open reason of the ${investigated.length} investigated cars (a car can have several):`,
    table(["Open", "Cars"], tally(investigated.flatMap((c) => [...new Set(lead(c).p.needs.map((q) => q.code))]))),
    "## Miles and prices on the page",
    [
      `- ${view.rows.length} cars listed${miles.length ? `, ${mi(miles[0])} to ${mi(miles.at(-1)!)}, median ${mi(round(median!))}` : ""}.`,
      `- ${view.rows.filter((r) => r.high).length} of them at ${HIGH_MILES.toLocaleString("en-US")} miles or more, or with no miles stated; ${cars.filter((c) => (c.rank.miles ?? 0) >= HIGH_MILES).length} of all cars.`,
      `- Price: ${front.filter((c) => c.rank.score != null).length} compared with enough similar cars, ${front.filter((c) => c.rank.score == null && c.rank.miles != null).length} with too few, ${front.filter((c) => lead(c).x.decision.price.held).length} with two prices. ${front.filter((c) => !c.rank.exact).length} have a fee nobody stated or only a state's limit for it. Asking prices, never sales.`,
    ].join("\n"),
    "## Waiting jobs",
    i.tasks == null ? "Nobody said what's in line." : waitingTasks.length ? `${waitingTasks.length} in line. The oldest has waited ${ago(waitingTasks[0].at)}${waitingTasks[0].name ? ` (${redact(waitingTasks[0].name)})` : ""}.` : "None in line.",
    i.recovered == null ? "Cars that came back: nobody said." : `Cars that came back: ${i.recovered}.`,
    `The low-budget search: ${i.budget ? `last read a page ${ago(i.budget.last)} ago` : "MISSING"}.`,
    "## The first ten",
    `Score out of 100: ${WEIGHT.miles} miles, ${WEIGHT.yearly} miles a year, ${WEIGHT.price} price against cars like it, ${WEIGHT.cost} cost. A car that's no older, has no more miles and costs no more is never under another like it.`,
    table(["", "Car", "Group", "Order", "Against the next like it"], front.slice(0, 10).map((c, k) => [k + 1, short(c), groupOf(c), why(c), redact(view.rows.find((r) => r.key === c.rank.key)?.why ?? "")])),
    ...(was ? ["## Newly in sight", surfaced.slice(0, 10).map(line).join("\n") || "None.", ...(surfaced.length > 10 ? [`And ${surfaced.length - 10} more.`] : []), "## Moved down or out", suppressed.slice(0, 10).map(line).join("\n") || "None.", ...(suppressed.length > 10 ? [`And ${suppressed.length - 10} more.`] : [])] : []),
    "## Examples kept on purpose",
    [
      ...adverse.map((c) => `- Kept out: ${short(c)}: ${redact(lead(c).p.needs[0]?.text ?? lead(c).x.decision.reason)}`),
      positive ? `- Let in: ${short(positive)}: ${placeText(lead(positive).p)}, ${redact(d(positive).accident.text)}` : "- Let in: none in this data. The rule's own example (a made-up 92,000-mile car with a dated report) is in look-accept.audit.test.ts and has to be listed for that test to pass.",
    ].join("\n"),
    "## The page against its data",
    differ.length ? differ.slice(0, 20).map((t) => `- ${redact(t)}`).join("\n") : `No difference: ${view.rows.length} rows drawn once each, ${asked.length} cars read by "Ask about your cars" in the same order and places, and each car's own report names the same place.`,
  ].join("\n\n");
  return { md: `${md}\n`, problems, state };
}
