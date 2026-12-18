"use client";

import { useId, useMemo, useState } from "react";
import { ExternalLink } from "@/components/ExternalLink";
import { NJ_RATES } from "@/lib/costs/nj";
import { changeOf, EVENTS, LISTING_TEXT, QUOTE_A, QUOTE_OTHER, replayView, type CarView, type Change, type EventId } from "@/lib/demo/replay";

/**
 * The replay on /examples: two fictional cars, five switches, every answer worked out in this browser by the real
 * checks (lib/demo/replay). Nothing is looked up, saved or counted; the state lives in this component only.
 */
const REPO = "https://github.com/amoghnellutla/VinVerdict/blob/main/";
const MOMENTS: { n: 1 | 2 | 3 | 4; title: string }[] = [
  { n: 1, title: "A dealer fee" },
  { n: 2, title: "A history record" },
  { n: 3, title: "A quote for another car" },
  { n: 4, title: "A source that fails" },
];
const PAPER: Partial<Record<EventId, string>> = { fee: QUOTE_A, other: QUOTE_OTHER };

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

export function ReplayDemo() {
  const [on, setOn] = useState<EventId[]>([]);
  const [last, setLast] = useState<Change | null>(null);
  const view = useMemo(() => replayView(on), [on]);
  const id = useId();

  const toggle = (e: EventId) => {
    const next = on.includes(e) ? on.filter((x) => x !== e) : [...on, e];
    setLast(changeOf(view, replayView(next), e));
    setOn(next);
  };
  const reset = () => {
    setOn([]);
    setLast(null);
  };

  return (
    <section id="replay" aria-labelledby={`${id}-title`} className="mt-16 scroll-mt-20 border-t border-border pt-10">
      <h2 id={`${id}-title`} className="text-2xl">Replay: two cars, four moments</h2>
      <p className="mt-2 max-w-prose text-muted">
        Two made-up dealer listings for the same 2020 Camry Hybrid LE. Switch the events on and off, in any order. Each time,
        VinVerdict&apos;s own checks decide again which car leads: the same code a real search runs, here in your browser.
      </p>

      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        {(["A", "B"] as const).map((c) => (
          <details key={c} className="rounded-lg border border-border px-4 py-3 text-sm">
            <summary className="cursor-pointer font-semibold">Car {c}&apos;s listing (fictional)</summary>
            <pre className="mt-3 whitespace-pre-wrap break-words font-sans">{LISTING_TEXT[c]}</pre>
          </details>
        ))}
      </div>

      <ol className="mt-6 space-y-4" aria-label="Events">
        {MOMENTS.map((m) => (
          <li key={m.n} className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-4">
            <p className="shrink-0 text-sm font-semibold sm:w-48 sm:pt-2">
              <span className="nums text-muted">{m.n}.</span> {m.title}
            </p>
            <div className="min-w-0 flex-1 space-y-2">
              {EVENTS.filter((e) => e.moment === m.n).map((e) => (
                <div key={e.id} className="space-y-1">
                  <button
                    type="button"
                    aria-pressed={on.includes(e.id)}
                    className={`${on.includes(e.id) ? "btn btn-primary" : "btn btn-secondary"} min-h-10 px-3 py-1 text-left text-sm`}
                    onClick={() => toggle(e.id)}
                  >
                    {on.includes(e.id) ? "On: " : ""}{e.label}
                  </button>
                  {PAPER[e.id] && (
                    <details className="text-sm">
                      <summary className="cursor-pointer text-muted">Read this quote (fictional)</summary>
                      <pre className="mt-2 whitespace-pre-wrap break-words rounded-md border border-border bg-surface px-3 py-2 font-sans">{PAPER[e.id]}</pre>
                    </details>
                  )}
                </div>
              ))}
            </div>
          </li>
        ))}
      </ol>

      <p className="sr-only" aria-live="polite">{last?.sentence ?? ""}</p>
      <div className="mt-8 space-y-6">
        <section className="rounded-lg border border-border bg-surface px-4 py-4">
          <p className="text-sm text-muted">Who leads</p>
          <p className={`text-2xl font-semibold ${view.leader ? "" : "text-warn"}`}>{view.leader ? `Car ${view.leader}` : "No leader"}</p>
          <p className="mt-2">{view.headline}</p>
          <p className="mt-2 text-sm text-muted">This run: {view.run}</p>
        </section>

        <div className="grid gap-4 sm:grid-cols-2">
          <CarCard car={view.cars.A} leads={view.leader === "A"} />
          <CarCard car={view.cars.B} leads={view.leader === "B"} />
        </div>

        <section>
          <h3 className="text-lg font-semibold">What changed</h3>
          {last ? (
            <div className="mt-2 space-y-2 text-sm">
              <p>{last.sentence}</p>
              {last.evidence.length > 0 && (
                <div>
                  <p className="font-semibold">Evidence</p>
                  <ul className="list-disc space-y-1 pl-5">{last.evidence.map((x) => <li key={x}>{x}</li>)}</ul>
                </div>
              )}
              {last.next && <p><span className="font-semibold">Next:</span> {last.next}</p>}
            </div>
          ) : (
            <p className="mt-2 text-sm text-muted">Switch an event on to see what moves and why.</p>
          )}
        </section>
      </div>

      <section className="mt-6">
        <h3 className="text-lg font-semibold">Events so far</h3>
        {on.length ? (
          <ol className="mt-2 space-y-1 text-sm">
            {on.map((e, i) => (
              <li key={e} className="flex flex-wrap items-baseline gap-x-3">
                <span>{i + 1}. {EVENTS.find((x) => x.id === e)!.label}</span>
                <button type="button" className="link" onClick={() => toggle(e)}>Undo</button>
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-2 text-sm text-muted">None yet: both listings as they were first found.</p>
        )}
        <button type="button" className="link mt-3 text-sm" onClick={reset} disabled={!on.length && !last}>
          Reset the replay
        </button>
      </section>

      <p className="mt-6 text-sm text-muted">
        Out the door is an estimate for a cash purchase from a New Jersey dealer: price, dealer fee,{" "}
        <ExternalLink href={NJ_RATES.sources.salesTax} className="link">6.625% sales tax</ExternalLink> and the{" "}
        <ExternalLink href={NJ_RATES.sources.fees} className="link">MVC title and registration fees</ExternalLink>. Add-ons and an
        inspection aren&apos;t in it. The dealers, VINs, quotes and the history record are made up, and NHTSA&apos;s reading of the
        made-up VINs is a fixed example value, not a lookup.
      </p>

      <details className="mt-4 rounded-lg border border-border px-4 py-3 text-sm">
        <summary className="cursor-pointer font-semibold">Developer view</summary>
        <dl className="mt-3 space-y-3">
          <div>
            <dt className="font-semibold">What decides each answer</dt>
            <dd>
              <ul className="list-disc pl-5">
                <li>Whose quote it is: <code>paperIdentity</code> and <code>relate</code>; its lines: <code>parseDealSheet</code></li>
                <li>Each car&apos;s checks and price plus fee: <code>reviewFound</code></li>
                <li>Who leads and who&apos;s left out: <code>runView</code>; the run&apos;s sentence: <code>runSentence</code></li>
                <li>Out the door: <code>outTheDoor</code></li>
              </ul>
            </dd>
          </div>
          <div>
            <dt className="font-semibold">Tests that pin the four moments</dt>
            <dd>
              <ExternalLink href={`${REPO}src/lib/demo/replay.test.ts`} className="link">src/lib/demo/replay.test.ts</ExternalLink>
            </dd>
          </div>
        </dl>
      </details>
    </section>
  );
}

const STATUS: Record<CarView["status"], { text: string; tone: string }> = {
  worth: { text: "Passes the checks", tone: "bg-surface-muted text-foreground" },
  left: { text: "Left out", tone: "bg-bad-soft text-bad" },
  unread: { text: "Not read this run", tone: "bg-warn-soft text-warn" },
};

function CarCard({ car, leads }: { car: CarView; leads: boolean }) {
  const s = leads ? { text: "Leads", tone: "bg-good-soft text-good" } : STATUS[car.status];
  return (
    <article className={`rounded-lg border px-4 py-4 ${leads ? "border-good" : "border-border"}`}>
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg font-semibold">Car {car.id}</h3>
        <span className={`tag ${s.tone}`}>{s.text}</span>
      </header>
      <p className="text-sm text-muted">{car.dealer} (fictional), {car.miles.toLocaleString("en-US")} mi</p>
      <dl className="nums mt-3 space-y-1 text-sm">
        <Row label="Asking price" value={usd(car.price)} />
        <Row label="Dealer fee" value={car.fee == null ? "Not known yet" : car.fee === 0 ? "$0" : usd(car.fee)} note={car.feeFrom} />
        <Row label="Price plus fee" value={car.feeKnown ? usd(car.cost) : `${usd(car.cost)} + fee`} />
        <Row label="Out the door, NJ (estimate)" value={car.feeKnown ? usd(car.otd) : `${usd(car.otd)} + fee and its tax`} strong />
      </dl>
      {car.why && <p className={`mt-3 text-sm ${car.status === "left" ? "text-bad" : "text-muted"}`}>{car.why}</p>}
      {car.status === "unread" && (
        <p className="mt-3 text-sm text-warn">
          {car.stillOut
            ? "Its dealer site couldn't be read in this run. Its last check still rules it out: a record doesn't go away when a site fails."
            : "Its dealer site couldn't be read in this run, so it wasn't checked: not ruled out, not cleared."}
        </p>
      )}
    </article>
  );
}

function Row({ label, value, note, strong }: { label: string; value: string; note?: string; strong?: boolean }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
      <dt className={strong ? "font-semibold" : "text-muted"}>{label}</dt>
      <dd className={`text-right ${strong ? "font-semibold" : ""}`}>
        {value}
        {note && <span className="block text-xs text-muted">{note}</span>}
      </dd>
    </div>
  );
}
