import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { readLive } from "@/lib/agent/live";
import { LiveAudit } from "./LiveAudit";

const T = 1_798_880_400;
const show = (more: object, later = 10) => renderToStaticMarkup(<LiveAudit live={readLive({ head: "Camry Hybrid", sub: "page 4 of 70", at: T, plan: { yours: [12, 33] }, n: { pages: 14, cars: 1412, saved: 3, refused: 0 }, bad: [], ...more })!} seenAt={new Date(T * 1000).toISOString()} now={new Date((T + later) * 1000)} />);

describe("the live auditor's panel", () => {
  it("shows the step, how far each part is, and that nothing is wrong so far", () => {
    const h = show({});
    for (const x of ["Searching now: Camry Hybrid", "page 4 of 70", "12 of 33 pages", "1,412 cars read", "no site refused", "Nothing wrong so far."]) expect(h).toContain(x);
  });
  it("names each problem with its place, and never calls an unfinished run clean", () => {
    const h = show({ bad: [["fix", "CarGurus", "A search page that usually shows cars showed none.", 2, 0, ""]], more: 3 });
    for (const x of ["4 problems found", "Needs a fix:", "CarGurus.", "2 times in this run, first time seen", "And 3 more"]) expect(h).toContain(x);
    const cut = show({ done: true, why: "it crashed (ValueError)", bad: [] });
    expect(cut).toContain("stopped early");
    expect(cut).not.toContain("found nothing wrong");
  });
  it("a PC gone quiet is said, not shown as searching", () => {
    const h = show({}, 600);
    expect(h).toContain("No word from the PC since");
    expect(h).not.toContain("Searching now");
  });
  it("words from the PC stay plain text", () => {
    expect(show({ head: "<img src=x onerror=alert(1)>" })).not.toContain("<img");
  });
});
