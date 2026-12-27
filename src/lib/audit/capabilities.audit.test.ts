/**
 * Every check the app can make is on the list (capabilities.json), with what Auto search does with it. A new server
 * action that isn't there fails here, so no check is left out of the automatic one without anyone deciding it.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import list from "./capabilities.json";

const read = (f: string) => readFileSync(f, "utf8");
const DIR = "src/app/actions";

describe("the list of checks", () => {
  it("has every server action: as a check, or as something that isn't one, with why", () => {
    const known = new Set(list.checks.flatMap((c) => (c.action ? [`${c.action.file}:${c.action.name}`] : [])));
    const missing = readdirSync(DIR).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).flatMap((f) => {
      const file = `${DIR}/${f}`;
      return [...read(file).matchAll(/^export async function (\w+)/gm)].map((m) => `${file}:${m[1]}`).filter((x) => !known.has(x) && !(x in list.notChecks));
    });
    expect(missing).toEqual([]);
  });

  it.each(list.checks)("$id: its code is where the list says", (c) => {
    for (const at of [c.action, c.runsIn]) if (at) {
      expect(existsSync(at.file), at.file).toBe(true);
      expect(read(at.file)).toMatch(new RegExp(`\\b${at.name}\\b`));
    }
    if (c.auto === "runs") expect(c.runsIn).toBeTruthy();
    // One a pick needs holds the car when it fails; one it doesn't need is said to be missing.
    if (c.mandatory) expect(c.whenItFails).toBe("checking");
    if (c.auto === "needs-owner" || c.auto === "not") expect(c.why.length).toBeGreaterThan(20);
  });
});
