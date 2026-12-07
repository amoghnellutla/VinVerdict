import { afterEach, describe, expect, it } from "vitest";
import { researchAllowed } from "./researchers";

const A = "0f8c2b1e-1111-4a2b-9c3d-123456789abc";
const B = "7d0e9a55-2222-4c3d-8e4f-abcdef012345";

describe("who may research a VIN online (RESEARCH_USER_IDS)", () => {
  afterEach(() => {
    delete process.env.RESEARCH_USER_IDS;
  });

  it("fails closed: nobody when it isn't set, or for no login", () => {
    expect(researchAllowed(A)).toBe(false);
    process.env.RESEARCH_USER_IDS = A;
    expect(researchAllowed(null)).toBe(false);
    expect(researchAllowed(B)).toBe(false);
  });

  it("reads the list however it was pasted: commas, spaces, quotes, capitals", () => {
    for (const v of [`${A},${B}`, `${A}, ${B}`, `"${A},${B}"`, `'${A}', '${B}'`, `${A.toUpperCase()} ${B}`]) {
      process.env.RESEARCH_USER_IDS = v;
      expect(researchAllowed(A)).toBe(true);
      expect(researchAllowed(B)).toBe(true);
    }
    process.env.RESEARCH_USER_IDS = "everyone,*,admin";
    expect(researchAllowed(A)).toBe(false);
  });
});
