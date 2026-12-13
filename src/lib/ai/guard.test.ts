import { describe, expect, it } from "vitest";
import { overclaims } from "./guard";

describe("claims stronger than the facts", () => {
  const model = "1 safety recall on record for this model (NHTSA); check open ones for this VIN.";
  it("an open recall needs a recall lookup for this car behind it", () => {
    expect(overclaims("There's an unresolved safety recall.", model)).toEqual(["an open recall on this car"]);
    expect(overclaims("It has an open recall.", model)).toEqual(["an open recall on this car"]);
    expect(overclaims("The recall hasn't been repaired yet.", model)).toEqual(["an open recall on this car"]);
    expect(overclaims("It has an open recall.", "Recall lookup: 2 open recalls on this car")).toEqual([]);
  });
  it("leaves hedged words alone", () => {
    expect(overclaims("Check for open recalls by VIN before you buy.", model)).toEqual([]);
    expect(overclaims("Ask whether the recall was done.", model)).toEqual([]);
    expect(overclaims("No open recalls were found.", model)).toEqual([]);
  });
});
