import { describe, expect, it } from "vitest";
import { evidenceRequests, milesWithin, requestFor, sellerDraft, sellerWord, type Received } from "./requests";

const f = (id: string, severity: "stop" | "verify" | "note" = "verify") => ({ id, severity });
const claims = [{ label: "the ad", miles: 98_000 }, { label: "the seller", miles: 198_000 }];

describe("what would change the verdict (brief §3A)", () => {
  it("one request per open question, with an ask and an explicit condition; notes ask for nothing", () => {
    const r = evidenceRequests({ findings: [f("msg-story-miles"), f("proof-dash-miles-differ"), f("accident-reported"), f("owners-multiple", "note")] });
    expect(r.map((x) => x.id)).toEqual(["miles", "accident"]);
    expect(r[0].findings).toEqual(["msg-story-miles", "proof-dash-miles-differ"]);
    expect(r[0].ask).toMatch(/odometer with the car running.*dated history report/);
    expect(r[0].resolvesWhen).toMatch(/within 1,000 miles or 3% of one of the claimed figures/);
    expect(r.every((x) => x.state === "requested")).toBe(true);
    expect(requestFor("msg-pay-wire")).toBe("payment");
    expect(requestFor("manual")).toBeNull();
  });

  it("disputed miles: a dashboard photo within tolerance of one claim resolves it, with the lifetime caveat", () => {
    const [r] = evidenceRequests({ findings: [f("msg-story-miles")], miles: { claims, proofs: [{ source: "Dashboard photo", miles: 198_450, kind: "odometer-photo" }] } });
    expect(r.state).toBe("resolved");
    expect(r.notes.join(" ")).toContain("matches the seller's 198,000 miles");
    expect(r.notes.join(" ")).toMatch(/lifetime miles still rest on a dated record/);
    expect(milesWithin(98_000, 99_000)).toBe(true);
    expect(milesWithin(98_000, 102_000)).toBe(false);
  });

  it("disputed miles: a reading matching neither claim conflicts, and two proofs backing different claims conflict", () => {
    const none = evidenceRequests({ findings: [f("msg-story-miles")], miles: { claims, proofs: [{ source: "Dashboard photo", miles: 148_000, kind: "odometer-photo" }] } })[0];
    expect(none.state).toBe("conflicting");
    expect(none.notes[0]).toContain("matches none of the claimed figures");
    const split = evidenceRequests({
      findings: [f("msg-story-miles")],
      miles: { claims, proofs: [{ source: "Dashboard photo", miles: 98_100, kind: "odometer-photo" }, { source: "AutoCheck", miles: 197_900, kind: "dated-record", date: "08/28/2026" }] },
    })[0];
    expect(split.state).toBe("conflicting");
    expect(split.notes.join(" ")).toMatch(/back different figures/);
  });

  it("a rollback is never settled by a photo: reviewed at most", () => {
    const [r] = evidenceRequests({ findings: [f("history-rollback", "stop")], miles: { claims: [], proofs: [{ source: "Dashboard photo", miles: 120_000, kind: "odometer-photo" }] } });
    expect(r.id).toBe("miles-history");
    expect(r.state).toBe("reviewed");
    expect(r.notes[0]).toContain("today's display, not the car's lifetime miles");
    expect(r.notEnough).toMatch(/dashboard photo/i);
  });

  it("the seller saying 'fixed' is reviewed, never resolved; an inspection alone isn't a repair invoice", () => {
    const said = sellerWord("Yeah it was in a small accident but it's fixed, all good now.");
    expect(said).toEqual([expect.objectContaining({ request: "accident", kind: "seller-word", outcome: "said" })]);
    const r = evidenceRequests({ findings: [f("accident-reported")], received: said })[0];
    expect(r.state).toBe("reviewed");
    expect(r.notEnough).toBe("The seller saying it was fixed: that's not a repair invoice.");
    const insp: Received = { request: "accident", kind: "inspection", source: "Your mechanic", outcome: "supports" };
    expect(evidenceRequests({ findings: [f("accident-reported")], received: [insp] })[0].state).toBe("reviewed");
    const inv: Received = { request: "accident", kind: "repair-invoice", source: "Repair invoice", outcome: "supports" };
    expect(evidenceRequests({ findings: [f("accident-reported")], received: [insp, inv] })[0].state).toBe("resolved");
  });

  it("received (unread) and conflicting states; a title needs the photo and a record to agree", () => {
    const file: Received = { request: "title", kind: "file", source: "A file you attached", outcome: "unread" };
    expect(evidenceRequests({ findings: [f("story-title")], received: [file] })[0].state).toBe("received");
    const photo: Received = { request: "title", kind: "title-photo", source: "Title photo", outcome: "supports" };
    expect(evidenceRequests({ findings: [f("story-title")], received: [photo] })[0].state).toBe("reviewed");
    const rec: Received = { request: "title", kind: "title-record", source: "AutoCheck", outcome: "supports" };
    expect(evidenceRequests({ findings: [f("story-title")], received: [photo, rec] })[0].state).toBe("resolved");
    const vinBad: Received = { request: "vin", kind: "vin-photo", source: "Door sticker", outcome: "contradicts" };
    expect(evidenceRequests({ findings: [f("vin-mismatch", "stop")], received: [vinBad] })[0].state).toBe("conflicting");
  });

  it("a payment scam is never settled by anything the seller sends", () => {
    const r = evidenceRequests({ findings: [f("msg-deposit-first", "stop")], received: [{ request: "payment", kind: "file", source: "Escrow email", outcome: "supports" }] })[0];
    expect(r.state).toBe("reviewed");
    expect(r.resolvesWhen).toMatch(/Nothing the seller sends settles this/);
  });
});

describe("the short seller draft", () => {
  it("takes the two or three highest-priority open items and leaves out the answered ones", () => {
    const r = evidenceRequests({
      findings: [f("accident-reported"), f("msg-story-miles"), f("no-inspection"), f("lien"), f("price-whole")],
      miles: { claims, proofs: [{ source: "Dashboard photo", miles: 198_000, kind: "odometer-photo" }] },
    });
    const d = sellerDraft(r, { car: "2017 Honda Accord", level: "verify" })!;
    expect(d.startsWith("Hi, about your 2017 Honda Accord:")).toBe(true);
    expect(d).not.toMatch(/odometer/);
    const items = d.split("\n").filter((l) => /^\d\. /.test(l));
    expect(items).toHaveLength(3);
    expect(items[0]).toContain("my mechanic to inspect it");
    expect(items[1]).toContain("Which bank holds the loan?");
    expect(items[2]).toContain("repair invoice");
  });

  it("on a Stop, not paying comes first and nothing invites a meeting", () => {
    const r = evidenceRequests({ findings: [f("msg-deposit-first", "stop"), f("seller-remote", "stop"), f("story-title")] });
    const d = sellerDraft(r, { car: "2015 Toyota Camry", level: "stop" })!;
    const items = d.split("\n").filter((l) => /^\d\. /.test(l));
    expect(items[0]).toMatch(/^1\. I won't send any money/);
    expect(d).not.toMatch(/meet/i);
    // A Stop for the car itself still leads with not paying.
    const car = sellerDraft(evidenceRequests({ findings: [f("title-brand", "stop")] }), { car: "Car", level: "stop" })!;
    expect(car.split("\n")[2]).toMatch(/^1\. I won't send any money/);
  });

  it("nothing open, no draft", () => {
    expect(sellerDraft([], { car: "Car", level: "investigate" })).toBeNull();
  });
});
