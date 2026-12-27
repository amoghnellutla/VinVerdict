/**
 * "Check it yourself" as rendered: whose record each card is, the set-aside banner, the confirm button, and the
 * "What changed?" line after an attachment (Dec 24 review, cases B and buyer improvement 1). SYNTHETIC test data.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { whatChanged, type VerdictView } from "@/lib/evidence/combine";
import { attach, page } from "@/lib/evidence/page.test-helper";
import { CheckYourself, WhatChanged, type Attached } from "./CheckYourself";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");
const T = "2020 Toyota Camry XLE, 82,633 miles. $20,167. VIN 4T1F11AK9LU310542. Dealer in NJ.";
const VIN = "4T1F11AK9LU310542";
const FORD = "SYNTHETIC TEST ONLY\nCARFAX Vehicle History Report\n2012 Ford Focus\nVIN: 1FAHP3F2****12345\nNo accidents or damage reported to CARFAX\nCARFAX 1-Owner vehicle";
const MASKED = "Copart\n2020 Toyota Camry XLE\nVIN: 4T1F11AK9LU******\nLot #55511122\nPrimary damage: Front end\nStatus: Sold";
const OWN = "CARFAX Vehicle History Report\n2020 Toyota Camry XLE\nVIN: 4T1F11AK9LU310542\nAccident reported: minor damage";

function render(proofs: Attached[]) {
  const p = page(T, proofs);
  return text(renderToStaticMarkup(<CheckYourself vin={VIN} make="Toyota" live={null} proofs={proofs} onProofs={() => {}} summary={p.proofSum} savedNote={null} />));
}
const view = (p: ReturnType<typeof page>): VerdictView => ({ title: p.headline, findings: p.titles });

describe("cards say whose record they are", () => {
  it("another car's report: the banner and the card name both cars, and it isn't counted", () => {
    const t = render(attach([], FORD));
    expect(t).toContain("One item is set aside: nothing in it changes this car's result.");
    expect(t).toContain("This report names a 2012 Ford Focus. You're checking a 2020 Toyota Camry.");
    expect(t).toContain("Not counted for this car.");
    expect(t).toContain("Proof checked: 0 of 6");
  });

  it("a partly hidden VIN that fits: waits, with a button to count it", () => {
    const t = render(attach([], MASKED));
    expect(t).toContain("Its VIN is partly hidden (4T1F11AK9LU******). The characters it shows match this car's VIN, but that doesn't prove it's the same car. Not counted until you confirm.");
    expect(t).toContain("It's this car's record: count it");
  });

  it("this car's report: matches, counted", () => {
    const t = render(attach([], OWN));
    expect(t).toContain("VIN on it matches this car.");
    expect(t).not.toContain("set aside");
  });
});

describe("What changed? (one line after an attachment)", () => {
  const before = view(page(T, []));

  it("another car's record: names it and says the result stayed", () => {
    const proofs = attach([], FORD);
    const after = page(T, proofs);
    const w = whatChanged({ added: proofs, matches: after.proofSum.matches, before, after: view(after) })!;
    expect(w.text).toBe(`This report names a 2012 Ford Focus. Your result stayed "${before.title}".`);
    expect(w.tone).toBe("same");
  });

  it("this car's report that adds a problem: says what the result became and why", () => {
    const proofs = attach([], OWN);
    const after = page(T, proofs);
    const w = whatChanged({ added: proofs, matches: after.proofSum.matches, before, after: view(after) })!;
    expect(w.text).toBe(`Your result changed from "Worth investigating" to "Verify before visiting": History report: minor damage.`);
    expect(w.tone).toBe("changed");
  });

  it("a record waiting for confirmation says so; removing the item (Undo) leaves nothing to say", () => {
    const proofs = attach([], MASKED);
    const after = page(T, proofs);
    const w = whatChanged({ added: proofs, matches: after.proofSum.matches, before, after: view(after) })!;
    expect(w.tone).toBe("waiting");
    expect(w.text).toContain("Its VIN is partly hidden (4T1F11AK9LU******). It isn't counted until you confirm it's this car's record.");
    expect(whatChanged({ added: [], matches: {}, before, after: before })).toBeNull();
    expect(page(T, []).headline).toBe(before.title);
  });

  it("renders as one status line with View evidence and Undo", () => {
    const html = renderToStaticMarkup(<WhatChanged text="Your result stayed &quot;Worth investigating&quot;." tone="same" viewId="abc" onUndo={() => {}} />);
    expect(html).toContain('role="status"');
    expect(html).toContain('href="#proof-abc"');
    expect(text(html)).toMatch(/What changed: .* View evidence Undo/);
  });
});
