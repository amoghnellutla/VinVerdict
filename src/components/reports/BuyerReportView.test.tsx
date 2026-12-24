import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { accordInput } from "@/lib/buyer-report/accord2017.fixture";
import { cleanReport } from "@/lib/buyer-report/clean";
import { buildReport, CALL_TEXT, reportAnchor } from "@/lib/buyer-report/report";
import { BuyerReportView, smsHref } from "./BuyerReportView";

const report = buildReport(accordInput());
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
