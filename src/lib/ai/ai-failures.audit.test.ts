/**
 * When the AI is late, broken, over its quota or answering about an older price (test A07 of the owner's brief of
 * 2026-12-26): no AI verdict, a bounded number of tries, and the facts' own summary still there. The real client and
 * the real checker, with only the network faked.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forgetAiFailures } from "./client";
import { CASES } from "./quality/cases";
import { codeVerdict } from "@/lib/verdict/analyst";
import { aiVerdict } from "@/lib/searches/deep-ai";

const facts = CASES.find((c) => c.id === "clean-01-all-met")!.facts;
const GOOD = { decision: "strong", critical: "price", headline: "A good deal at $12,400.", reasons: [{ text: "The $12,400 asking price is a good deal.", cites: ["price"] }], next: "inspection", changeMind: [] };
const reply = (content: unknown, status = 200) => new Response(JSON.stringify({ choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }] }), { status });
const net = vi.fn();

beforeEach(() => {
  forgetAiFailures();
  net.mockReset();
  vi.stubGlobal("fetch", net);
  for (const k of ["ZAI_API_KEY", "GEMINI_API_KEY", "GROQ_API_KEY"]) vi.stubEnv(k, "test-key");
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("control: a good answer is the AI's verdict, from one request", async () => {
  net.mockImplementation(async () => reply(GOOD));
  expect(await aiVerdict(facts, 40_000)).toMatchObject({ by: "ai", decision: "strong" });
  expect(net).toHaveBeenCalledTimes(1);
});

it.each<[string, () => Promise<Response>]>([
  ["times out", async () => { throw Object.assign(new Error("timeout"), { name: "TimeoutError" }); }],
  ["quota used up", async () => reply("", 429)],
  ["not JSON", async () => reply("The car looks great! Buy it.")],
  ["JSON cut short", async () => reply('{"decision": "strong", "headline": "A good d')],
  ["not the shape asked for", async () => reply({ verdict: "strong" })],
  ["safe to buy", async () => reply({ ...GOOD, headline: "Safe to buy." })],
  ["another car's price", async () => reply({ ...GOOD, reasons: [{ text: "Asking $9,980.", cites: ["price"] }] })],
])("%s: each service asked once, then none", async (_n, impl) => {
  net.mockImplementation(impl);
  expect(await aiVerdict(facts, 40_000)).toBeNull();
  expect(net).toHaveBeenCalledTimes(3);
  // What stands in is the facts' own summary, never called the AI's.
  expect(codeVerdict(facts).by).toBe("code");
});

it("a refused answer is asked again of the next service, and its good answer is used", async () => {
  net.mockImplementationOnce(async () => reply({ ...GOOD, headline: "Safe to buy." })).mockImplementationOnce(async () => reply(GOOD));
  expect(await aiVerdict(facts, 40_000)).toMatchObject({ by: "ai", headline: "A good deal at $12,400." });
  expect(net).toHaveBeenCalledTimes(2);
});

it("with no time left, nobody is asked", async () => {
  expect(await aiVerdict(facts, 8_000)).toBeNull();
  expect(net).not.toHaveBeenCalled();
});

it("an answer about an older price is refused: its number isn't in today's facts", async () => {
  const now = facts.map((f) => ({ ...f, text: f.text.replaceAll("$12,400", "$13,100") }));
  net.mockImplementation(async () => reply(GOOD));
  expect(await aiVerdict(now, 40_000)).toBeNull();
});
