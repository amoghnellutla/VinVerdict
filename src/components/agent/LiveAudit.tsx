import { seenWords, wentQuiet, type Level, type LiveRun } from "@/lib/agent/live";

/**
 * The search run as it happens, and what the live auditor finds wrong with it. Refreshed by the panel it sits in. While a
 * run is going only its changing line is announced, not every number.
 */

const LEVELS: Record<Level, { name: string; tone: string }> = {
  stop: { name: "Broke a rule", tone: "text-bad" },
  fix: { name: "Needs a fix", tone: "text-warn" },
  watch: { name: "Keep an eye on", tone: "text-muted" },
};
const clock = (t: number) => new Date(t * 1000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const num = (n: number) => n.toLocaleString("en-US");

export function LiveAudit({ live, seenAt, now = new Date() }: { live: LiveRun; seenAt: string; now?: Date }) {
  const quiet = wentQuiet(live, seenAt, now);
  const seen = Date.parse(seenAt) / 1000;
  const total = live.troubles.length + live.more;
  return (
    <div className="max-w-2xl min-w-0 [overflow-wrap:anywhere]">
      <h3 className="font-semibold">Live auditor</h3>
      <p role="status" className={`mt-0.5 ${quiet || live.why ? "text-warn" : ""}`}>
        {quiet
          ? `No word from the PC since ${clock(seen)}. It may be asleep, or the search stopped. Last step: ${live.head}.`
          : live.done
            ? live.why ? `The last search stopped early at ${clock(live.at ?? seen)}: ${live.why}.` : `The last search finished at ${clock(live.at ?? seen)}.`
            : `Searching now: ${live.head}`}
      </p>
      {!quiet && !live.done && live.sub && <p className="nums text-sm text-muted">{live.sub}</p>}
      {live.plan.length > 0 && (
        <dl className="nums mt-3 space-y-1.5">
          {live.plan.map((p) => (
            <div key={p.name} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 sm:grid-cols-[10rem_minmax(0,1fr)_auto]">
              <dt>{p.name}</dt>
              <dd className="order-last col-span-2 h-1.5 bg-border sm:order-none sm:col-span-1" aria-hidden="true">
                <div className="h-full bg-accent" style={{ width: `${Math.round((100 * p.done) / p.of)}%` }} />
              </dd>
              <dd className="text-sm text-muted">{p.done} of {p.of} pages</dd>
            </div>
          ))}
        </dl>
      )}
      <p className="nums mt-3 text-sm text-muted">
        {num(live.n.pages)} pages opened · {num(live.n.cars)} cars read · {num(live.n.saved)} new saved · {live.n.refused === 0 ? "no site refused" : `${live.n.refused} ${live.n.refused === 1 ? "site" : "sites"} refused`}
      </p>
      {total === 0 ? (
        <p className="mt-3 text-good">{live.done && !live.why ? "The auditor found nothing wrong." : "Nothing wrong so far."}</p>
      ) : (
        <>
          <p className="mt-3 font-semibold">{total} {total === 1 ? "problem" : "problems"} found</p>
          <ul className="nums mt-1 space-y-2">
            {live.troubles.map((t) => (
              <li key={`${t.where}|${t.text}`}>
                <span className={`font-semibold ${LEVELS[t.level].tone}`}>{LEVELS[t.level].name}:</span> {t.where ? `${t.where}. ` : ""}{t.text}
                <span className="block text-sm text-muted">Seen {seenWords(t)}.</span>
              </li>
            ))}
          </ul>
          {live.more > 0 && <p className="mt-1 text-sm text-muted">And {live.more} more, in live-issues.md on the PC.</p>}
        </>
      )}
      {live.latest.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="inline-flex min-h-8 cursor-pointer items-center pointer-coarse:min-h-11">What it just did</summary>
          <ol className="nums space-y-0.5 text-muted">
            {live.latest.map((e, k) => <li key={k}>{clock(e.at)} · {e.where}: {e.text}</li>)}
          </ol>
        </details>
      )}
    </div>
  );
}
