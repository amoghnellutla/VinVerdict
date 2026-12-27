import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiJson, forgetAiFailures } from "./client";

/**
 * G12 for the free AI client: a provider that is disconnected, times out, or answers with nothing never becomes an
 * answer. Every failure ends as { ok: false } (the page says the analyst is busy and keeps the code-checked facts),
 * and the logs never carry a key.
 */
const KEYS = { ZAI_API_KEY: "sk-zai-SECRET-1", GEMINI_API_KEY: "sk-gem-SECRET-2", GROQ_API_KEY: "sk-groq-SECRET-3" };
const strict = (raw: unknown) => (raw && typeof raw === "object" && typeof (raw as { v?: unknown }).v === "number" ? (raw as { v: number }) : null);
const run = (fetchImpl: typeof fetch, env: Record<string, string> = KEYS) => aiJson({ messages: [{ role: "user", content: "hi" }], validate: strict, fetchImpl, env, deadlineMs: 30_000 });
const json = (body: unknown, status = 200) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("AI client when providers fail (G12)", () => {
  const logs: string[] = [];
  beforeEach(() => {
    forgetAiFailures();
    logs.length = 0;
    for (const m of ["warn", "error", "log", "info"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(" ")));
  });
  afterEach(() => vi.restoreAllMocks());

  const cases: [string, () => Promise<Response>][] = [
    ["disconnected", async () => { throw new TypeError("fetch failed"); }],
    ["timed out", async () => { throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }); }],
    ["empty body", async () => new Response("", { status: 200 })],
    ["not JSON", async () => new Response("<html>502 Bad Gateway</html>", { status: 200 })],
    ["no choices", async () => json({ choices: [] })],
    ["empty content", async () => json({ choices: [{ message: { content: "" } }] })],
    ["content not an object", async () => json({ choices: [{ message: { content: "[]" } }] })],
    ["fails the caller's checks", async () => json({ choices: [{ message: { content: '{"v":"lots"}' } }] })],
    ["HTTP 500", async () => json({ error: "x" }, 500)],
    ["HTTP 429", async () => json({ error: "rate" }, 429)],
  ];

  for (const [name, impl] of cases) {
    it(`${name}: every provider tried, no answer invented`, async () => {
      const f = vi.fn(impl);
      const r = await run(f as unknown as typeof fetch);
      expect(r).toEqual({ ok: false, reason: "busy" });
      expect(f).toHaveBeenCalledTimes(3);
      for (const k of Object.values(KEYS)) expect(logs.join("\n")).not.toContain(k);
    });
  }

  it("no keys set: unconfigured, nothing called", async () => {
    const f = vi.fn();
    expect(await run(f as unknown as typeof fetch, {})).toEqual({ ok: false, reason: "unconfigured" });
    expect(f).not.toHaveBeenCalled();
  });

  it("recovers: one provider down, the next one's checked answer is used", async () => {
    const f = vi.fn().mockRejectedValueOnce(new TypeError("fetch failed")).mockResolvedValueOnce(json({ choices: [{ message: { content: '{"v":2}' } }] }));
    const r = await run(f as unknown as typeof fetch);
    expect(r).toMatchObject({ ok: true, data: { v: 2 } });
  });
});
