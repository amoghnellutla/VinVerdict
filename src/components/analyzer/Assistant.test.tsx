import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PageContext } from "@/lib/assistant/answers";

vi.mock("@/app/actions/ai", () => ({ askCarAction: vi.fn(), readHistoryAction: vi.fn() }));

const cars = JSON.parse(readFileSync("src/lib/assistant/fixtures/ask-cars.json", "utf8")) as Record<string, PageContext>;
const none = () => {};

describe("the question box", async () => {
  const { Assistant } = await import("./Assistant");
  const html = (ctx: PageContext, o: { ai: boolean; guest: boolean }) =>
    renderToStaticMarkup(<Assistant ctx={ctx} told={[]} onTell={none} onUndo={none} onClear={none} onProof={() => true} onCheckVin={null} build={() => ""} {...o} />);

  it.each(Object.keys(cars))("is open, with 16 px text and four starters for the car: %s", (id) => {
    const h = html(cars[id], { ai: true, guest: false });
    expect(h).toContain("Ask about this car");
    expect(h).not.toMatch(/<details/);
    expect(/<textarea[^>]*class="([^"]*)"/.exec(h)?.[1]).toMatch(/\btext-base\b/);
    const list = /aria-label="Questions to start with">(.*?)<\/ul>/.exec(h)![1];
    expect(list.match(/<button/g)).toHaveLength(4);
    expect(h).not.toMatch(/\p{Extended_Pictographic}/u);
  });
  it("works the same with the AI off", () => {
    const h = html(cars.bad, { ai: false, guest: true });
    expect(h).toContain("How bad is the accident?");
    expect(h).not.toMatch(/free AI/);
  });
  it("keeps an empty live region on the page, so the first answer is read out", () => expect(html(cars.fair, { ai: true, guest: false })).toContain('<div aria-live="polite"></div>'));
  it("every button and link in it is at least 44 px high under a finger", () => {
    const h = html(cars.fair, { ai: true, guest: false });
    for (const m of h.matchAll(/<button[^>]*class="([^"]*)"/g)) expect(m[1]).toContain("pointer-coarse:min-h-11");
    // The ones that only show later (Undo, Clear all, follow-ups, links, "Read it closely"): from the source.
    const src = readFileSync("src/components/analyzer/Assistant.tsx", "utf8");
    const tags = [...src.slice(src.indexOf("<section")).matchAll(/<(?:button|ExternalLink)\b[\s\S]*?className=(\S+)/g)];
    expect(tags.length).toBeGreaterThanOrEqual(10);
    for (const t of tags) expect(t[0]).toMatch(/className=\{`/);
    expect(src.slice(src.indexOf("<section"))).not.toMatch(/className="(?:btn|link)\b/);
  });
  it("records a clean inspection only from the tap on Yes", () => {
    const src = readFileSync("src/components/analyzer/Assistant.tsx", "utf8");
    // One way in for facts read from words (it drops a pass), and one for the tap.
    const calls = [...src.matchAll(/\bonTell\(([^;]*)/g)].map((m) => m[1]);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("now.length ? now : undefined");
    expect(src.slice(0, src.indexOf(`onTell(${calls[1]}`))).toMatch(/if \(!a\.yes\) return say\([^\n]*\n\s*const f: Passed = [^\n]*\n\s*$/);
  });
  it("sits right after the verdict in the result, never folded away", () => {
    const src = readFileSync("src/components/analyzer/Result.tsx", "utf8");
    const at = src.indexOf("<Assistant");
    const verdict = src.lastIndexOf("<VerdictSummary", at);
    expect(verdict).toBeGreaterThan(0);
    expect(src.slice(verdict, at)).not.toMatch(/<details|<RulesFit/);
  });
});
