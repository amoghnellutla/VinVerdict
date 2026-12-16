import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Accounts for everyone (Phase 1): every paid lookup asks `paidLookup` first. Never spend money: it fails closed.
const OWNER = "11111111-2222-4333-8444-555555555555";
const USER = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

const currentUser = vi.fn();
vi.mock("@/lib/auth/session", () => ({ currentUser: () => currentUser() }));

let pass: { data: unknown; error: unknown } = { data: null, error: null };
let own: { data: unknown; error: unknown } = { data: [], error: null };
const quotaBlock = vi.fn<(needs: unknown) => Promise<string | null>>(async () => null);
vi.mock("@/lib/usage", () => ({ quotaBlock: (n: unknown) => quotaBlock(n) }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabase: async () => ({
    from: (table: string) => ({
      select: () =>
        table === "entitlements"
          ? { maybeSingle: async () => pass }
          : { eq: async () => own },
    }),
  }),
}));

const { account, paidLookup, ownerAccount } = await import("./entitlements");

const future = new Date(Date.now() + 30 * 86_400_000).toISOString();

describe("who may spend a paid lookup", () => {
  beforeEach(() => {
    vi.stubEnv("OPEN_SIGNUP", "1");
    vi.stubEnv("OWNER_USER_IDS", OWNER);
    pass = { data: null, error: null };
    own = { data: [], error: null };
    quotaBlock.mockClear();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("nobody logged in: refused", async () => {
    currentUser.mockResolvedValue(null);
    expect(await paidLookup({ marketcheck: 1 })).toEqual({ ok: false, message: expect.stringMatching(/login has expired/) });
  });

  it("a free account: refused, and the shared quota isn't even read", async () => {
    currentUser.mockResolvedValue({ id: USER, email: null });
    const r = await paidLookup({ marketcheck: 1 });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.message).toMatch(/Hunt Pass/);
    expect(quotaBlock).not.toHaveBeenCalled();
    expect(await ownerAccount()).toBeNull();
  });

  it("a Hunt Pass: allowed inside its own monthly cap, then the shared quota guard", async () => {
    currentUser.mockResolvedValue({ id: USER, email: null });
    pass = { data: { pass_until: future }, error: null };
    own = { data: [{ provider: "marketcheck", calls: 10 }], error: null };
    expect((await account())?.plan).toBe("pass");
    expect((await paidLookup({ marketcheck: 4 })).ok).toBe(true);
    expect(quotaBlock).toHaveBeenCalledOnce();
    // Over its own cap: refused before the shared quota.
    own = { data: [{ provider: "marketcheck", calls: 39 }], error: null };
    quotaBlock.mockClear();
    const r = await paidLookup({ marketcheck: 4 });
    expect(!r.ok && r.message).toMatch(/39 of 40 used/);
    expect(quotaBlock).not.toHaveBeenCalled();
    // Its usage can't be read: refused (fails closed).
    own = { data: null, error: { message: "down" } };
    expect((await paidLookup({ marketcheck: 1 })).ok).toBe(false);
  });

  it("a Pass that ended, or one that can't be read, is free (never a pass by mistake)", async () => {
    currentUser.mockResolvedValue({ id: USER, email: null });
    pass = { data: { pass_until: "2020-01-01T00:00:00Z" }, error: null };
    expect((await account())?.plan).toBe("free");
    pass = { data: null, error: { message: "relation does not exist" } };
    expect((await account())?.plan).toBe("free");
    pass = { data: { pass_until: "not a date" }, error: null };
    expect((await account())?.plan).toBe("free");
  });

  it("the owner: allowed with no cap of his own, the shared quota guard still applies", async () => {
    currentUser.mockResolvedValue({ id: OWNER, email: null });
    expect((await paidLookup({ marketcheck: 400 })).ok).toBe(true);
    quotaBlock.mockResolvedValueOnce("This month's free MarketCheck lookups are used up (480 of 500).");
    expect(await paidLookup({ marketcheck: 4 })).toEqual({ ok: false, message: expect.stringMatching(/used up/) });
    expect((await ownerAccount())?.id).toBe(OWNER);
  });

  it("before sign-up opens, every login is the owner, as today", async () => {
    vi.stubEnv("OPEN_SIGNUP", "");
    currentUser.mockResolvedValue({ id: USER, email: null });
    expect((await account())?.plan).toBe("owner");
  });
});
