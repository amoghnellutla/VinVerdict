import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { checkDealSheet } from "./check";
import { EXAMPLES } from "./example";
import { parseDealSheet } from "./parse";
import { redactDealSheet } from "./redact";
import { usd } from "@/lib/format";

/**
 * The Night Drive monitor (monitor/run.cjs) passes its "Dealer example" step only when /deal shows the example's
 * answer, not just the example text in the box (R20: a healthy page with a broken check must not count as working).
 * The answer it waits for is pinned there; this keeps the pin equal to what the production rules say, computed the way
 * /deal does it (DealStandalone → DealSheet: the used-car example, its ad price and fee, its state, no model year).
 */
const require = createRequire(import.meta.url);
const monitor = require("../../../monitor/run.cjs") as { QUOTE_ANSWER: string };

function pageHeadline(): string {
  const ex = EXAMPLES.used;
  const sheet = parseDealSheet(redactDealSheet(ex.paper).text);
  const c = checkDealSheet({ sheet, ad: { price: ex.ad.price, docFee: ex.ad.docFee, sellerType: "dealer" }, state: ex.state, modelYear: null, condition: "used", myAprPct: null });
  // The same order as DealSheet.tsx's headline.
  if (c.takeOff.upTo > 0) return `Up to ${usd(c.takeOff.upTo)} you can ask them to take off the price`;
  return "no take-off";
}

describe("the monitor's pinned answer for the /deal example", () => {
  it("is the headline the production rules give the example", () => {
    expect(monitor.QUOTE_ANSWER).toBe(pageHeadline());
  });

  it("is an answer, not the example's own text (the box holds that before any check runs)", () => {
    expect(EXAMPLES.used.paper).not.toContain(monitor.QUOTE_ANSWER);
    expect(monitor.QUOTE_ANSWER).toMatch(/^Up to \$[\d,]+ you can ask them to take off the price$/);
  });
});
