import { describe, expect, it } from "vitest";
import { cutText } from "./text-cut";

describe("cutText", () => {
  it("leaves short text alone", () => {
    expect(cutText("Short.", 20)).toBe("Short.");
  });

  it("ends on a whole sentence when one fills half the room", () => {
    const s = "The title photo reads Rebuilt. Check it on the paper itself. A branded title is worth much less, and many lenders won't cover it.";
    expect(cutText(s, 70)).toBe("The title photo reads Rebuilt. Check it on the paper itself.");
  });

  it("else ends on a whole word with an ellipsis, never mid-word", () => {
    const s = "A branded title is worth much less and many lenders and insurers won't cover the car at all";
    const out = cutText(s, 40);
    expect(out).toBe("A branded title is worth much less and…");
    expect(out.length).toBeLessThanOrEqual(40);
  });

  it("a sentence ending in a quote or a decimal point isn't split wrong", () => {
    expect(cutText('He said "fine." Then the price went up to $14,500.00 after fees were added on top.', 30)).toBe('He said "fine." Then the…');
  });
});
