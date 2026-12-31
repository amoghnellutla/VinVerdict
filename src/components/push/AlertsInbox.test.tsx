import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { InboxRow } from "@/lib/push/store";
import type { AlertState } from "@/lib/push/alert-state";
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

  const state = (o: Partial<AlertState> = {}): AlertState => ({
    filter: "rechecking", tag: "Checking title", tone: "warn", line: "The price is unusually low, and no record of its title has turned up yet.", last: "2026-12-17T07:15:00Z", next: "In line for another check on your PC's next runs",
    retry: null, since: "2026-12-17T08:16:00Z", back: null, checks: [{ label: "Title", text: "No record yet", ok: false }], ask: false, ...o,
  });
  const LOW = "Price is unusually low, and its title isn't on record yet";

  it("says the car's state now first, and keeps the alert's story, with its first recorded time, one tap away", () => {
    const html = renderToStaticMarkup(<AlertsInbox items={[note({ message: "Hi, is the title clean?" })]} now={NOW} withdrawn={{ 1: LOW }} states={{ 1: state() }} />);
    const t = text(html);
    expect(t).toContain("Checking title 2020 Toyota Camry Hybrid LE, $14,800");
    expect(t).toContain("In line for another check on your PC's next runs.");
    expect(t).not.toMatch(/Strong candidate|About \$1,200 under|\bsent\b|Copy a message/);
    const [now, story] = [html.slice(0, html.indexOf("<details")), html.slice(html.indexOf("<details"))];
    expect(now).not.toContain("Originally withdrawn");
    expect(text(story)).toMatch(/View checks.*Title No record yet.*Alert made.*Originally withdrawn, first recorded/);
    expect(html).toContain('href="https://example.com/listing/1"');
  });

  it("filters come with counts, only the ones that hold a car, and never say Rechecking for a car with no job", () => {
    const items = [note({}), note({ id: 2, url: "https://example.com/listing/2" }), note({ id: 3, url: "https://example.com/listing/3" })];
    const back = state({ filter: "recovered", tag: "On Best so far", tone: "good", back: "2026-12-17T14:00:00Z", next: null });
    const all = text(renderToStaticMarkup(<AlertsInbox items={items} now={NOW} withdrawn={{ 1: LOW }} states={{ 1: state(), 2: back }} />));
    expect(all).toMatch(/All 3 Rechecking 1 Recovered 1/);
    expect(all).toMatch(/Back since/);
    const idle = state({ filter: null, tag: "Waiting for evidence", next: null, ask: true });
    const none = text(renderToStaticMarkup(<AlertsInbox items={[note({ message: "Hi, is the title clean?" })]} now={NOW} withdrawn={{ 1: LOW }} states={{ 1: idle }} />));
    expect(none).not.toMatch(/Rechecking|Recovered|In line/);
    expect(none).toContain("Copy a message for the seller");
  });

  it("without a reason the note reads as before (negative control)", () => {
    const t = text(renderToStaticMarkup(<AlertsInbox items={[note({})]} now={NOW} />));
    expect(t).toContain("Strong candidate");
    expect(t).toMatch(/\bsent\b/);
    expect(t).not.toContain("Withdrawn");
  });
});
