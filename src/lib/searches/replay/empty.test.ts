/**
 * AS-04: why the search looks empty. The run card's counts are one outcome per car (fit / needs evidence / outside the
 * limits or a serious finding / passed), apart from pages, cards, listings and cars, and a run whose every page failed
 * says "Search incomplete", never "nothing for sale". Run: npx vitest run src/lib/searches/replay
 */
import { describe, expect, it } from "vitest";
import type { RunPage } from "../collector-run";
import { runCounts, runSentence } from "../run-view";
import { A1, A2, A3, C1, E1, F1, H1, H1_RECORD, obs } from "./fixtures";
import { apply, arrival, at, surfaces, type Ev } from "./harness";

const page = (where: string, read: number, error?: string): RunPage => ({ search: "A", searchId: 1, where, url: null, read, fit: 0, added: 0, ...(error ? { error } : {}) });
const viewOf = (evs: Ev[], pass?: string) => {
  const st = apply(arrival([...evs, ...(pass ? [{ kind: "track" as const, search: "A" as const, url: pass, arrives: at("08:30"), track: { status: "passed" as const } }] : [])]));
  return { st, view: surfaces(st, { now: new Date(at("09:00")) }).view };
};

describe("AS-04 the run card's counts", () => {
  // Six listings: A1 and A2 are one car (the same dealer on two sites), A3 another seller's copy, C1 no VIN, E1 one mile
  // over, F1 fits, H1 has a rebuilt record. He passed on F1.
  const evs: Ev[] = [obs(A1), obs(A2), obs(A3), obs(C1), obs(E1), obs(F1), obs(H1), H1_RECORD];
  const { st, view } = viewOf(evs, F1.url);
  const pages = [page("Facebook princeton", 24), page("Web cars.com", 30), page("Web autotrader", 0, "bot check: blocked")];
  const c = runCounts({ pages, fits: st.fits }, view);

  it("pages, cards, listings and cars are counted apart, and the repeats explain the difference", () => {
    expect(c).toMatchObject({ pages: 3, failed: 1, cards: 54, offers: 7, cars: 6, repeats: 1 });
    expect(c.offers - c.repeats).toBe(c.cars);
  });

  it("each car has one outcome: A1 fits; C1 needs its VIN; A3, E1 and H1 are out; F1 he passed", () => {
    expect({ fit: c.fit, evidence: c.evidence, out: c.out, passed: c.passed }).toEqual({ fit: 1, evidence: 1, out: 3, passed: 1 });
    expect(c.fit + c.evidence + c.out + c.passed).toBe(c.cars);
  });

  it("one sentence: the cars checked, how many fit, and the page that couldn't be read", () => {
    expect(runSentence(c)).toBe("6 different cars checked. 1 fit. 1 page of 3 couldn't be read.");
  });

  it("every page failed: 'Search incomplete', never an empty market", () => {
    const failed = runCounts({ pages: [page("Facebook princeton", 0, "timed out"), page("Craigslist cnj", 0, "blocked")], fits: [] }, viewOf([]).view);
    expect(runSentence(failed)).toBe("Search incomplete: none of the 2 pages could be read, so this run says nothing about what's for sale.");
  });

  it("pages that read and found nothing are an empty run, said plainly, with nothing invented", () => {
    const empty = runCounts({ pages: [page("Facebook princeton", 0)], fits: [] }, viewOf([]).view);
    expect(runSentence(empty)).toBe("Nothing was read in this run.");
    // A Facebook page read logged out (an error, but 24 listings read) is not a failed page.
    const limited = runCounts({ pages: [page("Facebook princeton", 24, "logged out: first 24 listings only")], fits: [] }, viewOf([]).view);
    expect(limited.failed).toBe(0);
    expect(runSentence(limited)).toBe("0 different cars checked. 0 fit.");
  });
});
