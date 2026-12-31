/**
 * No request to MarketCheck or Auto.dev leaves the app uncounted (Amogh must never be charged): each function that
 * fetches from them is called only as `metered(claim, provider, () => thatFunction(…))`. A new one that isn't fails here.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [join(dir, e.name)] : []));
const code = files("src").map((f) => ({ f: f.replace(/\\/g, "/"), s: readFileSync(f, "utf8") }));
const HOST = /https:\/\/api\.(?:marketcheck\.com|auto\.dev)\//;

/** The functions whose body holds a request to a metered host: from its `function name(` to the next top-level one. */
const spenders = code.flatMap(({ f, s }) => s.split(/^(?=(?:export )?(?:async )?function )/m).filter((part) => HOST.test(part) && /^(?:export )?(?:async )?function /.test(part)).map((part) => ({ f, name: /function (\w+)/.exec(part)![1] })));

it("finds the functions that spend", () => {
  // Live by VIN (2), history, price model, sold, for sale, deal search, deal's Auto.dev page, search (2).
  expect(spenders.map((x) => x.name).sort()).toEqual(["autoDevByVin", "autoDevPage", "autoDevSearch", "fetchVinHistory", "forSaleNearby", "marketCheckByVin", "marketCheckPrice", "mcSearch", "searchDealers", "searchPrivate", "soldNearby"]);
  // Every mention of a metered address is inside one of them.
  for (const { f, s } of code) for (const part of s.split(/^(?=(?:export )?(?:async )?function )/m)) if (HOST.test(part)) expect(/^(?:export )?(?:async )?function /.test(part), f).toBe(true);
});

it.each(spenders)("$name is only called through the meter", ({ name }) => {
  let through = 0;
  for (const { f, s } of code) {
    for (const m of s.matchAll(new RegExp(`(?<!function )\\b${name}\\(`, "g"))) {
      const before = s.slice(Math.max(0, m.index - 260), m.index);
      // Straight inside metered's callback, or inside a helper (`counted`, `run`) that is itself `metered(claim, …, job)`.
      const ok = /metered\([^\n]*=> $/.test(before) || (/\(\) => $/.test(before) && /counted\("(?:marketcheck|autodev)"[^]*$/.test(before));
      expect(ok, `${f}: …${before.slice(-90)}${name}(`).toBe(true);
      through++;
    }
  }
  // The two live lookups go by reference: `metered(claim, …, () => fn(vin))` over the list of steps.
  if (/ByVin$/.test(name)) expect(code.find((x) => x.f.endsWith("lib/live/client.ts"))!.s).toMatch(/await metered\(claim, [^\n]+=> fn\(vin\)\)/);
  else expect(through).toBeGreaterThan(0);
});
