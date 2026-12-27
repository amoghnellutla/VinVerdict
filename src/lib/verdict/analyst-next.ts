/**
 * The one next step after a verdict (the owner's brief of 2026-12-26: "one action likely to change the decision",
 * "structured output with ... allowed actions", shown from approved wording). The AI picks from the steps these facts
 * allow and never writes one itself; code picks when it doesn't, or picks one that isn't allowed. Pure.
 */
import type { Fact } from "./evidence";

export type NextStep = "dont-pay" | "odometer" | "vin" | "who-has-it" | "cash-price" | "written-price" | "repair-papers" | "how-used" | "why-resold" | "history-report" | "battery-test" | "recall-lookup" | "inspection";

const off = (f: Fact) => f.weight === "bad" || f.weight === "warn";
const id = (re: RegExp) => (f: Fact) => off(f) && re.test(f.id);
const words = (re: RegExp) => (f: Fact) => off(f) && f.trust !== "outside" && !f.id.startsWith("rule:") && re.test(f.text);

/** In the order code picks: what can cost him the most, or makes the other steps pointless, first. */
const STEPS: { step: NextStep; text: string; when: (f: Fact) => boolean }[] = [
  { step: "dont-pay", text: "Don't send any money before you've seen the car and its title in person.", when: id(/pay-|deposit-first|inspection-after-payment/) },
  { step: "odometer", text: "Get proof of the real miles: a photo of the odometer and a dated service or title record.", when: id(/miles-lower|rollback|odometer|story-miles|conflict:miles/) },
  { step: "vin", text: "Get a photo of the VIN plate and match it to the ad and the title.", when: id(/(?:^|[:-])vin(?:-|$)(?!estigat)/) },
  { step: "who-has-it", text: "Call the dealer on a number you look up yourself and ask whether they still have this car.", when: id(/history-moved|two-sellers|live-ended|dealer-too|live-cloned/) },
  { step: "cash-price", text: "Ask for a written, itemized quote, and whether a cash buyer gets the advertised price.", when: words(/\bfinancing\b|\bpromotion\b|\bdiscount\b[^.]*\b(?:requires?|needs?|if)\b/i) },
  { step: "written-price", text: "Ask for the full price in writing, with every fee.", when: (f) => id(/price-differs|^rule:price$|fee/)(f) || (off(f) && f.topic === "price" && /\bfee/i.test(f.text) && f.id !== "price") },
  { step: "repair-papers", text: "Ask for the repair papers and have a body shop look at the damage.", when: words(/\bdamage\b|\baccidents?\b/i) },
  { step: "how-used", text: "Ask how the car was used, and check the use section of its history report.", when: id(/high-miles|per-year|miles-basis/) },
  { step: "why-resold", text: "Ask why it keeps being sold, and for its service records.", when: id(/relisted|turnover/) },
  { step: "history-report", text: "Get the full Carfax or AutoCheck report for this VIN.", when: (f) => id(/^rule:(?:title|accidents)$|accident|auction|branded|web-|report-/)(f) },
  { step: "battery-test", text: "Have the hybrid battery's health tested before you pay.", when: id(/battery/) },
  { step: "recall-lookup", text: "Look up open recalls for this VIN on NHTSA.gov.", when: (f) => f.id === "recalls" && !/^0 /.test(f.text) },
  { step: "inspection", text: "Have an independent mechanic inspect it before you pay.", when: () => true },
];

/** The steps these facts give a reason for, in code's order (the inspection always). */
export const allowedSteps = (facts: Fact[]): NextStep[] => STEPS.filter((s) => facts.some(s.when)).map((s) => s.step);
export const stepText = (s: NextStep): string => STEPS.find((x) => x.step === s)!.text;
/** The AI's pick when the facts allow it, else code's first. */
export function nextStep(facts: Fact[], picked: unknown = null): NextStep {
  const ok = allowedSteps(facts);
  return ok.find((s) => s === picked) ?? ok[0] ?? "inspection";
}
