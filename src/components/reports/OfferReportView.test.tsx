/** The nationwide report as it prints: what's on each page, and that an unfinished one can't pass for a finished one. */
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { evidence, input, money, NOW, type Spec } from "@/lib/profile/fixture";
import { offerReport } from "@/lib/profile/report";
import { rowFor } from "@/lib/profile/view";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
const { OfferReportView } = await import("./OfferReportView");

function report(specs: Spec[], trim = specs[0].trim) {
  const own = rowFor(input(specs), (r) => r.car.trim === trim)!;
  const rep = offerReport({ r: own.x.r, row: own.row, money: own.money, at: NOW, gaps: ["Not read lately: Autotrader (never)."] });
  return { rep, own, html: renderToStaticMarkup(<OfferReportView rep={rep} listing={{ url: own.x.r.url, deepLink: null, place: null }} attach={<p>ATTACH</p>} />) };
}
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const pages = (html: string) => html.split(/<section class="offer-page/).slice(1).map((x) => text(`<${x}`));

describe("the nationwide report", () => {
  it("page one has status, identity, price basis, three reasons and the next action; page two the cost and gaps; then the sources", () => {
    const { html, own } = report([{ serial: 601, trim: "Alpha" }]);
    const [one, two, three] = pages(html);
    const vin = own.x.r.car.vin!;
    for (const x of ["Passed every check", vin, "90,000 mi", "36 MPG combined", "$12,000 cash: the price and the seller's required fees.", "$13,200 to $13,900 delivered", "Compared with asking prices as of Dec 17, 2026, not sale prices.", "Next: Confirm it's still for sale", "Made Thursday, December 17, 2026", `https://vinverdict.vercel.app/reports/car?vin=${vin}`]) expect(one).toContain(x);
    expect(one).not.toContain("Pending");
    expect(report([{ serial: 601, trim: "Alpha" }]).rep.reasons).toHaveLength(3);
    for (const x of ["Shipping", "$700 to $1,400", "Estimate. No quote yet.", "Owning it for five years", "Not included: insurance.", "Every check has an answer.", "Not read lately"]) expect(two).toContain(x);
    expect(three).toContain("AutoCheck, on title: ok. Dated Dec 10, 2026");
    expect(html.match(/report-full-only/g)).toHaveLength(1);
  });
  it("an unfinished one says so on page one, by name, and never says it passed", () => {
    const { html, rep } = report([{ serial: 602, trim: "Open", gates: { accidents: "pending", service: "pending" } }]);
    const [one, two] = pages(html);
    expect(rep.status).toBe("Pending. Promising, still checking");
    expect(one).toContain("This report isn't finished and doesn't recommend the car. Still open: accidents and damage and service records.");
    expect(one).not.toMatch(/Passed every check|see it in person/);
    expect(two).toContain("Settle the accidents.");
    expect(html).toMatch(/report-verdict[^"]*text-warn/);
    // The draft is for the screen, and isn't on the paper copy.
    expect(html).toMatch(/print-hidden"><h2[^>]*>Ask the seller/);
  });
  it("before the rules or the money are worked out, it says that instead of a number", () => {
    const own = rowFor(input([{ serial: 603, trim: "Bare", money: null, evidence: [], gates: { value: "pending" } }]), () => true)!;
    const bare = { ...own.row, checks: [], sources: [] };
    const html = renderToStaticMarkup(<OfferReportView rep={offerReport({ r: own.x.r, row: bare, money: null, at: NOW, gaps: [] })} listing={{ url: own.x.r.url, deepLink: null, place: null }} />);
    const t = text(html);
    expect(t).toContain("Only the asking price is known");
    expect(t).toContain("Nothing beyond the asking price has been worked out for this car yet.");
    expect(t).toContain("so none of its checks count");
    expect(t).not.toMatch(/\$0\b|NaN|undefined/);
  });
  it("an excluded car leads with what's against it", () => {
    const { rep } = report([{ serial: 604, trim: "Hurt", gates: { accidents: { state: "fail", text: "AutoCheck reports 2 accidents" }, service: "pending" } }]);
    expect(rep.status).toMatch(/^Excluded/);
    expect(rep.reasons[0]).toBe("AutoCheck reports 2 accidents.");
    expect(rep.row.message).toBeNull();
  });
  it("a cost with no known top or no figure is said that way", () => {
    const m = money(12_000);
    const { html } = report([{ serial: 605, trim: "Far", money: { ...m, lines: [...m.lines, { id: "reg", label: "Registration", amount: null, basis: "law", note: "Weight class not known", source: null }], routes: [{ kind: "ship", total: { low: 900, high: null }, lines: [], walkAway: { low: 250, high: 250 } }] } }]);
    expect(pages(html)[1]).toContain("Registration Not known Not known. Weight class not known.");
    expect(pages(html)[1]).toContain("Shipping it: $900 or more. If you turn it down after seeing it, that part costs $250.");
  });
  it("records' text is text", () => {
    const { html } = report([{ serial: 606, trim: "<b>x</b>", evidence: [evidence("X", "title", { origin: "<script>alert(1)</script>", url: "javascript:alert(1)" })] }]);
    expect(html).not.toMatch(/<script|<b>|href="javascript/i);
  });
  it("the pages break on paper, and the quick copy leaves the appendix out", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/\.offer-page \+ \.offer-page \{ break-before: page;/);
    expect(css).toMatch(/html\.print-quick \.car-report \.report-full-only \{ display: none !important; \}/);
  });
});
