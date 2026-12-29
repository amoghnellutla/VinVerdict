/** The inbox judges a car with the costs he entered himself, as the board does. Everything is played in memory. */
import { expect, it, vi } from "vitest";
import { NO_PREFS } from "@/lib/patient/prefs";
import { DEFAULT_RULES } from "@/lib/rules/rules";

const st = vi.hoisted(() => ({ args: [] as unknown[][] }));
vi.mock("@/app/actions/rules", () => ({ myRulesAction: async () => ({ rules: DEFAULT_RULES, saved: true, patient: { ...NO_PREFS, milesPerYear: 18_000 } }) }));
vi.mock("@/lib/searches/store", () => ({ listSearches: async () => ({ ok: true, value: [] }), listCollectorRuns: async () => ({ ok: true, value: [] }), listFound: async () => ({ ok: true, value: [] }) }));
vi.mock("@/lib/searches/review-urls", () => ({ reviewForUrls: async (...a: unknown[]) => { st.args.push(a); return []; } }));
const { inboxWithdrawn } = await import("./recheck");

it("passes what he entered to the review", async () => {
  await inboxWithdrawn([{ id: 1, kind: "urgent", title: "Passed every check: 2016 Toyota Camry, $12,100", lines: [], url: "https://dealer1.example.com/used/1", created_at: "2026-12-27T12:00:00Z" }] as unknown as Parameters<typeof inboxWithdrawn>[0]);
  expect(st.args[0][5]).toMatchObject({ milesPerYear: 18_000 });
});
