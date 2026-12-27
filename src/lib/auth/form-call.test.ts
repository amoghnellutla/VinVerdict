import { describe, expect, it } from "vitest";
import { OFFLINE_MESSAGE, reachOr } from "./form-call";

describe("login forms when the connection drops", () => {
  it("a failed fetch becomes the offline answer instead of breaking the page", async () => {
    const dropped = async (): Promise<{ error: string | null }> => {
      throw new TypeError("Failed to fetch");
    };
    await expect(reachOr(dropped, { error: OFFLINE_MESSAGE })).resolves.toEqual({ error: OFFLINE_MESSAGE });
  });

  it("passes the server's answer through", async () => {
    await expect(reachOr(async () => ({ error: "Email or password is wrong." }), { error: OFFLINE_MESSAGE })).resolves.toEqual({ error: "Email or password is wrong." });
  });

  it("never swallows anything else (Next.js's redirect signal must still reach the router)", async () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/mfa;307;" });
    await expect(reachOr(async () => { throw redirect; }, { error: OFFLINE_MESSAGE })).rejects.toBe(redirect);
  });
});
