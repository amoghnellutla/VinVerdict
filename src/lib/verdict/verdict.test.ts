import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, fitCheck, fitFacts } from "@/lib/rules/rules";
import { analystMessages, checkVerdict, codeVerdict, limitsOf, noIds, parseFacts } from "./analyst";
import { buildEvidence } from "./evidence";
import { answer, camryFacts, fitCar, fitCarInput, input } from "./camry.fixture";

const facts = camryFacts;
const ids = facts.map((f) => f.id);

describe("the evidence pack", () => {
  it("has every fact, each with its trust, worst first, conflicts included", () => {
    expect(ids).toEqual(expect.arrayContaining(["rule:accidents", "rule:price", "rule:title", "rule:model", "f:live-accident", "conflict:accident", "conflict:trim", "price", "price:offer", "price:disagree", "miles", "battery", "history:relisted", "history:days", "distance", "recalls", "outside:dealer-complaint-1"]));
    expect(facts[0].weight).toBe("bad");
    expect(facts.find((f) => f.id === "rule:accidents")!.text).toBe('Your rule "No accidents": NOT met. Accident reported (Auto.dev listing data: 1 reported).');
    expect(facts.find((f) => f.id === "conflict:accident")!.trust).toBe("feed");
    expect(facts.find((f) => f.id === "conflict:trim")!.text).toMatch(/The ad says XLE; Auto.dev lists it as LE/);
    expect(facts.find((f) => f.id === "outside:dealer-complaint-1")).toMatchObject({ trust: "outside", weight: "info", topic: "outside" });
    expect(facts.find((f) => f.id === "battery")).toMatchObject({ trust: "official", weight: "warn" });
    expect(parseFacts(JSON.parse(JSON.stringify(facts)))!.map((f) => f.id)).toEqual(ids);
  });

  it("puts the facts and the question in the prompt, marked by trust", () => {
    const m = analystMessages(facts, "good deal for a clean-title, no-accident buyer under $15k?");
    const user = m[1].content as string;
    expect(user).toContain("[conflict:accident] (feed, bad news) The ad says no accidents");
    expect(user).toContain("[outside:dealer-complaint-1] (outside) A buyer says");
    expect(user).toContain("QUESTION: good deal for a clean-title");
  });
});

