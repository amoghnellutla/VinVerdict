/**
 * What the parts of the nationwide profile hand each other (lib/profile). Types only, so each part can be built and
 * tested on its own.
 */

/** Where one fact came from. Nothing is a fact without it. */
export type Evidence = {
  id: string;
  /** The field it speaks to ("title", "accidents", "owners", "price"...). */
  field: string;
  /** What it says, already normalized, with its unit when it has one. */
  value: string | number | boolean | null;
  unit?: string | null;
  /** The VIN the evidence itself names; null when it names none (then it's only a claim about this offer). */
  vin: string | null;
  /** Who made the record (AutoCheck, NHTSA, the dealer's page), not the site that shows it. */
  origin: string;
  /** The event or report behind it: two copies of one event are one piece of evidence. */
  eventId?: string | null;
  url?: string | null;
  /** When VinVerdict read it, and the record's own date (freshness counts from `effectiveAt`). */
  observedAt: string;
  effectiveAt: string | null;
  /** What it may be used for: about the car itself, or only this seller's offer. */
  scope: "vehicle" | "offer" | "seller" | "model";
  /** ok: read. Anything else is "not known", never "no". */
  retrieval: "ok" | "blocked" | "failed" | "empty" | "not-found";
  /** It speaks against the car or the offer. Left out: nobody said. */
  adverse?: boolean;
};

export type GateId =
  | "offer" | "identity" | "body" | "transmission" | "mpg" | "year"
  | "title" | "owners" | "use" | "auction" | "accidents" | "service" | "battery" | "recalls" | "mechanical" | "value";
/**
 * fail: a requirement is known not to be met. conflict: records disagree. pending: not known, unread, stale or queued.
 * na: doesn't apply to this car (a battery test on a gas car), with why in `text`. Only pass and na let a car through.
 */
export type GateState = "pass" | "fail" | "conflict" | "pending" | "na";
export type Gate = {
  id: GateId;
  state: GateState;
  /** One plain sentence: what is known. */
  text: string;
  /** For pending and conflict: the one thing that would settle it. */
  next: string | null;
  /** Evidence ids behind it. */
  evidence: string[];
};

/** Money as a range in whole dollars. `high: null` = no top is known; it's never zero instead. */
export type Range = { low: number; high: number | null };
export type CostLine = { id: string; label: string; amount: Range | null; basis: "quote" | "stated" | "law" | "estimate" | "unknown"; note: string; source: string | null };
export type FiveYear = { low: Range; base: Range; high: Range; unresolved: string[] };
/** One way of getting the car home, from the first visit on. */
export type Route = { kind: "drive" | "ship"; total: Range; lines: CostLine[]; walkAway: Range };
export type Money = {
  /** Price plus the seller's required fees, each once. */
  cash: Range;
  /** `cash` plus tax, title, registration, visit, inspection and the cheaper route. */
  delivered: Range;
  lines: CostLine[];
  routes: Route[];
  cheaper: "drive" | "ship" | null;
  /** What to know before driving it home; null when there's nothing to say. */
  safety?: string | null;
  fiveYear: FiveYear | null;
  /** Like-for-like cars, each VIN once, without this car. `strong` needs 5 or more and a delivered cost under the lower quartile, and nothing known that explains it (./comps). */
  comps: { n: number; q1: number | null; median: number | null; q3?: number | null; range: [number, number] | null; asOf: string | null; basis: "asks"; strong: boolean; text: string; /** A claimed saving only: what more it may cost before it's gone. */ room?: number | null };
};

/** One source's real state. "Listed here" isn't "read": `lastSuccess` is the only proof it runs. */
export type SourceState = {
  id: string;
  name: string;
  purpose: "discovery" | "identity" | "history" | "auction" | "price";
  access: "automated" | "import" | "owner-only" | "refused" | "needs-key" | "paid" | "not-built";
  note: string;
  lastAttempt: string | null;
  lastSuccess: string | null;
  nextRetry: string | null;
  /** Pages tried and read, and the listings they showed, in the last run that used it. */
  tried: number;
  read: number;
  listings: number;
};
