import { expect, it } from "vitest";
import { accordInput } from "./accord2017.fixture";
import { reportNote } from "./note";
import { buildReport, type BuyerReport } from "./report";

const made = buildReport(accordInput());
const key = (o: Partial<BuyerReport> = {}) => reportNote({ ...made, ...o }, "https://x.example/reports", new Date("2026-12-27T15:00:00Z"), "America/New_York").car_key!;

it("a retried request adds nothing; the priced check after the free one, or another call the same day, is its own note", () => {
  expect(key()).toBe(key({ headline: "said differently" }));
  const priced = (p: boolean) => key({ evidence: { ...made.evidence!, priced: p } });
  expect(priced(true)).not.toBe(priced(false));
  expect(key({ call: "buy" })).not.toBe(key({ call: "buy-if" }));
  // The inbox keeps 300 characters: a long address never costs the part that tells two checks apart.
  const long = `x.example/${"a".repeat(290)}`;
  expect(key({ key: long, call: "buy" })).not.toBe(key({ key: long, call: "buy-if" }));
  expect(key({ key: long }).length).toBeLessThanOrEqual(300);
});
