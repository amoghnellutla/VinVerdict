import { describe, expect, it } from "vitest";
import { redact } from "./redact";

// Synthetic contacts only (555-01xx numbers, example.com).
describe("report redaction: phone numbers and emails never reach a report", () => {
  it("removes every common phone and email format", () => {
    const contacts = [
      "212-555-0100", "(212) 555-0100", "212.555.0100", "212 555 0100", "2125550100", "+1 212-555-0100", "1-212-555-0100", "+1 (212) 555-0100",
      "seller@example.com", "first.last+cars@mail.example.co.uk",
    ];
    for (const c of contacts) {
      const r = redact(`Call or text ${c} today`);
      expect(r.text, c).not.toContain(c);
      expect(r.removed, c).toBe(1);
    }
  });

  it("keeps prices, miles, years, stock numbers and the VIN (the report is about the car)", () => {
    const s = "2017 Honda Civic LX, $14,200, 86,000 miles, stock #2125550100, VIN 2HGFC2F59HH000001, ZIP 08540";
    expect(redact(s)).toEqual({ text: s, removed: 0 });
  });

  it("markup-looking text stays plain text (redaction never builds HTML)", () => {
    const s = '<img src=x onerror="alert(1)"> call 212-555-0100';
    expect(redact(s).text).toBe('<img src=x onerror="alert(1)"> call [phone removed]');
  });
});
