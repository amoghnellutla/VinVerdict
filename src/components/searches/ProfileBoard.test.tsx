/** The nationwide board's markup: what's open, what's folded, and what may be green. Real browser checks are done apart. */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { evidence, input, money, type Spec } from "@/lib/profile/fixture";
import { GROUP_ROWS, profileBoard } from "@/lib/profile/view";

vi.mock("next/link", () => ({ default: ({ href, prefetch, children, ...rest }: { href: string; prefetch?: boolean; children: ReactNode }) => { void prefetch; return <a href={href} {...rest}>{children}</a>; } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
vi.mock("@/app/actions/guard", () => ({ goOnAction: async () => ({ ok: true }) }));
const { ProfileBoard } = await import("./ProfileBoard");
const { NationwideSetting } = await import("@/components/settings/NationwideSetting");

const draw = (specs: Spec[], o: Parameters<typeof input>[1] = {}) => renderToStaticMarkup(<ProfileBoard b={profileBoard(input(specs, o))} />);
const text = (html: string) => html.replace(/<span class="sr-only">[^<]*<\/span>/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");
/** What's on the page before anything is opened. */
const closed = (html: string) => { let h = html; for (let k = 0; k < 6; k++) h = h.replace(/<details[^>]*>(<summary[^>]*>(?:(?!<\/summary>).)*<\/summary>)(?:(?!<details|<\/details>).)*<\/details>/g, "$1"); return text(h); };

describe("the nationwide board on the page", () => {
  it("one best offer is open; its evidence is one fold down and the record two", () => {
    const html = draw([{ serial: 401, trim: "Alpha" }, { serial: 402, trim: "Bravo" }, { serial: 403, trim: "Hurt", gates: { accidents: "fail" } }]);
    const open = closed(html);
    expect(open).toContain("Best verified offer found");
    expect(open).toContain("$12,000 cash");
    expect(open).toContain("$13,200 to $13,900 delivered");
    expect(open).toContain("36 MPG combined");
    expect(open).toContain("Next: Confirm it's still for sale, then see it in person.");
    expect(open).toMatch(/Excluded 1/);
    for (const x of ["Biggest risk", "Why this one?", "What each source said", "Hurt"]) expect(open).not.toContain(x);
    for (const x of ["Biggest risk", "Why this one?", "What could disqualify it?", "What would make the runner-up cheaper?", "What changed", "What each source said", "Check history"]) expect(text(html)).toContain(x);
    // Folds are native, so they open from the keyboard, and each says whose it is to a screen reader.
    expect(html.match(/<details/g)!.length).toBe(html.match(/<summary/g)!.length);
    expect(html).toMatch(/About this car<span class="sr-only">: 2020 Toyota Camry Hybrid Alpha/);
    expect(html).not.toMatch(/uppercase|→|animate-/);
  });
  it("a seller's own word is never green", () => {
    const only = (e: ReturnType<typeof evidence>[]) => draw([{ serial: 404, trim: "Solo", evidence: e }]);
    expect(only([evidence("X", "title", { vin: null, origin: "the ad" })])).not.toMatch(/text-good/);
    expect(draw([{ serial: 404, trim: "Solo" }])).toMatch(/text-good/);
  });
  it("no car, no search and no source each say so and promise nothing", () => {
    const t = text(draw([], { scan: null }));
    expect(t).toContain("No car passes every check yet");
    expect(t).toContain("No car has been found yet.");
    expect(t).toContain("Next search");
    expect(t).toContain("No search has finished yet");
    expect(t).toContain("What the last search covered isn't known.");
    expect(t).toMatch(/Closest to a pick none Checking none Excluded none/);
    expect(t).not.toMatch(/Best verified/);
  });
  it("long names wrap and huge counts are capped with the rest named", () => {
    const long = "Longunbrokentrimnamethatneverends".repeat(5);
    const html = draw([{ serial: 405, trim: long }, ...Array.from({ length: GROUP_ROWS + 3 }, (_, k): Spec => ({ serial: 500 + k, trim: `C${k}`, gates: { owners: "pending", identity: "pending" }, money: null }))]);
    expect(html).toContain(long);
    expect(html).toMatch(/<h3 class="[^"]*overflow-wrap:anywhere/);
    expect(text(html)).toContain("3 more not shown here.");
  });
  it("listing text is text: markup in a name or a record is shown, not run", () => {
    const html = draw([{ serial: 406, trim: "<img src=x onerror=alert(1)>", evidence: [evidence("X", "title", { origin: "<script>", url: "javascript:alert(1)" })], money: money(12_000) }]);
    expect(html).not.toMatch(/<img|<script|href="javascript/);
  });
});

it("Settings names one switch for each state", () => {
  const s = { requires: ["Sedans only"], readings: [{ term: "Miles", text: "No limit." }], schedule: "1 AM", notes: true };
  const button = (state: "on" | "paused" | "off") => renderToStaticMarkup(<NationwideSetting s={{ ...s, state }} />).match(/<button[^>]*>([^<]*)</)![1];
  const page = (notes: boolean | null) => renderToStaticMarkup(<NationwideSetting s={{ ...s, state: "on", notes }} />);
  expect([page(false), page(true), page(null)].map((h) => h.includes("20261228b_outbox.sql"))).toEqual([true, false, false]);
  expect([button("off"), button("on"), button("paused")]).toEqual(["Turn on nationwide sedans", "Pause nationwide sedans", "Resume nationwide sedans"]);
});

describe("the pause and the night check on the page", () => {
  it("a pause is the first thing said, with what was found as plain text and his way to go on; the night check is folded", () => {
    const html = draw([{ serial: 460, trim: "Alpha" }], { pause: { id: "a".repeat(16), words: "Paused: a car was recommended that shouldn't have been.", found: ["<b>x</b>"] }, audit: ["Audit of 2026-12-28: 0 wrong of 4 checked"] });
    const open = closed(html);
    expect(open.indexOf("Paused:")).toBeLessThan(open.indexOf("Best"));
    expect(open).toContain("I've looked, go on");
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(open).not.toContain("0 wrong of 4");
    expect(text(html)).toContain("Audit of 2026-12-28: 0 wrong of 4 checked.");
    expect(draw([{ serial: 461, trim: "Alpha" }])).not.toContain("Paused");
  });
});
