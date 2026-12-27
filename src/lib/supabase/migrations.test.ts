import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The SQL in supabase/migrations (run by hand in the Supabase SQL editor), read as text: CLAUDE.md's "RLS on every
 * table", and every security-definer function pins its search_path (so a table or function of the same name in
 * another schema can't stand in for the real one). Offline: nothing connects to Supabase.
 */
const DIR = join(process.cwd(), "supabase", "migrations");
const sql = readdirSync(DIR)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => ({ f, text: readFileSync(join(DIR, f), "utf8").replace(/\r\n/g, "\n").replace(/--[^\n]*/g, "") }));

describe("Supabase migrations", () => {
  it("are found", () => {
    expect(sql.length).toBeGreaterThanOrEqual(19);
  });

  it("every table they create has row-level security turned on", () => {
    const created = new Set(sql.flatMap(({ text }) => [...text.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?([\w.]+)/gi)].map((m) => m[1].toLowerCase())));
    const rls = new Set(sql.flatMap(({ text }) => [...text.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?([\w.]+)\s+enable\s+row\s+level\s+security/gi)].map((m) => m[1].toLowerCase())));
    expect(created.size).toBeGreaterThanOrEqual(20);
    for (const t of created) expect(rls.has(t), `${t} has no "enable row level security"`).toBe(true);
  });

  it("every security-definer function sets its search_path", () => {
    let n = 0;
    for (const { f, text } of sql) {
      for (const m of text.matchAll(/create\s+(?:or\s+replace\s+)?function\s+([\w.]+)[\s\S]*?\$(\w*)\$[\s\S]*?\$\2\$[^;]*;/gi)) {
        const stmt = m[0];
        // The function's header and its trailing options (before and after the body).
        const outside = stmt.replace(/\$(\w*)\$[\s\S]*?\$\1\$/, "");
        if (!/security\s+definer/i.test(outside)) continue;
        n++;
        expect(outside, `${f}: ${m[1]}`).toMatch(/set\s+search_path\s*(=|to)/i);
      }
    }
    expect(n).toBeGreaterThanOrEqual(25);
  });
});
