"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { sentence } from "@/lib/profile/facts";
import { carsIn, entriesOf, FILTER_TEXT, FILTERS, firstOf, listOf, readPrefs, refreshed, SECTION_TEXT, SORT_TEXT, SORTS, START, STALE, type Entry, type LookPrefs, type LookSort, type Part } from "@/lib/searches/look-state";
import { TOP_LOOK, type LookView } from "@/lib/searches/look-types";
import { HELD_HREF } from "./BestBoard";
import { LeftCar, LookCar, TARGET, type OnWatch } from "./LookCar";
import { useMinute } from "./useMinute";

const KEY = "vv-look";
const SCROLL_KEY = "vv-look-y";
/** Coming back to the tab reads the board again, at most this often. */
const REFRESH_MS = 2 * 60_000;
const PAD = "py-2.5 pointer-coarse:py-3";
const SUMMARY = `cursor-pointer font-semibold ${PAD}`;
const KIND_TEXT = { missing: "Still missing something", failed: "Couldn't be checked", "ruled-out": "Ruled out" } as const;

const cars = (n: number) => `${n.toLocaleString("en-US")} car${n === 1 ? "" : "s"}`;
/** Both do nothing when the browser refuses storage: the board just starts fresh next time. */
const load = (key: string) => { try { return sessionStorage.getItem(key); } catch { return null; } };
const keep = (key: string, value: string) => { try { sessionStorage.setItem(key, value); } catch {} };
const never = () => () => {};

/** Makes a change that moves things above `el`, and keeps `el` where it was on the screen. */
function steady(el: HTMLElement, change: () => void) {
  const top = el.getBoundingClientRect().top;
  flushSync(change);
  const moved = el.getBoundingClientRect().top - top;
  if (moved) window.scrollBy({ top: moved, behavior: "instant" });
}

/** Reads the page again when he comes back to it. */
function useFreshOnReturn() {
  const router = useRouter();
  const last = useRef(0);
  useEffect(() => {
    const look = () => {
      if (document.visibilityState !== "visible" || Date.now() - last.current < REFRESH_MS) return;
      last.current = Date.now();
      router.refresh();
    };
    // Next keeps this page's state while he's on another one, and runs this again when he's back.
    if (last.current) look();
    else last.current = Date.now();
    document.addEventListener("visibilitychange", look);
    window.addEventListener("pageshow", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("pageshow", look);
    };
  }, [router]);
}

