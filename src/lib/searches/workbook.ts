/**
 * A saved search's results as an Excel workbook (Amogh: "make it easy to read… dealer listings separate… private
 * listings separate… which one would you recommend… a great value (top 1%); if there's no top deal, say this is the
 * best deal in the sheet"). Three tabs: "Our pick" (the recommendation, why, what to check, links, the message to
 * send, and runners-up), "Dealers" and "Private sellers" (one row per car, the important columns first, colored deal
 * labels, clickable links). Pure: builds the sheets; `xlsx.ts` writes the file.
 */
import { carName } from "@/lib/deal/market";
import { HEAVY_USE_PER_YEAR } from "@/lib/deal/insights";
import type { Cell, Sheet, Style } from "@/lib/xlsx";
import { checkLink, FEE_FROM, type ExportRow } from "./export";
import { TRACK_TEXT } from "./match";
import { fraudDoubt, SEARCH_TIER_TEXT, sourceName, VIN_MATCH_TEXT, type Reviewed } from "./review";

type Tier = NonNullable<Reviewed["tier"]>;
const TIER_STYLE: Record<Tier, Style> = { great: "great", good: "good", fair: "fair", overpay: "overpay" };

/** Where a dealer fee came from, short enough for a column. */
const FEE_SHORT: Record<string, string> = { you: "you entered", included: "in the price", ad: "in the ad", dealer: "dealer site", cap: "state max", unknown: "not known" };
const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const day = (iso: string) => iso.slice(0, 10);
const place = (r: Reviewed) => [r.car.city, r.car.state].filter(Boolean).join(", ");
const heavy = (r: Reviewed) => r.perYear != null && r.perYear > HEAVY_USE_PER_YEAR;
const confirmed = (r: Reviewed) => r.check?.level === "ok" || r.flags.some((f) => f.text === VIN_MATCH_TEXT);
const title = (r: Reviewed) => carName(r.car);

/** A car that can be recommended: fits the search, nothing serious, no fraud doubt, still listed, judged. */
const eligible = (r: Reviewed) => !r.stop && !r.car.miss && !r.maybeSold && !fraudDoubt(r) && r.check?.level !== "stop" && r.tier != null && r.tier !== "overpay";

/** Safest first among equals: a checked VIN, then not heavy use, then the biggest saving. */
const order = (a: Reviewed, b: Reviewed) =>
  Number(confirmed(b)) - Number(confirmed(a)) || Number(heavy(a)) - Number(heavy(b)) || (b.below ?? -Infinity) - (a.below ?? -Infinity);

export type Recommendation = {
  pick: Reviewed | null;
  /** "great": a top-1% deal; "best": no top-1% deal, so the best one in the sheet. */
  kind: "great" | "best" | null;
  /** When the pick is heavy use: the best car at 15,000 miles a year or less. */
  lightUse: Reviewed | null;
  also: Reviewed[];
};

export function recommend(rows: Reviewed[]): Recommendation {
  const ok = rows.filter(eligible);
  const great = ok.filter((r) => r.tier === "great").sort(order);
  const rank = (t: Tier) => (t === "great" ? 0 : t === "good" ? 1 : 2);
  const rest = [...ok].sort((a, b) => rank(a.tier!) - rank(b.tier!) || order(a, b));
  const pick = great[0] ?? rest[0] ?? null;
  const lightUse = pick && heavy(pick) ? rest.find((r) => r !== pick && !heavy(r)) ?? null : null;
  const also = rest.filter((r) => r !== pick && r !== lightUse).slice(0, 3);
  return { pick, kind: pick ? (pick.tier === "great" ? "great" : "best") : null, lightUse, also };
}

