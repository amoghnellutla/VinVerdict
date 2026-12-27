import { afterEach, describe, expect, it, vi } from "vitest";

// analyzeAction's failure log, with the outside world mocked: nothing here calls NHTSA, Supabase or a paid API.
const analyzeListing = vi.fn();
vi.mock("@/lib/analyze", () => ({ analyzeListing: (...a: unknown[]) => analyzeListing(...a) }));
vi.mock("@/lib/auth/session", () => ({ currentUser: async () => null }));
vi.mock("@/lib/plan/entitlements", () => ({ account: async () => null, privileged: () => false }));
vi.mock("@/lib/cars/store", () => ({ findCarByVin: async () => null, findPhoneMatches: async () => [] }));
vi.mock("@/lib/guest/allowance", () => ({ takeGuestAllowance: async () => "ok", allowanceMessage: () => "" }));
vi.mock("@/lib/client-ip", () => ({ clientIp: async () => `198.51.100.${Math.floor(Math.random() * 250)}` }));
vi.mock("next/cache", () => ({ cacheLife: () => {} }));

const PRIVATE = ["Dana Example", "dana@example.com", "555-201-3344", "12 Example Lane"];
const LISTING = `2019 Honda Accord LX, 92,101 miles, $14,850. Private seller ${PRIVATE[0]}, ${PRIVATE[3]}. Email ${PRIVATE[1]} or text ${PRIVATE[2]}.`;

afterEach(() => vi.restoreAllMocks());

describe("analyzeAction failure log", async () => {
  const { analyzeAction } = await import("./analyze");
  const form = (text: string) => {
    const f = new FormData();
    f.set("listing", text);
    return f;
  };

  it("never prints the pasted listing, even when the error message quotes it", async () => {
    const logged: unknown[][] = [];
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void logged.push(a));
    analyzeListing.mockRejectedValueOnce(new SyntaxError(`Unexpected token in "${LISTING}"`));
    const r = await analyzeAction({ status: "idle" }, form(LISTING));
    expect(r).toEqual({ status: "error", message: "Something went wrong while checking that listing. Try again." });
    expect(logged.length).toBe(1);
    const printed = logged[0].map((x) => (x instanceof Error ? `${x.message}\n${x.stack}` : typeof x === "string" ? x : JSON.stringify(x))).join(" ");
    for (const p of PRIVATE) expect(printed).not.toContain(p);
    // Still useful: what failed and the kind of error.
    expect(printed).toContain("analyzeAction failed");
    expect(printed).toContain("SyntaxError");
  });

  it("a successful check logs nothing (opposite control)", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    analyzeListing.mockResolvedValueOnce({ text: LISTING, listing: { vin: null, price: 14850, miles: 92101, sellerType: "private" }, vinCheck: null, decoded: null });
    const r = await analyzeAction({ status: "idle" }, form(LISTING));
    expect(r.status).toBe("done");
    expect(spy).not.toHaveBeenCalled();
  });
});