/** Keeps where he was on the page, and goes back there when the browser loaded the page afresh for Back or a reload. */
function useScrollKept(ready: boolean) {
  // Drawn by the server first: the page was loaded, not reached from another page of the site (Next restores those itself).
  const [loaded] = useState(!ready);
  const done = useRef(false);
  useEffect(() => {
    if (!ready || !loaded || done.current) return;
    done.current = true;
    const how = (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type;
    const y = Number(load(SCROLL_KEY));
    // The row he had open and "Show all" weren't in the page yet when the browser tried.
    if ((how === "back_forward" || how === "reload") && y > window.scrollY) window.scrollTo({ top: y, behavior: "instant" });
  }, [ready, loaded]);
  useEffect(() => {
    const save = () => keep(SCROLL_KEY, String(Math.round(window.scrollY)));
    window.addEventListener("pagehide", save);
    return () => window.removeEventListener("pagehide", save);
  }, []);
}

/**
 * "Have a look": under Best so far, the checked cars with a clean title on record at ordinary prices.
 * The server placed, ordered and worded every car (lib/searches/look-types); this lists them, and how they're listed,
 * filtered or opened changes nothing about them. `onWatch`: the server action that saves a watch. `start`: how the
 * board begins, before the tab's own memory of it.
 */
export function LookBoard({ view, onWatch, start = START }: { view: LookView; onWatch: OnWatch; start?: LookPrefs }) {
  const router = useRouter();
  const id = useId();
  const filterButton = useRef<HTMLButtonElement>(null);
  const minute = useMinute();
  const ready = useSyncExternalStore(never, () => true, () => false);
  const [restored, setRestored] = useState(false);
  const [prefs, setPrefs] = useState(start);
  const [list, setList] = useState(() => listOf(view, start.sort));
  const [picking, setPicking] = useState(false);
  const [said, setSaid] = useState("");
  useFreshOnReturn();
  useScrollKept(ready);
  useEffect(() => { if (restored) keep(KEY, JSON.stringify(prefs)); }, [restored, prefs]);

  // Both before anything is drawn, so he never sees the wrong list first.
  if (ready && !restored) {
    const p = readPrefs(load(KEY));
    setRestored(true);
    setPrefs(p);
    setList(listOf(view, p.sort));
  } else if (list.view !== view) {
    const next = refreshed(list, view, prefs);
    setList(next);
    setSaid(next.said);
  }

  const built = new Date(view.builtAt);
  const now = minute && minute > built ? minute : built;
  const { filters, sort } = prefs;
  const titled = filters.includes("titled");
  const main = entriesOf(list, filters, "main", now);
  const waiting = entriesOf(list, filters, "waiting", now);
  const n = carsIn(main);
  const shown = prefs.all ? main : firstOf(main, TOP_LOOK);
  const look = filters.length ? carsIn(entriesOf(list, [], "main", now)) : n;
  const allWaiting = filters.length ? carsIn(entriesOf(list, [], "waiting", now)) : carsIn(waiting);
  // A page left open or read offline for a long time: nothing on it is recent enough to list.
  const stale = n === 0 && main.length > 0 && main.every((e) => !e.row && e.gone.why === STALE);

  const lapsed = shown.filter((e) => !e.row && e.gone.why === STALE).length;

  const change = (c: Partial<LookPrefs>) => setPrefs((p) => ({ ...p, ...c }));
  /** His own choice, so the list is put in order again even with a row open. */
  const pick = (c: Partial<Pick<LookPrefs, "filters" | "sort">>) => {
    const p = { ...prefs, ...c };
    const l = listOf(view, p.sort);
    setPrefs(p);
    setList(l);
    setSaid(`${cars(carsIn(entriesOf(l, p.filters, "main", now)))} listed. Sorted by: ${SORT_TEXT[p.sort]}.`);
  };
  /** These buttons go away when pressed, so the keyboard's place moves to Filter. */
  const drop = (left: LookPrefs["filters"]) => {
    pick({ filters: left });
    filterButton.current?.focus();
  };

  const rows = (entries: Entry[], part: Part) =>
    entries.map((e) => (
      <li key={e.key} className="border-t border-border py-3 first:border-t-0">
        {e.row ? (
          <LookCar
            row={e.row}
            part={part}
            open={prefs.open === e.key}
            panel={`${id}-${e.key}`}
            delivered={sort === "delivered" && part === "main"}
            now={now}
            onToggle={(button) => steady(button, () => change({ open: prefs.open === e.key ? null : e.key }))}
            onWatch={onWatch}
          />
        ) : <LeftCar gone={e.gone} wasOpen={prefs.open === e.key} />}
      </li>
    ));
  const clear = <button type="button" className={`link ${TARGET} text-sm`} onClick={() => drop([])}>Clear filters</button>;
  const top = view.blockers[0];

  return (
    <section className="card" aria-labelledby="have-a-look">
      <h2 id="have-a-look" className="text-xl font-semibold">Have a look <span className="nums text-base font-normal text-muted">{cars(look)}</span></h2>
      <p role="status" className="sr-only">{said}{lapsed > 0 && ` ${cars(lapsed)} left the list: not confirmed lately.`}</p>

      {view.rows.length > 0 && (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <button ref={filterButton} type="button" aria-expanded={picking} aria-controls={`${id}-filters`} onClick={() => setPicking(!picking)} className="btn btn-secondary min-h-11 text-sm">
              Filter{filters.length > 0 && ` (${filters.length})`}
            </button>
            <label className="flex min-w-0 items-center gap-2">
              Sort
              <select className="field min-h-11 min-w-0" value={sort} onChange={(e) => pick({ sort: e.target.value as LookSort })}>
                {SORTS.filter((s) => s !== "delivered" || s === sort || view.rows.some((r) => r.sort.delivered != null)).map((s) => <option key={s} value={s}>{SORT_TEXT[s]}</option>)}
              </select>
            </label>
          </div>
          <fieldset id={`${id}-filters`} hidden={!picking} className="mt-2 text-[0.95rem]">
            <legend className="sr-only">Show only</legend>
            {FILTERS.map((f) => (
              <label key={f} className="flex min-h-11 items-center gap-3">
                <input type="checkbox" className="size-5 shrink-0 accent-accent" checked={filters.includes(f)} onChange={(e) => pick({ filters: FILTERS.filter((x) => (x === f ? e.target.checked : filters.includes(x))) })} />
                {FILTER_TEXT[f]}
              </label>
            ))}
          </fieldset>
          {filters.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <p className="nums text-muted">{cars(n)}{titled && " across every section"} match{n === 1 ? "es" : ""}:</p>
              {filters.map((f) => (
                <button key={f} type="button" className={`${TARGET} gap-1.5 text-left hover:underline`} onClick={() => drop(filters.filter((x) => x !== f))}>
                  <span className="sr-only">Remove filter: </span>{FILTER_TEXT[f]} <span aria-hidden="true">×</span>
                </button>
              ))}
              {n > 0 && clear}
            </div>
          )}
        </>
      )}

      {stale ? (
        <div className="mt-3">
          <p className="font-semibold">These cars haven&apos;t been confirmed lately.</p>
          <p className="mt-1 text-sm text-muted">That doesn&apos;t mean they sold.</p>
          <button type="button" className="btn btn-secondary mt-2 min-h-11 text-sm" onClick={() => router.refresh()}>Check again</button>
        </div>
      ) : (
        <>
          {n === 0 && (filters.length > 0 ? (
            <div className="mt-3"><p className="font-semibold">No cars match these filters.</p>{clear}</div>
          ) : (
            <div className="mt-3">
              <p className="font-semibold">No car is ready to look at yet.</p>
              <p className="nums mt-1 max-w-[70ch] text-sm text-muted">
                {top && `Most often: ${top.text} (${cars(top.n)}). `}{view.next && sentence(view.next)}
              </p>
              <Link href={HELD_HREF} prefetch={false} className={`link ${TARGET} text-sm`}>Why cars were held</Link>
            </div>
          ))}
          {main.length > 0 && <ol className="mt-3">{rows(shown, "main")}</ol>}
          {list.added > 0 && <p className="nums pb-2 text-sm text-muted">{list.added === 1 ? "1 new car was" : `${list.added} new cars were`} added at the end, so the car you&apos;re reading stayed put.</p>}
          {n > TOP_LOOK && (
            <button type="button" className="btn btn-secondary min-h-11 text-sm" onClick={(e) => { const all = !prefs.all; if (all) change({ all }); else steady(e.currentTarget, () => change({ all })); }}>
              {prefs.all ? `Show the first ${TOP_LOOK}` : `Show all ${n.toLocaleString("en-US")}`}
            </button>
          )}
        </>
      )}

      <div className="nums mt-5 border-b border-border text-[0.95rem]">
        {!titled && (waiting.length > 0 ? (
          <details className="border-t border-border" open={prefs.waiting} onToggle={(e) => { const open = e.currentTarget.open; if (open !== prefs.waiting) change({ waiting: open }); }}>
            <summary className={SUMMARY}>
              {SECTION_TEXT.waiting} <span className="font-normal text-muted">{filters.length ? `${carsIn(waiting)} of ${allWaiting}` : allWaiting}</span>
            </summary>
            <ol className="pb-2">{rows(waiting, "waiting")}</ol>
          </details>
        ) : <p className={`border-t border-border ${PAD}`}><span className="font-semibold">{SECTION_TEXT.waiting}</span> <span className="text-muted">{allWaiting ? `0 of ${allWaiting}` : "none"}</span></p>)}
        {(["investigating", "excluded"] as const).map((s) => (
          <p key={s} className="border-t border-border">
            {view.counts[s] > 0
              ? <Link href={`${HELD_HREF}#${s}`} prefetch={false} className={`block font-semibold hover:underline ${PAD}`}><span className="link">{SECTION_TEXT[s]}</span> <span className="font-normal text-muted">{view.counts[s].toLocaleString("en-US")}</span></Link>
              : <span className={`block font-semibold ${PAD}`}>{SECTION_TEXT[s]} <span className="font-normal text-muted">none</span></span>}
          </p>
        ))}
        {(view.blockers.length > 0 || view.saidClean > 0) && (
          <details className="border-t border-border">
            <summary className={SUMMARY}>Why so few matches?</summary>
            <div className="space-y-3 pb-3 [overflow-wrap:anywhere]">
              {(["missing", "failed", "ruled-out"] as const).map((k) => {
                const mine = view.blockers.filter((b) => b.kind === k);
                return mine.length > 0 && (
                  <div key={k}>
                    <p className="font-semibold">{KIND_TEXT[k]}</p>
                    <ul>{mine.map((b) => <li key={b.text}>{b.text}: {cars(b.n)}</li>)}</ul>
                  </div>
                );
              })}
              {view.blockers.length > 0 && <p className="text-sm text-muted">Each car is counted once, by its main reason.</p>}
              {view.saidClean > 0 && <p><Link href={`${HELD_HREF}#seller-says`} prefetch={false} className={`link ${TARGET}`}>{cars(view.saidClean)} {view.saidClean === 1 ? "has" : "have"} only the seller&apos;s word for a clean title</Link></p>}
              <Link href={HELD_HREF} prefetch={false} className={`link ${TARGET}`}>See these cars and their reasons</Link>
            </div>
          </details>
        )}
      </div>
    </section>
  );
}