describe("the fact-checker", () => {
  it("a broken rule means Skip: an AI that says 'strong' is corrected, and the accident leads", () => {
    const v = checkVerdict({
      decision: "strong", headline: "A fair price on a well-kept hybrid.",
      reasons: [{ text: "Fair price: $7,995 is inside the fair range of $7,200–$9,800.", cites: ["price"] }],
      answer: null, changeMind: [],
    }, facts, null)!;
    expect(v.decision).toBe("skip");
    expect(v.corrected).toMatch(/breaks one of your rules/);
    expect(v.reasons[0].cites[0]).toBe("rule:accidents");
    expect(v.headline).toMatch(/^Skip it: Your rule "No accidents": NOT met/);
  });

  it("drops a reason with a number its facts don't have, or citing a fact that doesn't exist; keeps the rest", () => {
    const v = checkVerdict({
      decision: "skip", headline: "Skip it: an accident the ad doesn't mention, an expired battery warranty and a car that keeps being resold.",
      reasons: [
        { text: "Auto.dev reports 1 accident while the ad says none.", cites: ["conflict:accident"] },
        { text: "A new battery costs about $3,500.", cites: ["battery"] },
        { text: "It sold for $6,200 at auction.", cites: ["auction:1"] },
        { text: "For sale 3 separate times by 2 sellers: buyers keep passing on it.", cites: ["history:relisted"] },
      ],
      answer: null, changeMind: ["A clean Carfax that shows no accident"],
    }, facts, null)!;
    expect(v.by).toBe("ai");
    expect(v.dropped).toBe(2);
    // Worst first; his rule not known yet ("Clean title") is added though the AI left it out.
    expect(v.reasons.map((r) => r.cites[0])).toEqual(["rule:accidents", "conflict:accident", "rule:title", "history:relisted"]);
    expect(v.reasons.some((r) => /\$3,500|\$6,200/.test(r.text))).toBe(false);
    expect(v.corrected).toBeNull();
  });

  it("an answer with an invented number is dropped; a decision resting only on outside finds isn't a Skip", () => {
    const clean = buildEvidence({ ...input, findings: [], fit: fitCheck({ ...DEFAULT_RULES, noAccidents: false, cleanTitle: false }, fitCar), feed: null });
    expect(limitsOf(clean).must).toBeNull();
    const v = checkVerdict({
      decision: "skip", headline: "Skip it.",
      reasons: [{ text: "Found elsewhere, not confirmed: a buyer says the dealer hid the history report.", cites: ["outside:dealer-complaint-1"] }],
      answer: "Yes, offer $6,000.", changeMind: [],
    }, clean, "what should I offer?")!;
    expect(v.decision).toBe("closer-look");
    expect(v.corrected).toMatch(/only on things found elsewhere online/);
    expect(v.answer).toBeNull();
  });

  it("drops a claim that a recall is open when only the model's recalls are on record (live, Dec 13)", () => {
    const recalls = facts.find((f) => f.id === "recalls")!;
    expect(recalls.text).not.toMatch(/\b[1-9]\d* open recalls?\b/i);
    const v = checkVerdict({
      decision: "closer-look", headline: "There's an unresolved safety recall and an accident on record.",
      reasons: [
        { text: "There's an unresolved safety recall that needs checking for this specific VIN.", cites: ["recalls"] },
        { text: "A recall is on record for this model: check whether it's open for this VIN.", cites: ["recalls"] },
      ],
      answer: null, changeMind: ["The recall hasn't been fixed: get it done first"],
    }, facts, null)!;
    expect(v.reasons.map((r) => r.text)).not.toContain("There's an unresolved safety recall that needs checking for this specific VIN.");
    expect(v.reasons.map((r) => r.text)).toContain("A recall is on record for this model: check whether it's open for this VIN.");
    expect(v.headline).not.toMatch(/unresolved/);
    // Only the approved next step is left (lib/verdict/analyst-next).
    expect(v.changeMind).toHaveLength(1);
    expect(v.changeMind.join(" ")).not.toMatch(/recall/i);
  });

  it("reads ids written with the prompt's brackets (GLM's live reply), and still corrects its decision", () => {
    const v = checkVerdict({
      decision: "closer-look", headline: "Accident reported and battery warranty expired, needs verification",
      reasons: [
        { text: "Accident reported despite ad claiming none (Auto.dev data), conflicting sources", cites: ["[rule:accidents]", "[conflict:accident]", "[f:live-accident]"] },
        { text: "Hybrid battery warranty expired, replacement cost unknown", cites: [" [battery] "] },
      ],
      answer: null, changeMind: ["Battery health verified with good remaining life"],
    }, facts, null)!;
    expect(v.reasons[0].cites).toEqual(["rule:accidents", "conflict:accident", "f:live-accident"]);
    expect(v.reasons.some((r) => r.cites.includes("battery"))).toBe(true);
    expect(v.decision).toBe("skip");
    expect(v.corrected).toBeTruthy();
  });

  it("the same facts get the same call: open questions alone can't make a Skip, warnings can't make a Strong", () => {
    // Only open questions (his rules not known yet, no VIN, far away): Worth a closer look, whatever the AI says.
    const open = buildEvidence({ ...input, findings: [], feed: null, history: null, outside: [], fit: fitCheck(DEFAULT_RULES, fitFacts({ ...fitCarInput, feed: null })) });
    expect(open.some((f) => f.weight === "bad")).toBe(false);
    const reasons = [{ text: "The hybrid battery warranty is over.", cites: ["battery"] }];
    const skip = checkVerdict({ decision: "skip", headline: "Too many unknowns.", reasons, answer: null, changeMind: [] }, open, null)!;
    expect(skip.decision).toBe("closer-look");
    expect(skip.corrected).toMatch(/nothing found so far rules it out/);
    expect(codeVerdict(open).decision).toBe("closer-look");
    const strong = checkVerdict({ decision: "strong", headline: "Looks fine.", reasons, answer: null, changeMind: [] }, open, null)!;
    expect(strong.decision).toBe("closer-look");
  });

  it("takes fact ids out of the sentences (Gemini's live reply wrote them in)", () => {
    expect(noIds("No, we cannot confirm it yet because the title is not known [rule:title, rule:accidents].")).toBe("No, we cannot confirm it yet because the title is not known.");
    expect(noIds("The hybrid battery warranty is over [battery]. Far away (distance).")).toBe("The hybrid battery warranty is over. Far away.");
    expect(noIds("Asking $7,995 [price] for a 2015 [f:no-vin]")).toBe("Asking $7,995 for a 2015");
    expect(noIds("Recalls (2 open) matter")).toBe("Recalls (2 open) matter");
  });

  it("says an accident once when the feed and the ad both report it, and names every seller or how many more", () => {
    const both = buildEvidence({
      ...input, ad: { accident: "reported", trim: "XLE" }, outside: [],
      findings: [...input.findings, { id: "accident-reported", title: "Accident reported", reason: "The listing or seller mentions an accident.", severity: "verify", evidence: "ad" }],
      history: { sellers: ["A", "B", "C", "D", "E"], salePeriods: 2, daysListed: null, firstSeen: null },
    });
    const cites = codeVerdict(both).reasons.flatMap((r) => r.cites);
    expect(cites.filter((c) => c === "f:live-accident" || c === "f:accident-reported")).toHaveLength(1);
    // A visitor (no rules): the headline counts the points it lists.
    const v = codeVerdict(both.filter((f) => f.topic !== "rules"));
    expect(v.decision).toBe("closer-look");
    expect(v.headline).toContain(`${v.reasons.length} things`);
    expect(both.find((f) => f.id === "history:relisted")!.text).toContain("by 5 sellers (A, B, C, D and 1 more)");
  });

  it("rejects an answer with no usable reason, or an unknown decision", () => {
    expect(checkVerdict({ decision: "buy", reasons: [] }, facts, null)).toBeNull();
    expect(checkVerdict({ decision: "skip", reasons: [{ text: "Bad car overall.", cites: ["nope"] }] }, facts, null)).toBeNull();
  });
});

