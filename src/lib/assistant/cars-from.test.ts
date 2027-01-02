import { describe, expect, it } from "vitest";
import type { AskedCar } from "./cars";
import { waitingAsShown } from "./cars-from";

const car = (key: string, section: AskedCar["section"], rank: number) => ({ key, section, rank }) as AskedCar;

describe("cars waiting for a better price, in Ask", () => {
  it("come in the page's order, and no other car moves", () => {
    const pool = [car("best", "best", 0), car("w1", "waiting", 1), car("look", "look", 2), car("w2", "waiting", 3), car("w3", "waiting", 4), car("w4", "waiting", 5)];
    const out = waitingAsShown(pool, ["w3", "w1", "gone", "w2"]);
    expect([...out].sort((a, b) => a.rank - b.rank).map((c) => c.key)).toEqual(["best", "w3", "look", "w1", "w2", "w4"]);
    expect(out.map((c) => c.key)).toEqual(pool.map((c) => c.key));
    expect(waitingAsShown(pool, [])).toEqual(pool);
  });
});
