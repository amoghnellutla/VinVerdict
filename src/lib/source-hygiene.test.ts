import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// A shell edit once turned "\b" in a regex into a backspace character: the code still compiled but the regex
// meant something else (2026-12-05). No source file may contain invisible control characters.
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx|css|json)$/.test(f) ? [p] : [];
  });
}

// Reads every source file: about a second alone, past Vitest's 5 seconds when the whole suite runs on a busy machine.
describe("source files", { timeout: 60_000 }, () => {
  it("contain no control characters (backspace, vertical tab, form feed, NUL…)", () => {
    const bad = files("src").filter((f) => /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });
});
