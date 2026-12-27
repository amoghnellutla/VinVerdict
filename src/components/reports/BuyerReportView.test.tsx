import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import * as A from "@/lib/buyer-report/accord2017.fixture";
import { accordInput } from "@/lib/buyer-report/accord2017.fixture";
import { cleanReport } from "@/lib/buyer-report/clean";
import { buildReport, CALL_TEXT, reportAnchor } from "@/lib/buyer-report/report";
import { BuyerReportView, smsHref } from "./BuyerReportView";

// A variant of the recorded Accord (2026-12-24, audit Deep Check risk 2): the 2019 found the same day with its clean
// title on record and $10,400 with fees, so the "Don't buy it as listed" call block still renders in full here. The
// recorded case itself (title not on record, $11,095) is Buy only if: checked at the end of this file.
const ALT_ON_RECORD = { ...A.ALTERNATIVES[0], cost: 10_400, price: 10_400, titleOnRecord: true };
const report = buildReport(accordInput({ alternatives: [ALT_ON_RECORD, A.ALTERNATIVES[1]] }));
const html = renderToStaticMarkup(<BuyerReportView report={report} id={reportAnchor(report.key)} />);
const decode = (s: string) => s.replace(/&#x27;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const text = decode(html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "));

describe("the buyer's report page for the 2017 Accord", () => {
  it("leads with the call", () => {
    expect(text).toContain(CALL_TEXT["not-as-listed"]);
    expect(text.indexOf("Don't buy it as listed")).toBeLessThan(text.indexOf("Your rules"));
    expect(html).toContain(`id="${reportAnchor(report.key)}"`);
  });

  it("has every section, in order", () => {
    // The call block first: the call, what must check out, the car already found.
    const call = ["Don't buy it as listed", "Buy only if", "Already found:"].map((s) => text.indexOf(s));
    expect(call.every((x) => x >= 0)).toBe(true);
    expect([...call].sort((a, b) => a - b)).toEqual(call);
    // Then the sections, each under its own heading, in this order.
    const heads = [...html.matchAll(/<h4[^>]*>([^<]*)<\/h4>/g)].map((m) => decode(m[1]));
    expect(heads).toEqual(["Your rules", "The car", "Its life story", "Photos", "The seller", "Money", "Cost to own", "Before you buy", "Inspection list", "What would change the call", "What couldn't be checked"]);
    expect(call[2]).toBeLessThan(text.indexOf("Your rules"));
  });

  it("names both recalls, the dealer message, and the free NICB check", () => {
    expect(text).toContain("23V858000");
    expect(text).toContain("26V332000");
    expect(text).toContain(report.message);
    expect(html).toContain('href="https://www.nicb.org/vincheck"');
  });

  it("an unprinted fee says 'unknown, ask', and each line shows where it comes from", () => {
    expect(text).toContain("unknown, ask");
    expect(text).toContain("On record");
    expect(text).toContain("Seller says");
    expect(text).toContain("VinVerdict's estimate");
  });

  it("offers the message by text when there's a phone number, with the body encoded", () => {
    expect(html).toContain(`href="sms:+12527730100?&amp;body=${encodeURIComponent(report.message).replace(/'/g, "&#x27;")}"`);
    expect(smsHref("(252) 773-0100", "a & b")).toBe("sms:+12527730100?&body=a%20%26%20b");
    expect(smsHref("12", "x")).toBeNull();
  });

  it("outside links open safely, and nothing in it can run", () => {
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/javascript:/i);
    for (const a of html.match(/<a [^>]*href="https?:[^>]*>/g) ?? []) expect(a).toContain('rel="noopener noreferrer"');
  });

  it("listing text is shown as text, never as markup", () => {
    const evil = cleanReport({ ...JSON.parse(JSON.stringify(report)), headline: '<img src=x onerror="alert(1)">', name: "<script>alert(1)</script>" })!;
    const out = renderToStaticMarkup(<BuyerReportView report={evil} />);
    expect(out).not.toMatch(/<script|<img/i);
    expect(out).toContain("&lt;script&gt;");
  });
});

const plain = (r: ReturnType<typeof buildReport>) => decode(renderToStaticMarkup(<BuyerReportView report={r} />).replace(/<[^>]+>/g, " ").replace(/\s+/g, " "));

describe("the recorded Accord as found (its alternative's title not on record)", () => {
  it("renders Buy only if, keeps the 2019 side by side, and says nothing is 'already found'", () => {
    const t = plain(buildReport(accordInput()));
    expect(t).toContain(CALL_TEXT["buy-if"]);
    expect(t).not.toContain("Don't buy it as listed");
    expect(t).not.toContain("Already found:");
    expect(t).toContain("2019 Honda Accord Hybrid");
    expect(t).toContain("The out-the-door price in writing, with every fee listed");
  });
});

describe("the VIN line when NHTSA's decoder didn't answer (audit Deep Check risk 1)", () => {
  it("renders the listing's words and 'VIN decode unavailable', never 'decodes to'", () => {
    const t = plain(buildReport(accordInput({ car: { ...accordInput().car, decoded: false, decodedTrim: null } })));
    expect(t).toContain("VIN decode unavailable");
    expect(t).toContain("Listing says: 2017 Honda Accord Touring");
    expect(t).not.toContain("decodes to");
  });
});

describe("a kept 'Buy it' on a car the board holds now", () => {
  const buy = { ...report, call: "buy" as const, headline: "A fair price for a clean car.", at: "2026-12-20T12:00:00Z" };
  it("says why it isn't on Best so far, and gives the call as that day's answer", () => {
    const html = renderToStaticMarkup(<BuyerReportView report={buy} held="4 accidents reported" />);
    const head = html.slice(0, html.indexOf("</header>"));
    expect(head.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")).toContain("Not on Best so far now 4 accidents reported. On Dec 20, 2026 this deep check said “Buy it”");
    expect(head).not.toMatch(/text-good|border-l-good|A fair price/);
  });
  it("a \"Buy only if\" too: once four accidents are known, no line of the call speaks for buying", () => {
    const html = renderToStaticMarkup(<BuyerReportView report={{ ...buy, call: "buy-if", conditions: ["The history report shows no accidents"] }} held="4 accidents reported" />);
    const head = html.slice(0, html.indexOf("</header>")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(head).toContain("Not on Best so far now 4 accidents reported. This deep check, from Dec 20, 2026, still had open questions");
    expect(head).not.toMatch(/Buy (?:it|only if)|A fair price/);
  });
  it("control: with nothing holding it, the call stands", () => {
    const html = renderToStaticMarkup(<BuyerReportView report={buy} />);
    expect(html.slice(0, html.indexOf("</header>"))).toMatch(/border-l-good[\s\S]*Buy it[\s\S]*A fair price/);
  });
});
