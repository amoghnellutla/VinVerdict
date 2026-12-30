/** What the board's browsable part is drawn from ("Have a look", 2026-12-30). Built on the server (./look), plain data: the page works nothing out about a car. */
import type { Section } from "./place";

/** Another offer of the same car (same VIN): its own price and address, never mixed with the row's. */
export type OtherOffer = { url: string; site: string; money: string; note: string | null };
export type LookRow = {
  /** The VIN. One row a car. */
  key: string;
  section: Section;
  /** "2018 Toyota Yaris iA". */
  name: string;
  /** The asking price in cash, and in words ("$8,900", "$8,900 + $499 fee"). */
  price: number;
  money: string;
  /** "102,300 mi", "35 MPG" (left out when no single figure fits), "Raleigh, NC". */
  facts: string[];
  /** The closed row's one line, at most three short parts: the price, the title, and the biggest open question. */
  words: { text: string; tone: "plain" | "good" | "warn" | "bad" }[];
  /** Up to three short answers, for the open row. */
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
  sort: { rank: number; price: number; /** Miles from home. */ home: number | null; /** Estimated cost at home, in dollars; null when it can't be worked out. */ delivered: number | null; miles: number | null; mpg: number | null; found: string };
  /** A dated report shows no accidents. */
  cleanHistory: boolean;
  privateSeller: boolean;
  titled: boolean;
  /** The decision it was built from. */
  rev: string;
};

export type LookView = {
  /** Every car in "look" and "waiting", and every other car with its title on record that isn't excluded, in the default order. */
  rows: LookRow[];
  /** Cars, each once, by section. */
  counts: Record<Section, number>;
  /** Why the others aren't here: each car once, by its first reason, the most common first. */
  blockers: { text: string; n: number; kind: "missing" | "failed" | "ruled-out" }[];
  /** Cars that were deep-checked and aren't shown now, by key: said when one leaves while he's reading it. */
  left: Record<string, string>;
  /** Cars a seller calls "clean title" with nothing on record. */
  saidClean: number;
  /** "The next search is due about 7:48 PM", when known. */
  next: string | null;
  builtAt: string;
};

/** What the closed board shows before "Show all". */
export const TOP_LOOK = 5;
export const TOP_BEST = 3;
