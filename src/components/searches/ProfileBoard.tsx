import Link from "next/link";
import type { ReactNode } from "react";
import { CarOptions } from "@/components/CarOptions";
import { CopyButton } from "@/components/CopyButton";
import { ExternalLink } from "@/components/ExternalLink";
import { sentence } from "@/lib/profile/facts";
import type { CheckRow, Group, ProfileBoard as Board, ProfileRow, SourceRow, Tone } from "@/lib/profile/view";
import { AccidentButton } from "./AccidentButton";
import { HELD_HREF } from "./BestBoard";
import { PausedNotice } from "./PausedNotice";
import { WhileCurrent } from "./WhileCurrent";

/** Green is only for what a record about this very car says (lib/profile/facts `proven`); a passed check without one is plain. */
const TONE: Record<Tone, string> = { good: "text-good", warn: "text-warn", bad: "text-bad", plain: "" };
const SUMMARY = "cursor-pointer py-1.5 font-semibold pointer-coarse:py-2.5";

function Fold({ label, name, children }: { label: string; name: string; children: ReactNode }) {
  return (
    <details>
      <summary className={`${SUMMARY} text-[0.95rem]`}>{label}<span className="sr-only">: {name}</span></summary>
      <div className="space-y-4 pb-2 pt-1 text-[0.95rem]">{children}</div>
    </details>
  );
}

function Checks({ rows }: { rows: CheckRow[] }) {
  if (!rows.length) return <p className="text-muted">The nationwide rules haven&apos;t been applied to this car yet.</p>;
  return (
    <ul className="divide-y divide-border border-y border-border">
      {rows.map((c) => (
        <li key={c.id} className="grid gap-x-6 py-2 sm:grid-cols-[11rem_1fr]">
          <p className="font-semibold">{c.name}</p>
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p><span className={`font-semibold ${TONE[c.tone]}`}>{c.state}.</span> {c.text}</p>
            {c.next && <p className="text-muted">{c.next}</p>}
          </div>
        </li>
      ))}
    </ul>
  );
}

function Sources({ rows }: { rows: SourceRow[] }) {
  if (!rows.length) return <p className="text-muted">Where a check has a source, it names it. There&apos;s no separate list of sources for this car yet.</p>;
  return (
    <ul className="divide-y divide-border border-y border-border">
      {rows.map((e) => (
        <li key={e.id} id={`e-${e.id}`} className="py-2 [overflow-wrap:anywhere]">
          <p>{e.url ? <ExternalLink href={e.url} className="link">{e.from}</ExternalLink> : e.from}, on {e.field}: {e.says}</p>
          <p className="nums text-sm text-muted">{e.dated ? `Dated ${e.dated}, read ${e.read}` : `No date on it, read ${e.read}`}</p>
        </li>
      ))}
    </ul>
  );
}

