import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { InboxRow } from "@/lib/push/store";
import { AlertsInbox } from "./AlertsInbox";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const note = (o: Partial<InboxRow>): InboxRow => ({
  id: 1, kind: "urgent", title: "Strong candidate: 2020 Toyota Camry Hybrid LE, $14,800", lines: ["About $1,200 under a typical price for cars like it"],
  url: "https://example.com/listing/1", message: null, created_at: "2026-12-17T08:10:00Z", due_at: "2026-12-17T12:00:00Z", sent_at: "2026-12-17T12:00:00Z", read_at: null, ...o,
});
const NOW = "2026-12-17T18:00:00Z";

describe("the alerts inbox never shows a withdrawn note as delivered good news", () => {
  it("a note recorded as sent whose car is now withdrawn says 'Withdrawn: <reason>', not 'sent', and drops the green tag", () => {
    const t = text(renderToStaticMarkup(<AlertsInbox items={[note({})]} now={NOW} withdrawn={{ 1: "A rebuilt title record for its VIN" }} />));
    expect(t).toContain("Withdrawn: A rebuilt title record for its VIN");
    expect(t).not.toMatch(/\bsent\b/);
    expect(t).not.toContain("Strong candidate");
    expect(t).not.toContain("About $1,200 under");
  });

  it("a note still waiting whose car is now withdrawn doesn't promise to come to the phone", () => {
    const t = text(renderToStaticMarkup(<AlertsInbox items={[note({ sent_at: null, due_at: "2026-12-18T17:00:00Z" })]} now={NOW} withdrawn={{ 1: "You passed on it" }} />));
    expect(t).toContain("Withdrawn: You passed on it");
    expect(t).not.toContain("comes to your phone");
  });

  it("a note whose car isn't on Best so far now keeps no good word, and says why", () => {
    const t = text(renderToStaticMarkup(<AlertsInbox items={[note({}), note({ id: 2, title: "Deep check: 2020 Toyota Camry Hybrid LE: Buy it" })]} now={NOW} held={{ 1: "4 accidents reported", 2: "Not deep-checked yet" }} />));
    expect(t).toContain("Not on Best so far now 2020 Toyota Camry Hybrid LE, $14,800");
    expect(t).toContain("4 accidents reported. Why cars were held");
    expect(t).not.toMatch(/Strong candidate|About \$1,200 under|Buy it/);
  });

  it("a deep check's 'Buy only if' and a stale 'clean title' or 'history unavailable' go too, held or withdrawn", () => {
    const items = [
      note({ title: "Deep check: 2016 Toyota Camry Hybrid XLE: Buy only if these check out", lines: ["$11,278 · 106,055 mi", "Buy only if these check out"] }),
      note({ id: 2, title: "Worth a look: 2016 Camry Hybrid XLE, $11,278 (fair $12.1k–13.9k), 106k mi, clean title (seller says)", lines: [] }),
      note({ id: 3, title: "To check: 2016 Camry Hybrid XLE, $11,278, accident history unavailable", lines: [] }),
    ];
    const why = { 1: "4 accidents reported", 2: "4 accidents reported", 3: "4 accidents reported" };
    for (const [o, tag] of [[{ held: why }, "Not on Best so far now"], [{ withdrawn: why }, "Withdrawn"]] as const) {
      const html = renderToStaticMarkup(<AlertsInbox items={items} now={NOW} {...o} />);
      const t = text(html);
      expect(t).toContain(`${tag} 2016 Toyota Camry Hybrid XLE `);
      expect(t).toContain(`${tag} 2016 Camry Hybrid XLE, $11,278, 106k mi `);
      expect(t).toContain(`${tag} 2016 Camry Hybrid XLE, $11,278 `);
      expect(t.match(/4 accidents reported/g)).toHaveLength(3);
      // Not in the page's text, nor in what its buttons fill in.
      expect(html).not.toMatch(/Buy only if|clean title|fair \$|history unavailable|Worth a look|To check/);
    }
  });

  it("without a reason the note reads as before (negative control)", () => {
    const t = text(renderToStaticMarkup(<AlertsInbox items={[note({})]} now={NOW} />));
    expect(t).toContain("Strong candidate");
    expect(t).toMatch(/\bsent\b/);
    expect(t).not.toContain("Withdrawn");
  });
});