const COLUMNS: { h: string; w: number; s?: Style }[] = [
  { h: "Deal", w: 14 },
  { h: "Car", w: 34, s: "bold" },
  { h: "Out the door", w: 13, s: "money" },
  { h: "Asking price", w: 12, s: "money" },
  { h: "Dealer fee", w: 17 },
  { h: "Under typical", w: 13, s: "money" },
  { h: "Typical price + fee", w: 13, s: "money" },
  { h: "Miles", w: 10, s: "miles" },
  { h: "Miles a year", w: 11, s: "miles" },
  { h: "Where", w: 20 },
  { h: "Distance (mi)", w: 11, s: "miles" },
  { h: "Seller", w: 26 },
  { h: "Found on", w: 20 },
  { h: "Open the listing", w: 17 },
  { h: "Check in VinVerdict", w: 19 },
  { h: "Serious warnings", w: 42, s: "wrap" },
  { h: "Check before buying", w: 52, s: "wrap" },
  { h: "Good signs", w: 34, s: "wrap" },
  { h: "Same car also on", w: 40, s: "wrap" },
  { h: "VIN", w: 20 },
  { h: "Days listed", w: 10, s: "miles" },
  { h: "Price history", w: 26, s: "wrap" },
  { h: "Model year record (NHTSA)", w: 44, s: "wrap" },
  { h: "First found", w: 11 },
  { h: "Last seen", w: 11 },
  { h: "Message to the seller", w: 70, s: "wrap" },
  { h: "Where things stand", w: 16 },
  { h: "Their out-the-door quote", w: 14, s: "money" },
  { h: "Your note", w: 30, s: "wrap" },
];

function dealCell(r: Reviewed): Cell {
  if (r.stop) return { v: "Too risky", s: "risky" };
  if (!r.tier) return { v: "Not judged", s: "risky" };
  return { v: SEARCH_TIER_TEXT[r.tier], s: TIER_STYLE[r.tier] };
}

function listingRow(r: ExportRow, site: string): Cell[] {
  const c = r.car;
  const list = (level: "stop" | "check" | "good") => r.flags.filter((f) => f.level === level).map((f) => `• ${f.text}`).join("\n");
  const fee = c.seller === "private" ? "none (private)" : c.fee?.amount != null ? `${usd(c.fee.amount)} (${FEE_SHORT[c.fee.source] ?? FEE_FROM[c.fee.source] ?? c.fee.source})` : "not known: ask";
  const check = checkLink(site, r);
  return [
    dealCell(r),
    title(r),
    r.otd ?? r.cost,
    r.price,
    fee,
    r.below != null && r.below > 0 ? Math.round(r.below) : null,
    r.typical != null ? Math.round(r.typical) : null,
    c.miles,
    r.perYear,
    place(r),
    r.distance != null ? Math.round(r.distance) : null,
    c.seller === "private" ? "Private seller" : c.dealer ?? "Dealer",
    sourceName(r),
    { v: "Open the listing", link: r.url },
    check ? { v: "Check this car", link: check } : null,
    list("stop"),
    [
      r.yearWarning ? `• ${r.yearWarning}` : "",
      r.maybeSold ? `• May have sold: not seen in the latest searches (last seen ${day(r.lastSeen)})` : "",
      r.check && r.check.level !== "ok" ? `• ${r.check.text}` : "",
      list("check"),
    ].filter(Boolean).join("\n"),
    [r.check?.level === "ok" ? `• ${r.check.text}` : "", list("good")].filter(Boolean).join("\n"),
    r.alsoOn.map((a) => `${a.source}: ${usd(a.price)} (${a.url})`).join("\n"),
    r.vin ?? c.vin,
    c.daysListed,
    r.prices.map((p) => `${day(p.at)} ${usd(p.p)}`).join(" → "),
    r.yearRecord ?? "",
    day(r.firstSeen),
    day(r.lastSeen),
    r.message ?? "",
    r.track?.status ? TRACK_TEXT[r.track.status] : "",
    r.track?.quote ?? null,
    r.track?.note ?? "",
  ];
}

function listingSheet(name: string, rows: ExportRow[], site: string): Sheet {
  return {
    name,
    widths: COLUMNS.map((c) => c.w),
    colStyles: COLUMNS.map((c) => c.s),
    rows: [COLUMNS.map((c) => ({ v: c.h, s: "header" as const })), ...rows.map((r) => listingRow(r, site))],
    freeze: { row: 1, col: 2 },
    filterRow: 1,
    // Even rows, three lines each, so the list scans easily (a cell's full text shows when it's selected).
    rowHeights: [32],
    rowHeight: 31,
    rowHeightFrom: 1,
  };
}

