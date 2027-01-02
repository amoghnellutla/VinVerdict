/** What the board's browsable part is drawn from ("Have a look", 2026-12-30). Built on the server (./look), plain data: the page works nothing out about a car. */
import type { DeepOption } from "./car-options";
import type { Group, Section } from "./place";

/** Another offer of the same car (same VIN): its own price and address, never mixed with the row's. */
export type OtherOffer = { url: string; site: string; money: string; note: string | null };
/** Whether anyone has looked for its accident record: done and not found, in line, or nobody yet. */
export type HistoryCheck = "done" | "queued" | "needed";
export type LookRow = {
  /** The VIN. One row a car. */
  key: string;
  section: Section;
  /** The small group it's listed in while it's investigated (./place `Place.group`). */
  group: Group | null;
  /** 200,000 miles or more, or miles nobody stated: under the others in every list. */
  high: boolean;
  /** Too few cars like it to judge its price: listed apart from the ones with a score. */
  unpriced: boolean;
  /** The number on its ad can't be what it costs (a down payment): listed apart, and never with that number as its price. */
  noPrice: boolean;
  /** One of "Check these first". */
  first: boolean;
  /** Only for an unconfirmed history. */
  check: HistoryCheck | null;
  /** "2018 Toyota Yaris iA". */
  name: string;
  /** The asking price in cash, and in words ("$8,900", "$8,900 + $499 fee"). */
  price: number;
  money: string;
  /** With every stated fee in it, and what that figure leaves out: "$5,398" and "before taxes and registration". */
  total: string;
  totalNote: string;
  /** "102,300 mi", "35 MPG" (left out when no single figure fits), "Raleigh, NC". */
  facts: string[];
  /** The closed row's one line, at most three short parts: the price, the title, and the biggest open question. */
  words: { text: string; tone: "plain" | "good" | "warn" | "bad" }[];
  /** One sentence from numbers: how it compares with the next car like it, else the best thing on file. */
  why: string | null;
  /** The dealer's own history report, for him to open: VinVerdict never does. */
  free: { url: string; label: string } | null;
  /** Where a report he has gets added, and what to ask the seller when there's no link. */
  attach: string;
  ask: string | null;
  /** The site whose page for this car is closed to automated visits, when it is. */
  closed: string | null;
  /** What goes in the checker's paste box, and its deep check when one is kept. */
  fill: string;
  deep: DeepOption | null;
  /** Far down a long list only what's missing is carried here; its report has the rest. */
  brief: boolean;
  /** Short answers, for the open row. */
  answers: { q: string; a: string }[];
  /** The listing itself, and the link's words ("Open listing" and the site's name). */
  url: string;
  site: string;
  others: OtherOffer[];
  report: string;
  pdf: string;
  /** When its offer was last seen and its price last read (ISO), and when both are too old to keep showing it. */
  seenAt: string;
  priceAt: string;
  until: string;
  /** Shown only when it's worked out from the price rule itself (./target). */
  target: { price: number; text: string } | null;
  watch: { at: string; text: string } | null;
  /** The stored listing the watch button is for. */
  id: number;
  sort: { rank: number; price: number; /** Before taxes, a fee nobody stated counted at its most; null when its price isn't stated. */ cost: number | null; /** Miles from home. */ home: number | null; /** Estimated cost at home, in dollars, the high end; null when a part of it isn't known. */ delivered: number | null; miles: number | null; mpg: number | null; found: string };
  /** A dated report shows no accidents. */
  cleanHistory: boolean;
  privateSeller: boolean;
  titled: boolean;
  /** The decision it was built from. */
  rev: string;
};

/** One car with a no-accident record and where it is now, whatever keeps it there. */
export type RecordRow = { key: string; name: string; miles: string; total: string; where: string; why: string; section: Section; record: string; report: string; url: string; site: string };

export type LookView = {
  /** The verified cars, the two small groups, then the price watch, each in the default order. */
  rows: LookRow[];
  /** Cars, each once, by section. */
  counts: Record<Section, number>;
  /** Of the cars still investigated: the two groups, who has been checked, whose records disagree, and who costs so much less than the others that its title comes first. */
  groups: Record<Group | "checked" | "queued" | "needed" | "apart" | "risky", number>;
  /** From here on a car is listed as "Higher mileage" (./place `HIGH_MILES`). */
  highMiles: number;
  /** Every car with a dated no-accident record, excluded ones too. */
  records: RecordRow[];
  /** Why the others aren't here: each car once, by its first reason, the most common first. */
  blockers: { text: string; n: number; kind: "missing" | "failed" | "ruled-out" }[];
  /** Cars that were deep-checked and aren't shown now, by key: said when one leaves while he's reading it. */
  left: Record<string, string>;
  /** Cars a seller calls "clean title" with nothing on record. */
  saidClean: number;
  /** "The next search is due about 7:48 PM", when known. */
  next: string | null;
  builtAt: string;
  /** Only the first cars of each list are here, and the whole view follows (./look-state `firstRows`): how many each list really has. */
  sizes?: Partial<Record<string, number>>;
};

/** What the closed board shows before "Show all" (the owner, 2027-01-02: always more cars in sight). */
export const TOP_LOOK = 10;
/** What a group shows at a time once it's open, and the pending cars shown before that when nothing is verified. */
export const MORE = 25;
export const TOP_PENDING = 10;
/** The rows of each list that carry everything: the page would be megabytes with all of it for every car. */
export const WHOLE = 40;
export const TOP_BEST = 3;
/** The cars of each list sent with the page; the others come right behind it. */
export const SENT = MORE + 5;
