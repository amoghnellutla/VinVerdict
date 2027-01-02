/**
 * The one message to a car's seller under the nationwide profile: only what this car's gates still leave open and a
 * seller can answer, each thing asked once, in one or two sentences. A draft to copy: VinVerdict never sends it. Pure.
 */
import { carName } from "@/lib/deal/market";
import type { Decision } from "@/lib/searches/eligibility";
import { priceQuestion, type Reviewed } from "@/lib/searches/review";
import { list, openGates, vinOf } from "./facts";
import type { GateId } from "./types";

/** The records that one vehicle history report answers together. */
const REPORT: GateId[] = ["title", "accidents", "owners", "use", "auction"];
const REPORT_WORD: Partial<Record<GateId, string>> = { title: "title", accidents: "accident and damage", owners: "owner", use: "past use", auction: "auction" };

/** What to ask the seller for, most important first; empty when nothing open is theirs to answer. */
export function sellerQuestions(r: Reviewed, d: Decision): string[] {
  const open = openGates(d).filter((g) => g.state === "pending" || g.state === "conflict");
  const has = (id: GateId) => open.some((g) => g.id === id);
  const vin = vinOf(r);
  const mine = r.car.seller === "private";
  const history = open.filter((g) => REPORT.includes(g.id));
  const clash = history.filter((g) => g.state === "conflict").map((g) => REPORT_WORD[g.id]!);
  const feesOpen = !mine && d.checks.some((c) => c.id === "fees" && c.status !== "ok");
  return [
    has("identity") ? (vin ? "a photo of the VIN plate on the dashboard" : "the full VIN") : null,
    history.length ? `the dated Carfax or AutoCheck report${vin ? " for this VIN" : ""}${clash.length ? ` and anything that explains the ${list(clash)} records that disagree` : ""}` : null,
    has("title") && mine ? "a photo of the title in your name" : null,
    has("service") ? "the service receipts you have, with their dates and miles" : null,
    has("battery") ? "the hybrid battery's test report, if it has been tested" : null,
    has("recalls") ? "proof of any recall repairs" : null,
    has("mechanical") ? "any recent inspection report or repair estimate" : null,
  ].filter((x): x is string => !!x).concat(
    // Answered in words, not with a document: they go last, as "and confirm".
    [has("transmission") ? "confirm that it's an automatic" : null, has("offer") || feesOpen ? `confirm the cash price${mine ? "" : " including every required fee"}` : null].filter((x): x is string => !!x),
  );
}

/** The draft, or null when nothing is left to ask this seller. */
export function sellerDraft(r: Reviewed, d: Decision): string | null {
  if (d.outcome === "excluded" || d.outcome === "unavailable") return null;
  // Its number can't be the price: that's the one thing to ask first.
  if (r.notPrice) return priceQuestion(r);
  const asks = sellerQuestions(r, d);
  if (!asks.length) return null;
  const send = asks.filter((a) => !a.startsWith("confirm "));
  const confirm = asks.filter((a) => a.startsWith("confirm ")).map((a) => a.slice(8));
  const vin = vinOf(r);
  const which = `the ${carName(r.car) || "car"} you have listed at $${r.price.toLocaleString("en-US")}${vin ? ` (VIN ${vin})` : ""}`;
  const ask = [send.length ? `share ${list(send)}` : null, confirm.length ? `confirm ${list(confirm)}` : null].filter(Boolean).join(send.length > 1 ? ", and " : " and ");
  return `Hi, I'm interested in ${which}. ${openGates(d).some((g) => g.id === "offer") ? "Is it still available? " : ""}Could you ${ask}? Thank you.`.slice(0, 1_500);
}