/** One car: the closed row, then everything else folded once, and the raw record folded again. */
export function ProfileCar({ row, big = false }: { row: ProfileRow; big?: boolean }) {
  const { fiveYear } = row;
  return (
    <article className="min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5">
        <h3 className={`min-w-0 font-semibold [overflow-wrap:anywhere] ${big ? "text-2xl" : "text-lg"}`}>{row.name}</h3>
        <p className={`nums font-semibold ${big ? "text-xl" : ""}`}>{row.cash}</p>
      </div>
      <p className="nums mt-0.5 flex flex-wrap gap-x-4 text-[0.95rem] text-muted">
        <span>{row.delivered}</span>
        <span>{row.miles}</span>
        <span>{row.mpg}</span>
        {(row.outcome === "review" || row.outcome === "unavailable") && <span className={TONE[row.tone]}>{row.status}</span>}
        {row.outcome === "checking" && row.unproven && <span className="text-warn">Accident history not confirmed yet</span>}
      </p>
      <p className="nums mt-1.5 max-w-[72ch] [overflow-wrap:anywhere]">{row.reason}</p>
      <p className="mt-1 max-w-[72ch] [overflow-wrap:anywhere]"><span className="font-semibold">Next:</span> {row.next}</p>
      <div className="mt-1 max-w-[76ch]">
        <Fold label="About this car" name={row.name}>
          <ul className="nums list-disc space-y-0.5 pl-5 [overflow-wrap:anywhere]">
            {row.summary.map((x) => <li key={x.text} className={TONE[x.tone]}>{x.text}</li>)}
          </ul>
          <p className="[overflow-wrap:anywhere]"><span className="font-semibold">Biggest risk:</span> {row.risk}</p>
          <div>
            <p className="font-semibold">Owning it for five years</p>
            {fiveYear.rows.length > 0 && (
              <table className="nums mt-1 w-full max-w-md">
                <tbody>
                  {fiveYear.rows.map((x) => (
                    <tr key={x.label} className="border-t border-border"><th scope="row" className="py-1 pr-4 text-left font-normal">{x.label}</th><td className="py-1 text-right">{x.amount}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="nums mt-1 text-muted">{fiveYear.note}</p>
          </div>
          <p className="nums [overflow-wrap:anywhere]"><span className="font-semibold">What changed:</span> {row.changed}</p>
          <dl className="nums space-y-2">
            {row.answers.map((x) => (
              <div key={x.q}>
                <dt className="font-semibold">{x.q}</dt>
                <dd className="[overflow-wrap:anywhere]">{x.a}</dd>
              </div>
            ))}
          </dl>
          {row.message ? (
            <div>
              <p className="font-semibold">Ask the seller</p>
              <p className="mt-0.5 whitespace-pre-wrap [overflow-wrap:anywhere]">{row.message}</p>
              <CopyButton text={row.message} label={row.asks} className="btn btn-secondary mt-2 text-sm" />
              <p className="mt-1 text-sm text-muted">You send it yourself. Add what they send back on the car&apos;s report.</p>
            </div>
          ) : null}
          <Fold label="Checks, sources and dates" name={row.name}>
            <Checks rows={row.checks} />
            {row.conflicts.length > 0 && (
              <div>
                <p className="font-semibold">Statements that disagree</p>
                <ul className="nums list-disc pl-5 [overflow-wrap:anywhere]">{row.conflicts.map((x) => <li key={x}>{x}</li>)}</ul>
              </div>
            )}
            <div>
              <p className="mb-1 font-semibold">What each source said</p>
              <Sources rows={row.sources} />
            </div>
            <div className="nums">
              <p className="font-semibold">Check history</p>
              {row.history.map((x) => <p key={x}>{x}</p>)}
            </div>
            {row.also.length > 0 && (
              <ul className="nums">{row.also.map((x) => <li key={x.url}><ExternalLink href={x.url} className="link">{x.label}</ExternalLink></li>)}</ul>
            )}
          </Fold>
        </Fold>
      </div>
      <CarOptions car={row.name} url={row.url} place={row.place} fill={row.fill} deep={row.deepLink} gone={row.taken}>
        <Link href={row.report} prefetch={false} className="link inline-flex min-h-6 items-center pointer-coarse:min-h-10">Report<span className="sr-only">: {row.name}</span></Link>
        <Link href={row.pdf} prefetch={false} className="link inline-flex min-h-6 items-center pointer-coarse:min-h-10">PDF<span className="sr-only">: {row.name}</span></Link>
        {row.outcome !== "excluded" && <AccidentButton id={row.id} car={row.name} className="relative inline-flex min-h-6 items-center pointer-coarse:min-h-10" />}
      </CarOptions>
    </article>
  );
}

/** Where Have a look's own links land on the held page. */
const ANCHOR: Partial<Record<Group["id"], string>> = { checking: "investigating", excluded: "excluded" };

function Cars({ g }: { g: Group }) {
  const n = g.total.toLocaleString("en-US");
  if (!g.total) return <p className="border-t border-border py-2.5"><span className="font-semibold">{g.title}</span> <span className="text-muted">none</span></p>;
  return (
    <details id={ANCHOR[g.id]} open={g.id === "promising"} className="scroll-mt-20 border-t border-border">
      <summary className={`${SUMMARY} pointer-coarse:py-3 py-2.5`}>
        {g.title} <span className="nums font-normal text-muted">{n}{g.note ? `, ${g.note}` : ""}</span>
      </summary>
      <ul className="divide-y divide-border pb-3">
        {g.rows.map((r) => <li key={r.key} className="py-4 first:pt-2"><ProfileCar row={r} /></li>)}
      </ul>
      {g.more > 0 && <p className="nums pb-4 text-sm text-muted">{g.more.toLocaleString("en-US")} more not shown here. <Link href={HELD_HREF} className="link">Why cars were held</Link></p>}
    </details>
  );
}

/**
 * Auto search's board while the nationwide sedan rules are on (lib/profile/view): one best offer, up to five more that
 * passed every check, then the others folded by where they stand. With no pick, why, and when the next search is due.
 */
export function ProfileBoard({ b, look }: { b: Board; /** "Have a look", put right under the picks: the cars still checked and excluded are then on the held page (`ProfileGroups`). `none`: the one line to say when there's no pick. */ look?: { board: ReactNode; none: string } }) {
  const { best, others, moreBest, groups, empty, scan, coverage, gaps, sources, pause, audit } = b;
  const board = (
    <section className="card" aria-labelledby="best-so-far">
      {pause && <PausedNotice {...pause} />}
      {best ? (
        <WhileCurrent until={best.until}>
          <h2 id="best-so-far" className="section-title">Best verified offer found</h2>
          <ProfileCar row={best} big />
        </WhileCurrent>
      ) : (
        <>
          <h2 id="best-so-far" className="section-title">{look && !pause ? "Best so far" : "No car passes every check yet"}</h2>
          <p className="nums max-w-[70ch]">{look && !pause ? look.none : empty} {scan.next}.</p>
        </>
      )}
      {others.length > 0 && (
        <div className="mt-6">
          <h3 className="font-semibold">Also passed every check</h3>
          <ol className="mt-1 divide-y divide-border">
            {others.map((r) => <li key={r.key} className="py-4 first:pt-2"><WhileCurrent until={r.until}><ProfileCar row={r} /></WhileCurrent></li>)}
          </ol>
          {moreBest > 0 && <p className="nums text-sm text-muted">{moreBest.toLocaleString("en-US")} more passed every check and rank below these.</p>}
        </div>
      )}
      <div className="mt-6 border-b border-border">
        {groups.filter((g) => !look || g.id === "promising").map((g) => <Cars key={g.id} g={g} />)}
      </div>
      <div className="nums mt-4 max-w-[76ch] space-y-1 text-sm text-muted">
        <p>{scan.words}. {best ? `${scan.next}. ` : ""}{coverage}</p>
        {scan.late && <p className="text-warn">{scan.late}</p>}
        {gaps.map((x) => <p key={x} className="text-warn [overflow-wrap:anywhere]">{x}</p>)}
        {audit.length > 0 && (
          <details>
            <summary className={`${SUMMARY} text-foreground`}>Last night check</summary>
            <ul className="space-y-1 pb-1">{audit.map((x) => <li key={x} className="[overflow-wrap:anywhere]">{sentence(x)}</li>)}</ul>
          </details>
        )}
        {sources.length > 0 && (
          <details>
            <summary className={`${SUMMARY} text-foreground`}>Every source</summary>
            <ul className="space-y-1 pb-1">
              {sources.map((x) => <li key={x.name} className="[overflow-wrap:anywhere]"><span className="text-foreground">{x.name}</span>: {x.state}.{x.note ? ` ${x.note}` : ""}</li>)}
            </ul>
          </details>
        )}
      </div>
    </section>
  );
  return look ? <div className="space-y-6">{board}{look.board}</div> : board;
}

/** The cars still being checked and the ones ruled out, each with every check: on the held page while "Have a look" is on the board. */
export function ProfileGroups({ groups }: { groups: Group[] }) {
  return (
    <section className="card" aria-labelledby="by-the-rules">
      <h2 id="by-the-rules" className="section-title">By your nationwide rules</h2>
      <div className="border-b border-border">
        {groups.filter((g) => g.id !== "promising").map((g) => <Cars key={g.id} g={g} />)}
      </div>
    </section>
  );
}
