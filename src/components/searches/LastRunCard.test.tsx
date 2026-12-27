import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CollectorRun, RunPage } from "@/lib/searches/collector-run";
import { runView } from "@/lib/searches/run-view";
import { A1, E1, H1, H1_RECORD, obs } from "@/lib/searches/replay/fixtures";
import { apply, arrival, at, surfaces } from "@/lib/searches/replay/harness";
import { LastRunCard } from "./LastRunCard";

const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;|&apos;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const page = (where: string, read: number, error?: string): RunPage => ({ search: "A", searchId: 1, where, url: null, read, fit: 0, added: 0, ...(error ? { error } : {}) });
const card = (run: CollectorRun, view: ReturnType<typeof runView>, earlier: { ranAt: string; report: CollectorRun }[] = []) =>
  text(renderToStaticMarkup(<LastRunCard ranAt={run.at} ago="1 hour ago" run={run} view={view} earlier={earlier} market={null} strip={[]} />));

describe("the last run card says why the search looks empty (overnight brief AS-04)", () => {
  it("every page failed: 'Search incomplete' and the run before it, never a count of cars", () => {
    const run: CollectorRun = { at: at("09:00"), pages: [page("Facebook princeton", 0, "timed out"), page("Craigslist cnj", 0, "blocked")], fits: [], deals: 0 };
    const t = card(run, runView([], []), [{ ranAt: at("03:00"), report: { ...run, at: at("03:00") } }]);
    expect(t).toContain("Search incomplete: none of the 2 pages could be read, so this run says nothing about what's for sale.");
    expect(t).toContain("The run before it");
    expect(t).not.toMatch(/matched your filters|different cars? checked/);
  });

  it("a run that read cars: one outcome per car under the summary, and cards, listings and cars apart", () => {
    const st = apply(arrival([obs(E1), obs(H1), H1_RECORD]));
    const view = surfaces(st, { now: new Date(at("09:00")) }).view;
    const run: CollectorRun = { at: at("09:00"), pages: [page("Web cars.com", 30), page("Web autotrader", 0, "bot check")], fits: st.fits, deals: 0 };
    const t = card(run, view);
    expect(t).toContain("2 different cars matched your filters, none of them on Best so far.");
    expect(t).toContain("2 different cars checked. 0 fit. 1 page of 2 couldn't be read.");
    expect(t).toContain("2 outside your limits or with a serious finding");
    expect(t).toContain("0 need something first");
    expect(t).toContain("30 listing cards read on 2 pages (1 couldn't be read); 2 listings fit, which are 2 different cars.");
    expect(t).not.toContain("Search incomplete");
  });

  it("names no car, links none and calls none a deal, whatever the run found; the rest is one link away", () => {
    const st = apply(arrival([obs(A1), obs(E1), obs(H1), H1_RECORD]));
    const held = surfaces(st, { now: new Date(at("09:00")) }).view;
    // The same run with no deep check kept: a car that passed the free checks is held, not picked.
    const view = runView(st.fits, [...held.worth, ...held.left.flatMap((g) => g.cars)].map((c) => c.r!));
    expect(view.worth).toHaveLength(1);
    const run: CollectorRun = { at: at("09:00"), pages: [page("Web cars.com", 30)], fits: st.fits, deals: 0 };
    const html = renderToStaticMarkup(<LastRunCard ranAt={run.at} ago="1 hour ago" run={run} view={view} earlier={[]} market={null} strip={[]} />);
    expect(text(html)).not.toMatch(/Camry|\$1\d,\d{3}|worth a look|strong|good deal|great deal|recommend/i);
    for (const f of st.fits) expect(html).not.toContain(f.url);
    expect(html).not.toMatch(/text-good|bg-good/);
    expect(html).toContain('href="/searches/held#run-found"');
  });
});
