/**
 * One car's report under the nationwide profile (app/reports/car): what goes on each printed page, from the same row the
 * board shows (./view), so the copy he prints can't say more than the board does. Page one is the answer, page two the
 * cost and what's still open, the appendix every source with its date. Pure.
 */
import type { Reviewed } from "@/lib/searches/review";
import { list, rangeWords, sentence, vinOf } from "./facts";
import type { CostLine, Money, Range } from "./types";
import { dayWords, driveWords, type ProfileRow } from "./view";

export const SITE = "https://vinverdict.vercel.app";
const BASIS: Record<CostLine["basis"], string> = { quote: "Quoted", stated: "The seller's own figure", law: "Set by the state", estimate: "Estimate", unknown: "Not known" };
const TIME = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York", timeZoneName: "short" });

export type CostRow = { label: string; amount: string; basis: string; note: string; source: string | null };
export type OfferReport = {
  row: ProfileRow;
  /** The first thing on page one. */
  status: string;
  /** Said right under it while anything is open, and never on a finished one. */
  pending: string | null;
  identity: { label: string; value: string }[];
  basis: string[];
  reasons: string[];
  /** When this copy was made, and where the answer now can be seen. */
  made: string;
  current: string;
  costs: { rows: CostRow[]; routes: { label: string; amount: string; walkAway: string }[]; note: string };
  gaps: { name: string; text: string; next: string | null }[];
  coverage: string[];
};

const amount = (r: Range | null) => (r ? rangeWords(r) : "Not known");
const costRow = (l: CostLine): CostRow => ({ label: l.label, amount: amount(l.amount), basis: l.amount ? BASIS[l.basis] : BASIS.unknown, note: sentence(l.note), source: l.source });

function basisWords(row: ProfileRow, m: Money | null): string[] {
  if (!m && row.cash.startsWith("Price not stated")) return [`${row.cash}. That can't be what it costs: it may be a down payment. Ask for the full cash price.`];
  if (!m) return [`${row.cash}. Only the asking price is known: fees, tax and getting it home haven't been worked out.`];
  const c = m.comps;
  return [
    `${row.cash}: the price and the seller's required fees.`,
    `${row.delivered}: that plus tax, title, registration, seeing it, an inspection and ${m.cheaper === "ship" ? "shipping it" : m.cheaper === "drive" ? "driving it home" : "getting it home"}.`,
    `${sentence(c.text)}${c.asOf ? ` Compared with asking prices as of ${dayWords(c.asOf)}, not sale prices.` : ""}`,
  ];
}

/** Three at most: for a pick, what's in its favor on record; for any other car, what stands in the way. */
function reasonsOf(row: ProfileRow, m: Money | null): string[] {
  const by = (state: string) => row.checks.filter((c) => c.state === state).map((c) => c.text);
  const all =
    row.outcome === "best" ? [m ? sentence(m.comps.text) : null, ...row.summary.filter((x) => x.tone === "good").map((x) => x.text), row.answers[0]?.a]
    : row.outcome === "excluded" || row.outcome === "unavailable" ? [...by("Failed"), row.reason]
    : [row.reason, ...by("Records disagree"), ...by("Not known yet")];
  return [...new Set(all.filter((x): x is string => !!x))].slice(0, 3);
}

/** `x`: the listing the board goes by; `row`: its row; `at`: when this was worked out. */
export function offerReport(i: { r: Reviewed; row: ProfileRow; money: Money | null; at: Date; gaps: string[] }): OfferReport {
  const { r, row, money: m } = i;
  const vin = vinOf(r);
  const open = row.checks.filter((c) => c.state === "Not known yet" || c.state === "Records disagree");
  const place = [r.car.city, r.car.state].filter(Boolean).join(", ");
  const pending =
    row.outcome === "best" || row.outcome === "excluded" || row.outcome === "unavailable" ? null
    : `This report isn't finished and doesn't recommend the car. ${open.length ? `Still open: ${list(open.map((c) => c.name.replace(/^(?!VIN|MPG)./, (a) => a.toLowerCase())))}.` : sentence(row.reason)}`;
  return {
    row,
    status: row.outcome === "best" ? "Passed every check" : row.outcome === "excluded" ? "Excluded: don't buy it by these rules" : row.outcome === "unavailable" ? "No longer listed, or not confirmed lately" : `Pending. ${row.status}`,
    pending,
    identity: [
      { label: "VIN", value: vin ?? "Not given" },
      { label: "Miles", value: row.miles },
      { label: "MPG", value: row.mpg },
      { label: "Seller", value: [r.car.dealer ?? (r.car.seller === "private" ? "Private seller" : "Dealer, name not given"), place].filter(Boolean).join(", ") },
    ],
    basis: basisWords(row, m),
    reasons: reasonsOf(row, m),
    made: TIME.format(i.at),
    current: `${SITE}${row.report}`,
    costs: {
      rows: m ? m.lines.map(costRow) : [],
      routes: (m?.routes ?? []).map((x) => ({ label: x.kind === "ship" ? "Shipping it" : "Driving it home", amount: rangeWords(x.total), walkAway: rangeWords(x.walkAway) })),
      note: m ? `Estimates are ranges, not quotes. A cost nobody has given yet says so and isn't in the total.${m.safety ? ` ${driveWords(m.safety)}` : ""}` : "Nothing beyond the asking price has been worked out for this car yet.",
    },
    gaps: open.map((c) => ({ name: c.name, text: c.text, next: c.next })),
    coverage: i.gaps.map(sentence),
  };
}
