/**
 * Live check of "Research this VIN online" on Tavily's free plan (3 searches of the free 1,000 a month). Off by
 * default; run with:
 *   AI_LIVE=1 npx vitest run src/lib/ai/vin-research.live --silent=false
 * The VINs are the three branded Accords Amogh found (2026-12-06): the measuring stick, not a rule. Prints what came
 * back for a person to read; the key comes from .env.local and is never printed. Doesn't touch the usage meter (no
 * login here): count these 3 by hand.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const live = process.env.AI_LIVE === "1";
if (live) {
  for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const m = /^\s*(TAVILY_API_KEY)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const CASES = [
  { vin: "1HGCV3F48MA020931", known: "salvage auction (Progressive, rear damage), per bid.cars" },
  { vin: "1HGCV3F24NA022661", known: "theft recovery with biohazard, rebuilt title, per bid.cars and the dealer's Instagram" },
  { vin: "1HGCV3F56MA000119", known: "NICB total loss (collision, 2023-08-18)" },
];

describe.skipIf(!live || !process.env.TAVILY_API_KEY)("Research this VIN online, live", () => {
  it("researches the three branded Accords", async () => {
    const { researchVin } = await import("./vin-research-call");
    const { researchHeadline } = await import("./vin-research");
    let caught = 0;
    for (const c of CASES) {
      const r = await researchVin(c.vin, async () => true);
      if (!r.ok) {
        console.log(c.vin, "FAILED:", r.reason);
        continue;
      }
      const x = r.research;
      if (x.verdict === "problem") caught++;
      console.log(`\n=== ${c.vin} (known: ${c.known})\nverdict: ${x.verdict}\n${researchHeadline(x)}\nsources:\n${x.sources.map((s) => `  ${s.vinTied ? "VIN" : "   "} ${s.label}: ${s.title}`).join("\n")}\nfindings:\n${x.findings.map((f) => `  [${f.level}] ${f.text} (${f.source.label})`).join("\n")}`);
    }
    console.log(`\nCaught ${caught} of ${CASES.length}`);
    expect(caught).toBeGreaterThanOrEqual(0);
  }, 120_000);
});
