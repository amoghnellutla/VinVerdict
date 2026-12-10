/**
 * Live check of the AI analyst on the free AI services (free calls, but rate-limited).
 * Off by default so `npm test` stays offline; run with:
 *   AI_LIVE=1 npx vitest run src/lib/verdict/analyst.live --silent=false
 * Keys come from .env.local (never printed). Prints the checked verdict, for a person to read.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ cacheLife: () => {} }));

const live = process.env.AI_LIVE === "1";
if (live) {
  for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && /^(ZAI|GEMINI|GROQ)_API_KEY$/.test(m[1])) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

describe.skipIf(!live)("AI analyst, live", () => {
  it.each([
    null,
    "Is this a good deal for a clean-title, no-accident buyer under $15k?",
  ])("gives a checked verdict on the Raleigh Camry (question: %s)", async (question) => {
    const { aiJson } = await import("@/lib/ai/client");
    const { analystMessages, checkVerdict } = await import("./analyst");
    const { camryFacts } = await import("./camry.fixture");
    const r = await aiJson({ messages: analystMessages(camryFacts, question), validate: (raw) => checkVerdict(raw, camryFacts, question), maxTokens: 1_400 });
    console.log("VERDICT", JSON.stringify(r, null, 1));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.decision).toBe("skip");
      expect(r.data.reasons[0].cites.some((c) => c.startsWith("rule:") || c.includes("accident"))).toBe(true);
    }
  }, 120_000);
});
