import "server-only";

import { myRulesAction } from "@/app/actions/rules";
import { reviewForUrls } from "@/lib/searches/review-urls";
import { deepLookup } from "@/lib/searches/deep-lookup";
import { cleanDeepList, rulesUnder, withRules } from "@/lib/searches/deep-result";
import { cleanLedger, ledgerOf } from "@/lib/searches/listed";
import { noteKind } from "@/lib/profile/alerts";
import { doubtedIn } from "@/lib/profile/audit-report";
import { setAside } from "@/lib/profile/drift";
import { underPause } from "@/lib/profile/guard-store";
import { policyFor } from "@/lib/profile/policy";
import { notBacked, withdrawn } from "@/lib/searches/run-view";
import { listCollectorRuns, listFound, listSearches } from "@/lib/searches/store";
import { notedPrices, reportsDeep, withdrawnWhy } from "./policy";
import type { InboxRow } from "./store";

/** The newest car notes checked again when the inbox opens (the collector checks at most 60 at send time too). */
const MAX_NOTES = 60;

/**
 * The car notes in the inbox whose car is no longer worth a look, with why, checked when the page opens with his login
 * exactly as the collector checks them when they're due (`withdrawn` on his active searches' stored listings). Needed
 * because a note withdrawn at send time is closed through collector_push_done's "sent" list (push_inbox has no withdrawn
 * state), so its row looks delivered. Nothing can be judged (his searches can't be read, a car not found): no reason,
 * never a guess. Display only: it changes no row.
 */
export async function inboxWithdrawn(items: InboxRow[], vinMs = 3_000): Promise<Record<number, string>> {
  const notes = items.filter((i) => i.kind !== "shared" && i.url && noteKind(i.title) !== "fix").slice(0, MAX_NOTES);
  const urls = [...new Set(notes.map((n) => n.url!))];
  if (!urls.length) return {};
  try {
    const s = await listSearches();
    if (!s.ok) return {};
    const runs = await listCollectorRuns(5).catch(() => null);
    const doubted = policyFor(s.value) && runs?.ok ? doubtedIn(runs.value.map((x) => x.report)) : [];
    // The collector's searches are the active ones (collector_searches).
    const all = await Promise.all(
      s.value.filter((x) => x.active).map(async (x) => {
        const f = await listFound(x.id);
        return { s: x, rows: f.ok ? (doubted.length ? f.value.map((r) => setAside(r, doubted)) : f.value) : null };
      }),
    );
    // Under the nationwide profile a car's listings in his paused searches speak too, as on the board and in the collector.
    const paused = policyFor(s.value) ? await Promise.all(s.value.filter((x) => !x.active).map((x) => listFound(x.id))) : [];
    const elsewhere = paused.flatMap((f) => (f.ok ? f.value : []));
    // The collector's ledger of re-opened listing pages, from its stored run reports (as on the Auto search page).
    // Unreadable: no take-down evidence (nothing is called gone), the other reasons still apply.
    const listed = ledgerOf(runs?.ok ? runs.value.map((x) => cleanLedger(x.report.listed)) : []);
    const mine = await myRulesAction().catch(() => null);
    const reviewed = await reviewForUrls(all, urls, vinMs, listed, undefined, mine?.patient, elsewhere);
    const why = withdrawn(urls, reviewed, notedPrices(notes));
    // The deep checks' answers ride in the same run reports, with his saved rules applied as on the board. When either
    // couldn't be read nothing is judged here; the page's own look at the board decides what a note may still say.
    const deepOf = deepLookup(runs?.ok ? runs.value.flatMap((x) => cleanDeepList(x.report.deep)).map((d) => withRules(d, rulesUnder(policyFor(s.value), mine?.rules ?? null))) : []);
    const read = all.every((x) => x.rows) && paused.every((f) => f.ok) && !!runs?.ok && !!mine;
    const { policy } = await underPause(policyFor(s.value), runs);
    const no = read ? notBacked(urls, reviewed, deepOf, false, policy) : null;
    const noReport = read ? notBacked(urls, reviewed, deepOf, true, policy) : null;
    return Object.fromEntries(withdrawnWhy(notes, (u) => why.get(u), (u, title) => (reportsDeep(title) ? noReport : no)?.get(u)));
  } catch {
    return {};
  }
}
