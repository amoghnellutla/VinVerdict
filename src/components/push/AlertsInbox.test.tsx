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

  it("without a reason the note reads as before (negative control)", () => {
    const t = text(renderToStaticMarkup(<AlertsInbox items={[note({})]} now={NOW} />));
    expect(t).toContain("Strong candidate");
    expect(t).toMatch(/\bsent\b/);
    expect(t).not.toContain("Withdrawn");
  });
});