describe("the code summary (no AI)", () => {
  it("Skip for the Raleigh Camry, with the broken rule and the accident conflict first", () => {
    const v = codeVerdict(facts);
    expect(v).toMatchObject({ decision: "skip", by: "code" });
    expect(v.reasons[0].cites).toEqual(["rule:accidents"]);
    expect(v.reasons.map((r) => r.cites[0])).toEqual(expect.arrayContaining(["conflict:accident", "battery", "history:relisted", "distance"]));
    expect(v.changeMind[0]).toMatch(/Clean title/);
  });

  it("a car that meets every rule, priced well, with nothing to check is a strong candidate", () => {
    const good = fitFacts({ year: 2016, make: "Toyota", model: "Camry", hybrid: true, price: 11_000, color: "black", adTitle: "clean", adAccident: "none", report: { damage: "none", title: "clean" }, sellerSaysAccident: null, feed: null });
    const f = buildEvidence({ ...input, findings: [], fit: fitCheck(DEFAULT_RULES, good), answer: { ...answer, label: "good", labelText: "Good deal", disagree: null }, battery: null, history: null, feed: null, ad: { accident: "none", trim: "XLE" }, distance: 40, outside: [], milesPerYear: 12_000 });
    expect(codeVerdict(f).decision).toBe("strong");
  });
});
