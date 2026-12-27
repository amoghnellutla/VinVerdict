/**
 * A buyer's report as an inbox note (app/api/collector, ops "deep" and "shared"), with the whole report kept on it.
 * Pure: the clock and the phone's time zone come in.
 *
 * - When: the day's 12 PM digest. Only a "Buy it" that still stands on all of its evidence (lib/buyer-report
 *   `buyBlockers`), with no price conflict on the listing's page, goes now, and never at night (7 AM instead, as every
 *   urgent note): audit Deep Check risk 3, the notification checks the evidence again rather than trust the call.
 * - Where: the listing's own address, so the send-time recheck (app/api/collector `withdrawStale`) and the inbox's
 *   (lib/push/recheck) judge the car like any car note: passed, branded, gone, past his limits or priced up since,
 *   it's withdrawn. The report itself is linked from Alerts through its stored detail (/reports#…).
 * - Once: `car_key` names the listing, the day, the price, the call and whether it was priced, so a retried request never
 *   adds it twice (the inbox's unique key), while a check after a price change, or the priced one after the free one, is a
 *   new note (until 2026-12-27 the second check of a day was dropped as a copy of the first).
 */

import { mi, usd } from "@/lib/format";
import { DIGEST_HOUR, nextAt, QUIET_UNTIL, quietHours, type InboxItem } from "@/lib/push/policy";
import { buyBlockers, CALL_TEXT, fitReport, type BuyerReport, type StoredReport } from "./report";

/** Whether this report may go to the phone right away: a Buy it on all of its evidence, nothing on the page against it. */
export function reportUrgent(r: BuyerReport): boolean {
  return r.call === "buy" && !buyBlockers(r.evidence).length && r.pagePrice == null;
}

export function reportNote(report: BuyerReport, reportUrl: string, now: Date, tz: string): InboxItem {
  const r = fitReport(report);
  const place = r.seller[0]?.text.replace(/[.]$/, "") ?? "";
  const price = r.pagePrice != null ? `${usd(r.price)} on the search card, ${usd(r.pagePrice)} on its page` : usd(r.price);
  const due = reportUrgent(r) ? (quietHours(now, tz) ? nextAt(now, tz, QUIET_UNTIL) : now) : nextAt(now, tz, DIGEST_HOUR);
  const listing = /^https:\/\//.test(r.url) ? r.url : null;
  return {
    kind: "digest",
    title: `Deep check: ${r.name}: ${CALL_TEXT[r.call]}`.slice(0, 120),
    lines: [[price, r.miles != null ? mi(r.miles) : ""].filter(Boolean).join(" · "), r.headline, place].filter(Boolean).map((l) => l.slice(0, 160)),
    url: (listing ?? reportUrl).slice(0, 1_000),
    message: r.message.slice(0, 1_500),
    car_key: `report:${r.key.slice(0, 240)}:${r.at.slice(0, 10)}:${r.price}:${r.call}${report.evidence?.priced ? ":priced" : ""}`.slice(0, 300),
    due_at: due.toISOString(),
    detail: { kind: "buyer-report", report: r } satisfies StoredReport as unknown as Record<string, unknown>,
  };
}
