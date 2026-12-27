/**
 * When a car's deep check is complete enough for Best so far (the owner, 2026-12-25: "best cars only need to be
 * mentioned there after a complete very deep check"). A pick needs one, on top of every other check
 * (lib/searches/eligibility). It adds a requirement and clears nothing: accident history, title and fees still need
 * their own evidence. Since 2026-12-26 ("verify before showing any recommendation") it also needs the AI's review with
 * every claim checked by code, nothing left open by the full check, and its report kept where he can read it. Pure.
 */
import { openRules } from "./deep-open";
import type { DeepShown } from "./deep-result";

/** How long a deep check counts, in days: the collector keeps and re-sends each answer for a week. */
export const DEEP_VALID_DAYS = 7;

/** What a deep check really did, kept with its answer. Each is true only when it's known to have happened. */
export type DeepDone = {
  /** The paid price check for this VIN ran. */
  priced: boolean;
  /** The listing's whole page was read. */
  pageRead: boolean;
  /** The page is this car's, at the price the search found. */
  pageAgrees: boolean;
  /** NHTSA's decode of the VIN matches the ad. */
  vinDecoded: boolean;
  /** No other listing of this VIN gives a different odometer reading. */
  milesAgree: boolean;
  /** Its photos were looked at, or the page has none. */
  photos: boolean;
  /** The free AI analyst reviewed the facts, and code checked its answer (`DeepResult.by` "ai"). */
  ai: boolean;
};

const MISSING: Record<keyof DeepDone, string> = {
  priced: "its price check",
  pageRead: "reading the listing's whole page",
  pageAgrees: "a page that agrees with the search on this car and its price",
  vinDecoded: "NHTSA's match for its VIN",
  milesAgree: "one odometer reading across its listings",
  photos: "a look at its photos",
  ai: "its AI review",
};
const REPORT = "its buyer's report on the Deep checks page";
const SETTLED = "whether it left anything open";

export type DeepState =
  | { state: "complete" }
  /** Never checked, or no answer kept. */
  | { state: "none" }
  /** Checked, with parts that didn't run or didn't settle. */
  | { state: "partial"; missing: string[]; /** Only the AI review, or the report's place on the page: neither needs a paid check. */ free?: "ai" | "report" }
  /** Checked, and the full check itself has something to settle first. */
  | { state: "open"; open: string[] }
  /** Over DEEP_VALID_DAYS old, undated, or the asking price has gone up or the miles have changed since. */
  | { state: "outdated"; why: string }
  /** Its own answer is against the car. */
  | { state: "against" };

export type DeepInput = Pick<DeepShown, "at" | "price" | "decision" | "report" | "done"> & Partial<Pick<DeepShown, "by" | "open" | "fitNow" | "earlier" | "miles" | "rev">>;
/** Two readings further apart than a rounded card or a week of test drives: not the car as it was checked. */
export const DEEP_MILES_GAP = 1_000;

/** `miles`: the listing's miles now, when they're known. `rev`: the car's evidence now (lib/searches/eligibility `evidenceRev`). */
export function deepState(d: DeepInput | null | undefined, price: number, now: Date, miles?: number | null, rev?: string | null): DeepState {
  if (!d) return { state: "none" };
  if (d.decision === "skip" || d.report?.call === "skip" || d.report?.call === "not-as-listed") return { state: "against" };
  const age = now.getTime() - Date.parse(d.at);
  if (Number.isNaN(age) || age < -300_000 || age >= DEEP_VALID_DAYS * 86_400_000) return { state: "outdated", why: `its deep check is over ${DEEP_VALID_DAYS} days old` };
  if (price > d.price) return { state: "outdated", why: "its price went up after its deep check" };
  if (miles != null && d.miles != null && Math.abs(miles - d.miles) > DEEP_MILES_GAP) return { state: "outdated", why: `it was checked at ${d.miles.toLocaleString("en-US")} miles and now says ${miles.toLocaleString("en-US")}` };
  if (rev && d.rev && d.rev !== rev) return { state: "outdated", why: "its fees, history or title became known or changed after it" };
  const open = [...(d.earlier ? [d.earlier.text] : []), ...(d.open ?? []), ...openRules(d.fitNow)];
  if (open.length) return { state: "open", open };
  const parts = (Object.keys(MISSING) as (keyof DeepDone)[]).filter((k) => d.done?.[k] !== true || (k === "ai" && d.by !== "ai"));
  const report = d.report?.saved !== true;
  const missing = [...parts.map((k) => MISSING[k]), ...(d.open === undefined ? [SETTLED] : []), ...(report ? [REPORT] : [])];
  if (!missing.length) return { state: "complete" };
  const free = d.open === undefined ? undefined : parts.length === 1 && parts[0] === "ai" ? "ai" as const : !parts.length ? "report" as const : undefined;
  return { state: "partial", missing, ...(free ? { free } : {}) };
}

/** The state in a few words, for a car's row. */
export function deepWords(s: DeepState): string {
  switch (s.state) {
    case "complete": return "Deep check complete";
    case "none": return "Not deep-checked yet";
    case "open": return `The deep check left something to settle: ${s.open.slice(0, 2).join("; ")}`;
    case "partial": return s.free === "ai" ? "AI review pending" : `Deep check incomplete: still needs ${s.missing.join(", ")}`;
    case "outdated": return `Deep check out of date: ${s.why}`;
    case "against": return "The deep check advises against it";
  }
}
