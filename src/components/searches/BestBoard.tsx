import Link from "next/link";
import { heldWords, type BoardView } from "@/lib/searches/board-view";
import { PickList } from "./PickList";

/** Where every car that isn't a pick is, with its reason. */
export const HELD_HREF = "/searches/held";

/**
 * "Best so far" (the owner, 2026-12-26): the cars whose shared decision is "best", in one order, and nothing else. No
 * other car is named, pictured or linked here. With no picks: one line of progress, or what couldn't be read when a
 * source failed, so an outage never reads as cars turned down.
 * `none`: the one line to say instead while "Have a look" is under it (lib/searches/look `emptyBest`); that board then
 * says why the others were held.
 */
export function BestBoard({ view, none = null }: { none?: string | null; view: Pick<BoardView, "picks" | "updatedAt" | "builtAt" | "counts" | "total" | "since" | "coverage" | "seen"> }) {
  const { picks, updatedAt, builtAt, counts, total, since, coverage, seen } = view;
  const n = picks.length;
  return (
    <section className="card" aria-labelledby="best-so-far">
      <h2 id="best-so-far" className="text-xl font-semibold">Best so far</h2>
      {n > 0 ? (
        <PickList picks={picks} updatedAt={updatedAt} builtAt={builtAt} coverage={coverage} />
      ) : none ? (
        <p className={`nums mt-2 max-w-[70ch] ${coverage.length > 0 ? "text-warn" : ""}`}>{coverage.length > 0 ? `${coverage.join(" ")} Cars that couldn't be checked haven't been turned down.` : none}</p>
      ) : (
        <>
          <p className="mt-2 font-semibold">No cars meet all checks yet.</p>
          <p className="nums mt-1 max-w-[70ch] text-sm text-muted">
            {coverage.length > 0 ? `${coverage.join(" ")} Cars that couldn't be checked haven't been turned down.`
              : total === 0 ? "Your searches haven't found any cars yet."
                : `${total.toLocaleString("en-US")} car${total === 1 ? "" : "s"} found${since ? ` since ${since}` : ""}: ${heldWords(counts)}.`}
          </p>
        </>
      )}
      {seen && <p className="nums mt-3 max-w-[70ch] text-sm text-muted">{seen}</p>}
      {none === null && (
        <p className="mt-3 text-sm">
          <Link href={HELD_HREF} className="link">Why cars were held</Link>
        </p>
      )}
    </section>
  );
}
