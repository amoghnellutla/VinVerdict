/**
 * Live check of the dealer research: one real Tavily search (1 free credit, not counted by VinVerdict's meter; Tavily's
 * own count sees it) and one free AI read. Off by default; run with:
 *   AI_LIVE=1 TAVILY_LIVE=1 npx vitest run src/lib/verdict/dealer.live --silent=false
 * Keys come from .env.local (never printed). Prints the checked claims and the facts they become, for a person to read.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ cacheLife: () => {} }));

const live = process.env.AI_LIVE === "1" && process.env.TAVILY_LIVE === "1";
if (live) {
  for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && /^(ZAI|GEMINI|GROQ|TAVILY)_API_KEY$/.test(m[1])) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

describe.skipIf(!live)("dealer research, live", () => {
  it("reads what the web says about the Raleigh Camry's dealer, every claim quoted from a page naming it", async () => {
    const { dealerResearch } = await import("./dealer-call");
    const { dealerFacts } = await import("./outside");
    const r = await dealerResearch("Raleigh Imports", "Raleigh", "NC");
    console.log("RESEARCH", JSON.stringify(r, null, 1));
    console.log("FACTS", JSON.stringify(dealerFacts(r), null, 1));
    expect(r.pages).toBeGreaterThan(0);
  }, 120_000);
});
