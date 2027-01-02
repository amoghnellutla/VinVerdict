"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { sentence } from "@/lib/profile/facts";
import { carsIn, entriesOf, FILTER_TEXT, FILTERS, firstOf, listOf, PART_TEXT, PARTS, readPrefs, refreshed, SECTION_TEXT, SORT_TEXT, SORTS, START, STALE, writePrefs, type Entry, type LookPrefs, type LookSort, type Part } from "@/lib/searches/look-state";
import { MORE, TOP_LOOK, TOP_PENDING, type LookView } from "@/lib/searches/look-types";
import { ExternalLink } from "@/components/ExternalLink";
import { HELD_HREF } from "./BestBoard";
import { LeftCar, LookCar, TARGET, type OnWatch } from "./LookCar";
import { useMinute } from "./useMinute";

const KEY = "vv-look";
const NATION_KEY = "vv-look-nation";
const NATION = "nationwide-reliable";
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

export type Whole = { own: LookView; nation: LookView | null };

/**
 * "Have a look": under Best so far, the verified cars at fair prices, lower miles first. When there are none it leads with
 * the few whose history is most worth his five minutes, and never lets those read as endorsed: "History unconfirmed" is on
 * every one. The server placed, ordered and worded every car (lib/searches/look-types); this lists them, and how they're
 * listed, filtered or opened changes nothing about them. `onWatch`: the server action that saves a watch. `start`: how the
 * board begins, before the tab's own memory of it. `nation`: the cars only his nationwide search of reliable cars found, in
 * a part of their own inside this one (the owner, 2027-01-02), with the same lists, filters and rules. `rest`: both parts whole, when
 * `view` and `nation` are only the first cars of each list (lib/searches/look-state `firstRows`).
 */
export function LookBoard({ view: first, nation: firstNation = null, onWatch, start = START, rest = null }: { view: LookView; nation?: LookView | null; onWatch: OnWatch; start?: LookPrefs; rest?: Promise<Whole> | null }) {
  const ready = useSyncExternalStore(never, () => true, () => false);
  const [whole, setWhole] = useState<Whole | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let on = true;
    rest?.then((w) => { if (on) { setWhole(w); setFailed(false); } }, () => { if (on) setFailed(true); });
    return () => { on = false; };
  }, [rest]);
  // Read again under him: the whole list he had stays until the new one is whole too, so no car seems to have left.
  const { own: view, nation } = rest && whole ? whole : { own: first, nation: firstNation };
  useFreshOnReturn();
  useScrollKept(ready && (!rest || !!whole || failed));
  return (
    <section className="card" aria-labelledby="have-a-look">
      {failed && !whole && <p role="status" className="mb-3 text-sm text-warn">Only the first cars of each list loaded. Reload to see every one.</p>}
      <Lists view={view} onWatch={onWatch} start={start} ready={ready} nation={nation ? listedIn(nation) : null} />
      {nation && (
        <section id={NATION} aria-labelledby={`${NATION}-title`} className="mt-8 scroll-mt-20 border-t-2 border-border pt-5">
          <Lists view={nation} onWatch={onWatch} start={start} ready={ready} nested />
        </section>
      )}
    </section>
  );
}

/** The cars a part lists, whatever list they're in. */
const listedIn = (v: LookView) => (v.sizes ? Object.values(v.sizes).reduce<number>((a, n) => a + (n ?? 0), 0) : v.rows.length);

