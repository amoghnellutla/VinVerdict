/**
 * The mechanic / trusted-friend brief (master brief §3D, VV-077): by default it carries no email, phone number, full
 * VIN, street address, link or file name, and the seller's own words come in only when the buyer adds them.
 */
import { describe, expect, it } from "vitest";
import { BRIEF_DEFAULTS, briefText, buildBrief, redactPrivate, vinTail, type BriefInput } from "./brief";

const VIN = "1HGCV1F34KA012345";
const input = (o: Partial<BriefInput> = {}): BriefInput => ({
  generated: "Dec 17, 2026",
  car: {
    name: "2019 Honda Accord EX", vin: VIN, miles: 61_400, milesDispute: null, milesNote: null, color: "Black", powertrain: null,
    sellerType: "private", place: "Princeton, NJ", url: "https://www.example.com/listing/123",
  },
  issues: [
    {
      title: "They want a deposit before you see it", severity: "stop", fromMessages: true,
      reason: `First they wrote "send $200 to pat.example@mail.com or call 609-555-0142", later "I live at 42 Maple Street". Don't pay first.`,
    },
    { title: "The ad reports accident or damage", severity: "verify", fromMessages: false, reason: "See photos in IMG_2041.jpg and carfax-report.pdf at https://evil.example/x. Ask for the repair invoice." },
  ],
  known: [{ title: "Oil dilution in early 1.5T engines", source: "NHTSA complaints" }],
  recalls: 2,
  questions: [`Is the title in the seller's name? VIN ${VIN} on the title should match.`, "A mechanic's inspection"],
  amounts: [{ label: "Asking price", value: "$18,900" }],
  evidence: [{ what: "Carfax report you attached (carfax-1HGCV1F34KA012345.pdf), last odometer reading 58,210", date: "Oct 2, 2026" }],
  sellerWords: "Seller: text me at (609) 555-0142, pickup at 42 Maple Street, Princeton, NJ 08540. Email pat.example@mail.com",
  ...o,
});

const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/;
const PHONE = /\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/;
const STREET = /\b\d+\s+Maple\s+Street\b/i;
const FILE = /\.(?:jpe?g|png|pdf)\b/i;
const URL = /https?:\/\/|www\./i;

describe("mechanic brief (VV-077)", () => {
  it("VV-077: the default brief has no email, phone, full VIN, street address, link or file name", () => {
    const text = briefText(buildBrief(input()));
    expect(text).not.toMatch(EMAIL);
    expect(text).not.toMatch(PHONE);
    expect(text).not.toContain(VIN);
    expect(text).not.toMatch(STREET);
    expect(text).not.toMatch(FILE);
    expect(text).not.toMatch(URL);
    expect(text).not.toContain("Princeton");
    // The partial VIN is there, marked as partial.
    expect(text).toContain(`${vinTail(VIN)} (last 6 only)`);
  });

  it("VV-077: the seller's quoted words are left out by default and only added on request", () => {
    const off = briefText(buildBrief(input()));
    expect(off).not.toContain("send $200");
    expect(off).toContain("[the seller's words, left out]");
    expect(off).not.toMatch(/seller's words \(added by you\)/i);
    const on = briefText(buildBrief(input(), { ...BRIEF_DEFAULTS, sellerWords: true }));
    expect(on).toContain("THE SELLER'S WORDS (ADDED BY YOU)");
    expect(on).toContain("send $200");
    // Even then, contact details and addresses stay out.
    expect(on).not.toMatch(EMAIL);
    expect(on).not.toMatch(PHONE);
    expect(on).not.toMatch(STREET);
    expect(on).not.toContain("08540");
  });

  it("opt-ins add the full VIN, the place and the listing link, and nothing else", () => {
    const text = briefText(buildBrief(input(), { ...BRIEF_DEFAULTS, fullVin: true, place: true, listingLink: true }));
    expect(text).toContain(`VIN: ${VIN}`);
    expect(text).toContain("Where: Princeton, NJ");
    expect(text).toContain("Listing: https://www.example.com/listing/123");
    // A URL inside a finding is still removed.
    expect(text).not.toContain("evil.example");
    expect(text).not.toMatch(EMAIL);
  });

  it("a link that isn't https is never added", () => {
    const text = briefText(buildBrief(input({ car: { ...input().car, url: "javascript:alert(1)" } }), { ...BRIEF_DEFAULTS, listingLink: true }));
    expect(text).not.toContain("javascript:");
  });

  it("values the buyer edited are labelled as theirs, and still redacted", () => {
    const b = buildBrief(input(), { ...BRIEF_DEFAULTS, edits: { miles: "61,950 (I read the odometer)" }, note: "Call me at 609-555-0199 after" });
    const miles = b.sections[0].lines.find((l) => l.label === "Miles")!;
    expect(miles.edited).toBe(true);
    const text = briefText(b);
    expect(text).toContain("61,950 (I read the odometer) (edited by the buyer)");
    expect(text).toContain("NOTE FROM THE BUYER");
    expect(text).not.toContain("609-555-0199");
  });

  it("a disputed mileage is shown as disputed, with both sides", () => {
    const text = briefText(buildBrief(input({ car: { ...input().car, miles: null, milesDispute: "the ad says 98,000 mi; the seller says 198,000 mi" } })));
    expect(text).toContain("Miles: Disputed: the ad says 98,000 mi; the seller says 198,000 mi");
  });

  it("keeps evidence dates, and says when a date isn't shown", () => {
    const b = buildBrief(input({ evidence: [{ what: "Price check", date: null }, { what: "Carfax", date: "Oct 2, 2026" }] }));
    const ev = b.sections.find((s) => s.heading === "Evidence and dates")!.lines;
    expect(ev.map((l) => l.label)).toEqual(["Date not shown", "Oct 2, 2026", "Dec 17, 2026"]);
  });

  it("never says nothing found means checked clean", () => {
    expect(briefText(buildBrief(input({ issues: [] })))).toContain("isn't the same as checked clean");
  });
});

describe("redactPrivate", () => {
  it("removes each kind once and counts it", () => {
    const r = redactPrivate("Mail a@b.co, call 212-555-0100, visit 12 Oak Ave, see photo.HEIC, VIN 4T1B11HK8KU000001, www.x.com/y");
    expect(r.text).toBe("Mail [email removed], call [phone removed], visit [address removed], see [file name removed], VIN …000001, [link removed]");
    expect(r.removed).toBe(6);
  });

  it("leaves money, miles and ordinary words alone", () => {
    const s = "Asking $18,900 with 61,400 miles. Timing chain done at 90,000.";
    expect(redactPrivate(s).text).toBe(s);
  });
});
