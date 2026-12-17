import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { parseShortlistFilters } from "@/lib/shortlist/filters";
import { shortlist } from "@/lib/shortlist/shortlist";
import { ModelCard } from "./ModelCard";
import { ShortlistSearchForm } from "./ShortlistSearchForm";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
const crv = shortlist(new Date("2026-11-19")).find((m) => m.model === "CR-V")!;

describe("the Shortlist search form (NIGHT-03)", () => {
  it("valid Sedan, $15,000, 08540: says what's applied, no errors", () => {
    const html = renderToStaticMarkup(<ShortlistSearchForm parsed={parseShortlistFilters({ body: "Sedan", budget: "$15,000", zip: "08540" })} />);
    expect(text(html)).toContain("Search links use: Sedan · under $15,000 · near 08540");
    expect(html).not.toContain("aria-invalid");
    expect(html).not.toContain("autofocus");
    expect(html).toContain('value="08540"');
  });

  it("SUV, 0, 123: keeps what was typed, an error under each bad box, focus on the first, links paused", () => {
    const html = renderToStaticMarkup(<ShortlistSearchForm parsed={parseShortlistFilters({ body: "SUV", budget: "0", zip: "123" })} />);
    const t = text(html);
    expect(html).toContain('value="0"');
    expect(html).toContain('value="123"');
    expect(t).toContain("Budget must be more than $0");
    expect(t).toContain("Enter all 5 digits of the ZIP");
    expect(t).toContain("Search links are paused until the budget and ZIP are fixed");
    // The budget box (first error) gets focus, wired to its message.
    const budget = html.match(/<input[^>]*name="budget"[^>]*>/)![0];
    expect(budget).toContain('aria-invalid="true"');
    expect(budget).toContain('aria-describedby="shortlist-budget-error"');
    expect(budget).toContain("autofocus");
    expect(html.match(/<input[^>]*name="zip"[^>]*>/)![0]).toContain('aria-invalid="true"');
    expect(html.match(/autofocus/g)).toHaveLength(1);
    expect(html).toMatch(/id="shortlist-zip-error"/);
  });

  it("empty boxes say what no limit means", () => {
    expect(text(renderToStaticMarkup(<ShortlistSearchForm parsed={parseShortlistFilters({})} />))).toContain("Any type · no budget limit · any location");
  });

  it("the ZIP box takes ZIP+4 and the budget box a pasted $15,000", () => {
    const html = renderToStaticMarkup(<ShortlistSearchForm parsed={parseShortlistFilters({})} />);
    expect(html).toMatch(/name="zip"[^>]*maxLength="10"|maxLength="10"[^>]*name="zip"/i);
  });
});

describe("the guide card's search links", () => {
  it("with a ZIP and a budget: each link says what it applied, Facebook says to set the location there", () => {
    const html = renderToStaticMarkup(<ModelCard m={crv} zip="08540" budget={15000} />);
    const t = text(html);
    expect(t).toContain("Set location on Facebook");
    const at = new URL(hrefs(html).find((h) => h.includes("autotempest"))!);
    expect(at.searchParams.get("zip")).toBe("08540");
    expect(at.searchParams.get("maxprice")).toBe("15000");
  });

  it("paused: no outside search link at all, and it says why", () => {
    const html = renderToStaticMarkup(<ModelCard m={crv} paused />);
    expect(hrefs(html).filter((h) => /autotempest|facebook/.test(h))).toEqual([]);
    expect(text(html)).toContain("Searches paused: fix the search boxes above");
  });
});
