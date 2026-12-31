import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { askFacts } from "@/lib/assistant/ask-facts";

// The question action's own checks, with the outside world mocked: no AI call is ever made here.
const aiJson = vi.fn();
const verifyTurnstile = vi.fn();
const takeGuestAllowance = vi.fn();
const currentUser = vi.fn();
vi.mock("@/lib/ai/client", () => ({ aiJson: (...a: unknown[]) => aiJson(...a) }));
vi.mock("@/lib/guest/turnstile", () => ({ verifyTurnstile: (...a: unknown[]) => verifyTurnstile(...a) }));
vi.mock("@/lib/guest/allowance", () => ({ takeGuestAllowance: (...a: unknown[]) => takeGuestAllowance(...a), allowanceMessage: () => "Today's free AI uses are used up." }));
vi.mock("@/lib/auth/session", () => ({ currentUser: () => currentUser() }));
vi.mock("@/lib/client-ip", () => ({ clientIp: async () => `203.0.113.${Math.floor(Math.random() * 250)}` }));
vi.mock("next/cache", () => ({ cacheLife: () => {} }));

const car = JSON.parse(readFileSync("src/lib/assistant/fixtures/ask-cars.json", "utf8")).fair;
const facts = askFacts(car, "q");
const base = { facts, question: "is this worth 13k?", lead: "Yes on price.", notes: ["$12,700 is where to start."], earlier: [], token: null };
type Sent = { messages: { content: string }[]; providers: { id: string }[]; deadlineMs: number; validate: (raw: unknown) => unknown };
const sent = () => aiJson.mock.calls[0][0] as Sent;

describe("askCarAction (a question about the car)", async () => {
  const { askCarAction } = await import("./ai");
  beforeEach(() => {
    aiJson.mockReset().mockResolvedValue({ ok: true, provider: "gemini", data: { why: ["A why."], next: null, dropped: 0 } });
    verifyTurnstile.mockReset().mockResolvedValue(true);
    takeGuestAllowance.mockReset().mockResolvedValue("ok");
    currentUser.mockReset().mockResolvedValue({ id: "owner" });
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("takes phone numbers and emails out of everything it sends: facts, question, first sentence, notes, conversation", async () => {
    const pii = "Call 919-555-0142 or bob.smith@example.com";
    await askCarAction({
      facts: [{ ...facts[0], id: "f:ad", text: `The ad says: ${pii}` }, ...facts], question: `should i call? ${pii}`, lead: `Not yet. ${pii}`, notes: [pii],
      earlier: [{ q: pii, a: pii }], token: null,
    });
    const all = sent().messages.map((m) => m.content).join("\n");
    expect(all).toContain("should i call?");
    expect(all).not.toMatch(/919|555-0142|bob\.smith|example\.com/);
  });

  it("asks Gemini, Groq, then GLM, for at most 12 seconds", async () => {
    const r = await askCarAction(base);
    expect(r).toMatchObject({ status: "ok", provider: "Gemini (Google)", why: ["A why."] });
    expect(sent().providers.map((p) => p.id)).toEqual(["gemini", "groq", "glm"]);
    expect(sent().deadlineMs).toBeLessThanOrEqual(12_000);
  });

  it("checks the reply against the facts on the server", async () => {
    await askCarAction(base);
    expect(sent().validate({ answer: ["This car is safe to buy."] })).toBeNull();
    expect(sent().validate({ answer: ["The price is below the fair range."] })).toBeNull();
  });

  it("sends only the last four turns, each cut to size", async () => {
    await askCarAction({ ...base, earlier: Array.from({ length: 9 }, (_, i) => ({ q: `question ${i}`, a: "x".repeat(5_000) })) });
    const u = sent().messages[1].content;
    expect(u.match(/^Q: /gm)).toHaveLength(4);
    expect(u).toContain("question 8");
    expect(u).not.toContain("question 4");
    expect(u).not.toMatch(/x{501}/);
  });

  it("refuses junk before the allowance is touched", async () => {
    for (const bad of [{ facts: null }, { facts: "x" }, { facts: [] }, { question: "" }, { question: 5 }]) expect((await askCarAction({ ...base, ...bad })).status).toBe("error");
    expect(takeGuestAllowance).not.toHaveBeenCalled();
    expect(aiJson).not.toHaveBeenCalled();
  });

  it("the same gates as before: a visitor needs the \"I'm human\" check and has a daily allowance; the owner has his own", async () => {
    currentUser.mockResolvedValue(null);
    verifyTurnstile.mockResolvedValue(false);
    expect(await askCarAction(base)).toMatchObject({ status: "error", message: expect.stringContaining("I'm human") });
    verifyTurnstile.mockResolvedValue(true);
    takeGuestAllowance.mockResolvedValue("visitor");
    expect(await askCarAction({ ...base, token: "t" })).toMatchObject({ status: "error", message: "Today's free AI uses are used up." });
    expect(aiJson).not.toHaveBeenCalled();
    currentUser.mockResolvedValue({ id: "owner" });
    takeGuestAllowance.mockResolvedValue("ok");
    await askCarAction(base);
    expect(takeGuestAllowance).toHaveBeenLastCalledWith("ai_owner", "owner");
  });

  it("logs what was left out as counts, never the words", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    aiJson.mockImplementation(async (o: Sent) => { o.validate({ answer: ["The price is below the fair range of $12,400–$14,900."] }); return { ok: false, reason: "busy" }; });
    expect((await askCarAction(base)).status).toBe("error");
    expect(warn.mock.calls.flat().join(" ")).toMatch(/^ask: left out \d+ \([a-z, -]+\)$/);
  });
});
