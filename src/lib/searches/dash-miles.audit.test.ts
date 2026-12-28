/**
 * The miles on a dashboard photo (deep-check `dashOdometer`, 2026-12-27): read alone, believed against the ad only when two
 * reads agree, and then never a Buy. The AI is a stub that answers by what it was asked; the photos are drawn here.
 */
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadExample } from "@/lib/demo/examples";
import type { Analysis } from "@/lib/analyze";
import type { Reviewed } from "./review";

const st = vi.hoisted(() => ({ analysis: null as unknown, price: null as unknown, shows: [] as string[], batch: null as number | null, dash: [] as (number | null | "busy")[], asked: 0 }));
vi.mock("@/lib/analyze", () => ({ analyzeListing: async () => st.analysis as Analysis }));
vi.mock("@/lib/value/price-run", () => ({ serverPriceCheck: async () => st.price }));
vi.mock("@/lib/ai/client", () => ({
  aiJson: async (o: { messages: { content: unknown }[]; vision?: boolean; validate: (x: unknown) => unknown }) => {
    const said = JSON.stringify(o.messages).slice(0, 4_000);
    if (/instrument cluster/.test(said)) {
      st.asked++;
      const a = st.dash.shift();
      if (a === undefined || a === "busy") return { ok: false, reason: "busy" };
      // The hybrid battery gauge read as a warning light, as the real model does.
      return { ok: true, data: o.validate({ readable: a != null, odometer: a, unit: "mi", lights: ["battery"] }) };
    }
    if (o.vision) return { ok: true, data: o.validate({ photos: st.shows.map((shows, k) => ({ n: k + 1, shows, signs: [], lights: [], odometer: shows === "dashboard" ? st.batch : null, vin: null })) }) };
    return { ok: false, reason: "busy" };
  },
}));
const { deepCheck } = await import("./deep-check");

const MILES = 183_086;
const car = { url: "https://www.autotrader.com/cars-for-sale/vehicle/7", price: 9_900, vin: "4T1C11AK3MU436772", car: { year: 2021, make: "Toyota", model: "Camry", trim: "LE", miles: MILES, vin: "4T1C11AK3MU436772", hybrid: false, price: 9_900, seller: "dealer", dealer: "Example Motors", city: "Edison", state: "NJ" } } as unknown as Pick<Reviewed, "url" | "price" | "vin" | "car">;
const run = async () => {
  const jpg = await sharp({ create: { width: 640, height: 480, channels: 3, background: "#334455" } }).jpeg().toBuffer();
  const page = { url: car.url, text: "2021 Toyota Camry LE\nPrice $9,900\nVIN 4T1C11AK3MU436772", links: [], photos: st.shows.map(() => jpg), photoAt: st.shows.map((_, k) => 1 + k * 5), error: null };
  return deepCheck(car, { search: { maxPrice: 20_000 }, zip: "08540", claim: async () => null, untilMs: Date.now() + 50_000, now: new Date("2026-12-11T12:00:00Z"), page, copies: [] } as Parameters<typeof deepCheck>[1]);
};

describe("the dashboard photo", () => {
  beforeEach(async () => {
    const d = await loadExample("camry");
    Object.assign(st, { analysis: d.analysis, price: { ...d.price, notes: [] }, shows: ["exterior", "dashboard"], batch: null, dash: [], asked: 0 });
  });
  const seen = (r: Awaited<ReturnType<typeof run>>) => r.report.photos!.seen.map((l) => l.text).join("\n");

  it("read alone, its miles match the ad: said, with its place in the gallery; its lights aren't", async () => {
    st.dash = [183_410];
    const r = await run();
    expect(seen(r)).toContain("The odometer in photo 6 matches the ad's miles");
    expect(seen(r)).not.toMatch(/warning light/);
    expect(r.report.photos!.missing.join()).not.toMatch(/odometer/);
    expect(r.report.evidence?.milesAgree).toBe(true);
    expect(st.asked).toBe(1);
  });
  it("other miles, the same number twice: said, and the miles don't agree", async () => {
    st.dash = [221_300, 221_300];
    const r = await run();
    expect(seen(r)).toContain("The odometer reads 221,300, the ad says 183,086 (photo 6)");
    expect(r.report.evidence?.milesAgree).toBe(false);
    expect(r.result.done?.milesAgree).toBe(false);
    expect(r.report.message).toMatch(/photo of the odometer/);
  });
  it.each([
    ["two reads that differ", [138_086, 183_086]],
    ["the second read busy", [138_086, "busy"]],
    ["nothing readable", [null]],
  ])("%s: no miles are claimed, and he's pointed to the photo", async (_, dash) => {
    st.dash = dash as typeof st.dash;
    const r = await run();
    expect(seen(r)).not.toMatch(/odometer/i);
    expect(r.report.photos!.missing.join()).toContain("the dashboard is in photo 6");
    expect(r.report.evidence?.milesAgree).toBe(true);
  });
  it("the first look's number alone never contradicts the ad", async () => {
    st.batch = 18_308;
    st.dash = ["busy", "busy"];
    expect(seen(await run())).not.toMatch(/odometer/i);
  });
  it("control: no dashboard photo, no second look", async () => {
    st.shows = ["exterior", "interior"];
    await run();
    expect(st.asked).toBe(0);
  });
});
