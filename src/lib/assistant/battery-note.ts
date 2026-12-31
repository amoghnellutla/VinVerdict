/** The hybrid battery's warranty (lib/deal/battery) in the few words an answer needs. Pure. */
import type { BatteryLeft } from "@/lib/deal/battery";

export type BatteryNote = {
  over: boolean;
  /** "Honda's 8-year/100,000-mile battery warranty". */
  term: string;
  /** How it ran out: "130,085 miles is 30,085 over the limit". */
  past: string;
  /** What's left when it isn't over: "about 3 years or 34,000 miles". */
  left: string;
  /** A longer term some states had, still running. */
  maybe: string | null;
};

const num = (n: number) => n.toLocaleString("en-US");
const span = (b: BatteryLeft) => `${b.monthsLeft >= 24 ? `about ${Math.floor(b.monthsLeft / 12)} years` : `about ${b.monthsLeft} months`}${b.milesLeft != null ? ` or ${num(b.milesLeft)} miles` : ""}`;

export function batteryNote(b: BatteryLeft): BatteryNote {
  const t = b.term;
  const l = b.longerLeft;
  return {
    over: b.over,
    term: `${t.maker}'s ${t.years}-year/${num(t.miles)}-mile battery warranty`,
    past: b.miles != null && b.miles > t.miles ? `${num(b.miles)} miles is ${num(b.miles - t.miles)} over the limit` : `it's more than ${t.years} years since first use`,
    left: span(b),
    maybe: b.over && t.longer && l && !l.over ? `If it was first sold in a state with the ${t.longer.years}-year/${num(t.longer.miles)}-mile term, ${span(l)} could be left.` : null,
  };
}
