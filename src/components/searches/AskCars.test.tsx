import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NO_QUERY, type CarsRow } from "@/lib/assistant/cars";
import type { AskCarsState } from "@/app/actions/ask-cars";

vi.mock("next/link", () => ({ default: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => <a href={href} className={className}>{children}</a> }));
const { AskCars } = await import("./AskCars");

const row: CarsRow = { key: "A", name: "2016 Toyota Camry", money: "$11,000", facts: ["90,000 mi", "Trenton, NJ"], url: "https://example.com/a", site: "Example", report: "/reports/car?vin=A", free: { url: "https://www.carfax.com/x", label: "Carfax" }, status: "Still being checked", why: "Title not confirmed.", next: "The next deep check looks for a record." };
const draw = (state: AskCarsState | null) => renderToStaticMarkup(<AskCars starters={["Which car should I look at first?"]} onAsk={async () => state!} start={state && { question: "cheapest camry", state }} />);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("Ask about your cars", () => {
  it("before he uses it: one labelled line, the example questions kept for when he does", () => {
    const html = draw(null);
    expect(text(html)).toContain("Ask about your cars");
    expect(html).toMatch(/<label for="[^"]+"[^>]*>Your question about the cars found<\/label>/);
    expect(text(html)).not.toContain("Which car should I look at first?");
    expect(text(draw({ status: "error", message: "x" }))).toContain("Which car should I look at first?");
  });

  it("an answer: the question, the sentence, each car with why and what's next, what was left out and what it was looked up by", () => {
    const html = draw({ status: "ok", unread: ["sunroof"], query: NO_QUERY, answer: { text: "One car matches.", meaning: "Camry, cheapest first", rows: [row], more: 1_200, points: ["A point"] } });
    const t = text(html);
    for (const s of ["You asked: cheapest camry", "One car matches.", "A point", "Still being checked. Title not confirmed.", "Next: The next deep check looks for a record.", "Open listing on Example : 2016 Toyota Camry, $11,000", "Open its Carfax", "Not part of this answer: “sunroof”", "1,200 more match.", "Looked up by: Camry, cheapest first."]) expect(t).toContain(s);
    expect(html).toContain('<a href="https://example.com/a" target="_blank" rel="noopener noreferrer"');
  });

  it("an error says what to do, with no car under it, and text is never markup", () => {
    expect(text(draw({ status: "error", message: "Try again in a minute." }))).toContain("Try again in a minute.");
    expect(draw({ status: "error", message: "<img src=x>" })).not.toContain("<img");
  });
});