/** One part's lists: his own searches' cars, or (`nested`) the nationwide ones. `nation`: how many cars that part lists, for the link to it. */
function Lists({ view, onWatch, start, ready, nested = false, nation = null }: { view: LookView; onWatch: OnWatch; start: LookPrefs; ready: boolean; nested?: boolean; nation?: number | null }) {
  const router = useRouter();
  const key = nested ? NATION_KEY : KEY;
  const Sub = nested ? "h4" : "h3";
  const id = useId();
  const filterButton = useRef<HTMLButtonElement>(null);
  const minute = useMinute();
  const [restored, setRestored] = useState(false);
  const [prefs, setPrefs] = useState(start);
  const [list, setList] = useState(() => listOf(view, start.sort));
  const [picking, setPicking] = useState(false);
  const [said, setSaid] = useState("");
  useEffect(() => { if (restored) keep(key, writePrefs(prefs)); }, [restored, prefs, key]);

  // Both before anything is drawn, so he never sees the wrong list first.
  if (ready && !restored) {
    const p = readPrefs(load(key));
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
  const [more, setMore] = useState<Partial<Record<Part, number>>>({});
  const main = entriesOf(list, filters, "main", now);
  const n = carsIn(main);
  const shown = prefs.all ? main : firstOf(main, TOP_LOOK);
  /** The cars of a list: while only its first ones are here, as many as the server counted. */
  const sizeOf = (p: Part, entries: Entry[]) => (view.sizes && !filters.length ? view.sizes[p] ?? 0 : carsIn(entries));
  const every = (...ps: Part[]) => ps.reduce((a, p) => a + (view.sizes ? view.sizes[p] ?? 0 : carsIn(entriesOf(list, [], p, now))), 0);
  const all = listedIn(view);
  const look = every("main");
  const pending = entriesOf(list, filters, "pending", now);
  const first = entriesOf(list, filters, "first", now);
  // With nothing verified, the cars nearest to it are in sight without a tap.
  const near = n === 0 ? firstOf(pending, TOP_PENDING) : [];
  // A page left open or read offline for a long time: nothing on it is recent enough to list.
  const stale = n === 0 && main.length > 0 && main.every((e) => !e.row && e.gone.why === STALE);

  const lapsed = shown.filter((e) => !e.row && e.gone.why === STALE).length;
  const listed = view.groups.pending + view.groups.unconfirmed;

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
            nested={nested}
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
  const matching = PARTS.reduce((a, p) => a + carsIn(entriesOf(list, filters, p, now)), 0);
  const clear = <button type="button" className={`link ${TARGET} text-sm`} onClick={() => drop([])}>Clear filters</button>;
  const numbers = (ps: readonly Part[], on: number) => (filters.length ? `${on.toLocaleString("en-US")} of ${every(...ps).toLocaleString("en-US")}` : on ? on.toLocaleString("en-US") : "none");
  /** The first of a long list, and a button for the next ones: never every car at once. */
  const some = (entries: Entry[], part: Part, skip = 0) => {
    const limit = more[part] ?? MORE;
    const on = firstOf(entries, limit);
    const rest = sizeOf(part, entries) - carsIn(on);
    return (
      <>
        <ol className="pb-2">{rows(on.slice(skip), part)}</ol>
        {rest > 0 && (
          <button type="button" className="btn btn-secondary mb-3 min-h-11 text-sm" onClick={() => setMore({ ...more, [part]: limit + MORE })}>
            Show {Math.min(rest, MORE)} more <span className="font-normal text-muted">({rest.toLocaleString("en-US")} not shown)</span>
          </button>
        )}
      </>
    );
  };
  /** One list behind a tap, with its count in sight. `inside`: what goes under its cars. `of`: every list its count covers, when that's more than its own. */
  const drawer = (part: Part, o: { entries?: Entry[]; skip?: number; of?: readonly Part[]; note?: string | null; inside?: React.ReactNode } = {}) => {
    const entries = o.entries ?? entriesOf(list, filters, part, now);
    const of = o.of ?? [part];
    const on = of.reduce((a, p) => a + sizeOf(p, p === part ? entries : entriesOf(list, filters, p, now)), 0);
    const title = <><span className="font-semibold">{PART_TEXT[part]}</span> <span className="font-normal text-muted">{numbers(of, on)}{on > 0 && o.note && ` · ${o.note}`}</span></>;
    if ((!on && !entries.length) || (o.skip && entries.length <= o.skip && !o.inside)) return <p key={part} className={`border-t border-border ${PAD}`}>{title}</p>;
    return (
      <details key={part} className="border-t border-border" open={prefs.shown.includes(part)} onToggle={(e) => {
        const open = e.currentTarget.open;
        if (e.target === e.currentTarget && open !== prefs.shown.includes(part)) change({ shown: open ? [...prefs.shown, part] : prefs.shown.filter((x) => x !== part) });
      }}>
        <summary className={SUMMARY}>{title}</summary>
        {some(entries, part, o.skip)}
        {o.inside}
      </details>
    );
  };
  const worn = `${view.highMiles.toLocaleString("en-US")} miles or more`;
  const unconfirmed = entriesOf(list, filters, "unconfirmed", now);
  const open = ["first", "unconfirmed", "unpriced", "noprice", "worn"] as const;
  const apart = (["unpriced", "noprice", "worn"] as const).filter((p) => entriesOf(list, filters, p, now).length > 0);
  const checks = [view.groups.checked && `${view.groups.checked} checked`, view.groups.queued && `${view.groups.queued} queued`, view.groups.needed && `${view.groups.needed} not checked yet`].filter(Boolean).join(", ");

  return (
    <>
      {nested ? (
        <>
          <h3 id={`${NATION}-title`} className="text-lg font-semibold">Nationwide: best reliable cars <span className="nums text-base font-normal text-muted">{cars(all)}</span></h3>
          <p className="mt-1 max-w-[70ch] text-sm text-muted">Only the models and years on your reliable list, 30 MPG or better, from anywhere in the country.</p>
        </>
      ) : <h2 id="have-a-look" className="text-xl font-semibold">Have a look {look > 0 && <span className="nums text-base font-normal text-muted">{cars(look)}</span>}</h2>}
      {nation != null && <p className="text-sm"><a href={`#${NATION}`} className={`link ${TARGET}`}>Nationwide: best reliable cars ({nation.toLocaleString("en-US")})</a></p>}
      <p role="status" className="sr-only">{said}{lapsed > 0 && ` ${cars(lapsed)} left the list: not confirmed lately.`}</p>

      {look === 0 && !stale && (
        <div className="mt-2">
          <p className="font-semibold">{every("high") > 0 ? "No lower-mileage matches yet." : "No verified lower-mileage matches yet."}</p>
          <p className="nums mt-1 max-w-[70ch] text-sm text-muted">
            {view.records.length === 0 ? "No car found has a dated report that says no accidents were reported, so none is called verified." : `${cars(view.records.length)} found ${view.records.length === 1 ? "has" : "have"} a dated report with no accidents. Where each one is: under “All no-accident records” below.`}
            {view.next && ` ${sentence(view.next)}`}
          </p>
        </div>
      )}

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
              <p className="nums text-muted">{view.sizes ? "Loading every car:" : matching === 0 ? `No cars match. ${cars(all)} hidden by:` : `${cars(matching)} of ${all.toLocaleString("en-US")} match${matching === 1 ? "es" : ""}:`}</p>
              {filters.map((f) => (
                <button key={f} type="button" className={`${TARGET} gap-1.5 text-left hover:underline`} onClick={() => drop(filters.filter((x) => x !== f))}>
                  <span className="sr-only">Remove filter: </span>{FILTER_TEXT[f]} <span aria-hidden="true">×</span>
                </button>
              ))}
              {clear}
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
          {main.length > 0 && <ol className="mt-3">{rows(shown, "main")}</ol>}
          {list.added > 0 && <p className="nums pb-2 text-sm text-muted">{list.added === 1 ? "1 new car was" : `${list.added} new cars were`} added at the end, so the car you&apos;re reading stayed put.</p>}
          {n > TOP_LOOK && (
            <button type="button" className="btn btn-secondary min-h-11 text-sm" onClick={(e) => { const all = !prefs.all; if (all) change({ all }); else steady(e.currentTarget, () => change({ all })); }}>
              {prefs.all ? `Show the first ${TOP_LOOK}` : `Show all (${sizeOf("main", main).toLocaleString("en-US")})`}
            </button>
          )}
          {near.length > 0 && (
            <div className="mt-5">
              <Sub className="text-lg font-semibold">{PART_TEXT.pending.replace(" ·", "\u00a0·")}</Sub>
              <p className="mt-1 max-w-[70ch] text-sm text-muted">Not verified yet: what each one still needs is in amber.</p>
              <ol className="mt-1">{rows(near, "pending")}</ol>
            </div>
          )}
          {first.length > 0 && (
            <div className="mt-5">
              <Sub className="text-lg font-semibold">{PART_TEXT.first}</Sub>
              <p className="mt-1 max-w-[70ch] text-sm text-muted">Nobody has confirmed their history, so these aren&apos;t recommendations. They&apos;re the ones most worth five minutes: open the history report, add it here, and the car moves by itself.</p>
              <ol className="mt-1">{rows(first, "first")}</ol>
            </div>
          )}
        </>
      )}

      <div className="nums mt-5 border-b border-border text-[0.95rem]">
        {entriesOf(list, filters, "high", now).length > 0 && drawer("high", { note: worn })}
        {drawer("pending", {
          entries: pending, skip: near.length, of: ["pending", "pendingHigh"], note: near.length ? `${Math.min(carsIn(pending), TOP_PENDING)} above` : null,
          inside: entriesOf(list, filters, "pendingHigh", now).length > 0 && <div className="mb-3 border-b border-border pl-3">{drawer("pendingHigh", { note: worn })}</div>,
        })}
        {drawer("unconfirmed", {
          entries: unconfirmed, of: open, note: [carsIn(first) > 0 && `${carsIn(first)} above`, checks].filter(Boolean).join(" · "),
          inside: (
            <>
              {apart.length > 0 && <div className="mb-3 border-b border-border pl-3">{apart.map((p) => drawer(p, { note: p === "worn" ? worn : p === "noprice" ? "the ad's number is too low to be the price: ask for the full cash price" : "too few cars like them" }))}</div>}
              {view.groups.risky > 0 && !filters.length && <p className="max-w-[70ch] pb-3 text-sm text-muted">{cars(view.groups.risky)} more {view.groups.risky === 1 ? "costs" : "cost"} so much less than others like {view.groups.risky === 1 ? "it" : "them"} that the title comes first. <Link href={`${HELD_HREF}#checking-title`} prefetch={false} className="link">See {view.groups.risky === 1 ? "it" : "them"}</Link></p>}
            </>
          ),
        })}
        {drawer("waiting")}
        {view.records.length === 0 ? <p className={`border-t border-border ${PAD}`}><span className="font-semibold">All no-accident records</span> <span className="text-muted">none</span></p> : (
          <details className="border-t border-border">
            <summary className={SUMMARY}>All no-accident records <span className="font-normal text-muted">{view.records.length.toLocaleString("en-US")}</span></summary>
            <p className="max-w-[70ch] text-sm text-muted">Every car whose dated report says no accidents were reported, and where it is now. An excluded one isn&apos;t a recommendation.</p>
            <ul className="divide-y divide-border pb-2">
              {view.records.map((r) => (
                <li key={r.key} className="py-2.5 [overflow-wrap:anywhere]">
                  <p><span className="font-semibold">{r.name}</span> <span className="text-muted">{r.miles} · {r.total}</span></p>
                  <p><span className={r.section === "excluded" ? "text-bad" : ""}>{r.where}</span>: {sentence(r.why)}</p>
                  <p className="text-sm text-muted">{sentence(r.record)}</p>
                  <p className="flex flex-wrap gap-x-6"><ExternalLink href={r.url} className={`link ${TARGET}`}><span>Open listing on {r.site}<span className="sr-only">: {r.name}</span></span></ExternalLink><Link href={r.report} prefetch={false} className={`link ${TARGET}`}><span>Full report<span className="sr-only">: {r.name}</span></span></Link></p>
                </li>
              ))}
            </ul>
          </details>
        )}
        {(["investigating", "excluded"] as const).map((s) => (
          <p key={s} className="border-t border-border">
            {view.counts[s] > 0
              ? <Link href={`${HELD_HREF}#${s}`} prefetch={false} className={`block font-semibold hover:underline ${PAD}`}><span className="link">{SECTION_TEXT[s]}</span> <span className="font-normal text-muted">{view.counts[s].toLocaleString("en-US")}{s === "investigating" && listed > 0 && ` · ${listed.toLocaleString("en-US")} of them listed above`}{s === "investigating" && view.groups.apart > 0 && ` · ${view.groups.apart} with records that disagree`}</span></Link>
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
              {view.blockers.length > 0 && <p className="text-sm text-muted">{cars(Object.values(view.counts).reduce((a, b) => a + b, 0))} found. Each is counted once, by its main reason.</p>}
              {view.saidClean > 0 && <p><Link href={`${HELD_HREF}#seller-says`} prefetch={false} className={`link ${TARGET}`}>{cars(view.saidClean)} {view.saidClean === 1 ? "has" : "have"} only the seller&apos;s word for a clean title</Link></p>}
              <Link href={HELD_HREF} prefetch={false} className={`link ${TARGET}`}>See these cars and their reasons</Link>
            </div>
          </details>
        )}
      </div>
    </>
  );
}