function why(r: Reviewed): string {
  const out: string[] = [];
  if (r.below != null && r.below > 0) out.push(`About ${usd(r.below)} under a typical price for its year, miles and trim`);
  for (const f of r.flags.filter((x) => x.level === "good")) out.push(f.text);
  if (r.check?.level === "ok") out.push("Checked by VinVerdict: nothing serious found");
  return out.join("\n");
}

export function searchWorkbook(o: { searchName: string; rows: ExportRow[]; site: string; state: string | null; when: Date }): Sheet[] {
  const { rows, site } = o;
  const dealers = rows.filter((r) => r.car.seller !== "private");
  const privates = rows.filter((r) => r.car.seller === "private");
  const rec = recommend(rows);
  const judged = rows.filter((r) => r.tier != null).length;
  const date = o.when.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

  const pickRows: Cell[][] = [];
  const kv = (k: string, v: Cell, s?: Style) => pickRows.push([{ v: k, s: "bold" }, typeof v === "object" && v != null ? v : { v, s: s ?? "wrap" }]);
  pickRows.push([{ v: `VinVerdict: ${o.searchName}`, s: "title" }]);
  pickRows.push([{ v: `${rows.length} different cars found (${dealers.length} at dealers, ${privates.length} from private sellers), checked ${date}. Out the door is for ${o.state ?? "your state (save your ZIP on VinVerdict to include tax)"}.`, s: "subtitle" }]);
  pickRows.push([]);
  const p = rec.pick as ExportRow | null;
  if (!p) {
    pickRows.push([{ v: "No car to recommend yet: none fits your search without a warning. See the Dealers and Private sellers tabs.", s: "section" }]);
  } else {
    pickRows.push([{ v: rec.kind === "great" ? `Our pick: a Great deal, in the top 1% of the ${judged} cars judged` : `Our pick: the best deal in this sheet (no top-1% deal right now)`, s: "section" }]);
    kv("Car", { v: title(p), s: "pick" });
    kv("Out the door", { v: `${usd(p.otd ?? p.cost)}${p.otd == null ? " (price plus dealer fee; save your ZIP on VinVerdict to add tax)" : ""}`, s: "bold" });
    kv("Asking price", usd(p.price));
    if (p.below != null && p.below > 0 && p.typical) kv("Under typical", `${usd(p.below)} under a typical ${usd(p.typical)} for its year, miles and trim`);
    kv("Miles", `${p.car.miles != null ? p.car.miles.toLocaleString("en-US") : "not shown"}${p.perYear != null ? ` (about ${p.perYear.toLocaleString("en-US")} a year)` : ""}`);
    kv("Where", `${place(p) || "not shown"}${p.distance != null ? ` (about ${Math.round(p.distance).toLocaleString("en-US")} miles from you)` : ""}`);
    kv("Seller", `${p.car.seller === "private" ? "Private seller" : p.car.dealer ?? "Dealer"}, found on ${sourceName(p)}`);
    kv("VIN", p.vin ?? p.car.vin ?? "not in the listing: ask for it first");
    kv("Why", why(p));
    const caveats = p.flags.filter((f) => f.level === "check").map((f) => (f.text.startsWith("Heavy use") ? `• ${f.text} (over ${HEAVY_USE_PER_YEAR.toLocaleString("en-US")} is often rideshare or long commutes)` : `• ${f.text}`));
    const gap = p.below != null && p.typical ? p.below / p.typical : 0;
    if (p.yearWarning) caveats.unshift(`• ${p.yearWarning}`);
    if (gap >= 0.2) caveats.unshift(`• About ${Math.round(gap * 100)}% under a typical price: ask why before you go. An accident, a branded title or a car bought at auction often explains a price this low; get a history report.`);
    kv("Check before buying", { v: caveats.join("\n") || "Nothing flagged. Still see it in person, check the title in the seller's name, and get a history report.", s: "warn" });
    kv("Open the listing", { v: "Open the listing", link: p.url });
    const ck = checkLink(site, p);
    if (ck) kv("Check in VinVerdict", { v: "Check this car", link: ck });
    if (p.message) kv("Message to send", p.message);
    if (rec.lightUse) {
      pickRows.push([]);
      pickRows.push([{ v: `Best at ${HEAVY_USE_PER_YEAR.toLocaleString("en-US")} miles a year or less (the pick above is heavily used)`, s: "section" }]);
      pickRows.push(miniRow(rec.lightUse as ExportRow));
    }
  }
  if (rec.also.length) {
    pickRows.push([]);
    pickRows.push([{ v: "Also worth a look", s: "section" }]);
    pickRows.push(["Deal", "Car", "Out the door", "Miles", "Where", "Why", "Open"].map((h) => ({ v: h, s: "header" as const })));
    for (const r of rec.also) pickRows.push(miniRow(r as ExportRow));
  }
  pickRows.push([]);
  pickRows.push([{ v: "How to read this workbook", s: "section" }]);
  for (const [k, v, s] of [
    ["Great deal", "The top 1% for value among the cars found (needs 20 or more cars): the furthest under a typical price for its year, miles and trim.", "great"],
    ["Good deal", "The best quarter for value.", "good"],
    ["Fair price", "The middle half.", "fair"],
    ["Overpay", "The priciest quarter for what it is.", "overpay"],
    ["Too risky", "A serious warning (often a price too low to be real): don't send money.", "risky"],
  ] as const) pickRows.push([{ v: k, s }, { v, s: "muted" }]);
  pickRows.push([{ v: "Tabs", s: "bold" }, { v: "Dealers and Private sellers list every car, best value first. The same car on several sites is one row (the others under \"Same car also on\").", s: "muted" }]);
  pickRows.push([{ v: "Out the door", s: "bold" }, { v: "Price plus the dealer's fee plus tax, title and registration. A dealer fee marked \"not known\" isn't included: ask for it.", s: "muted" }]);

  const pick: Sheet = { name: "Our pick", widths: [22, 34, 14, 22, 22, 46, 16], rows: pickRows, merges: ["A1:G1", "A2:G2"], rowHeights: [] };
  // Merged cells don't grow to fit wrapped text in Excel: size each row for its text (about 150 characters a line).
  pickRows.forEach((row, i) => {
    // A two-cell row's value spans columns B to G (about 150 characters a line); other cells use their own width.
    const lines = Math.max(
      1,
      ...row.map((c, col) => {
        const v = c != null && typeof c === "object" ? c.v : c;
        if (typeof v !== "string") return 1;
        // One cell alone spans the whole row (A to G); a label's value spans B to G.
        const width = row.length === 1 ? 175 : row.length === 2 && col === 1 ? 150 : pick.widths[col] ?? 20;
        return v.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / width)), 0);
      }),
    );
    if (i === 0) pick.rowHeights![i] = 30;
    else if (lines > 1) pick.rowHeights![i] = Math.min(409, lines * 15 + 4);
  });
  // Long text in the pick's value column spans across.
  pickRows.forEach((row, i) => {
    if (row.length === 2 && typeof row[0] === "object" && row[0] && (row[0] as { s?: Style }).s === "bold") pick.merges!.push(`B${i + 1}:G${i + 1}`);
    if (row.length === 1 && i > 1) pick.merges!.push(`A${i + 1}:G${i + 1}`);
    if (row.length === 2 && typeof row[0] === "object" && row[0] && ["great", "good", "fair", "overpay", "risky"].includes(String((row[0] as { s?: Style }).s))) pick.merges!.push(`B${i + 1}:G${i + 1}`);
  });
  return [pick, listingSheet("Dealers", dealers, site), listingSheet("Private sellers", privates, site)];
}

function miniRow(r: ExportRow): Cell[] {
  return [
    dealCell(r),
    { v: title(r), s: "bold" },
    { v: r.otd ?? r.cost, s: "money" },
    { v: r.car.miles, s: "miles" },
    place(r),
    { v: why(r).split("\n")[0] ?? "", s: "wrap" },
    { v: "Open", link: r.url },
  ];
}
