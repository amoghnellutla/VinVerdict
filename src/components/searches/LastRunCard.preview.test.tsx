import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CollectorRun } from "@/lib/searches/collector-run";
import { oneLimitPreview } from "@/lib/searches/match";
import { E1, obs } from "@/lib/searches/replay/fixtures";
import { apply, arrival, at, SEARCHES, surfaces } from "@/lib/searches/replay/harness";
import type { ChipGroup } from "./RunControls";

// The chips open on a tap (client state): here every group's cars are listed, with what the card gave each one.
vi.mock("./RunControls", () => ({
  LeftChips: ({ groups }: { groups: ChipGroup[] }) => <ul>{groups.flatMap((g) => g.cars.map((c) => <li key={c.key}>{`${g.reason}: ${c.why}`}</li>))}</ul>,
  NotInterested: () => null,
}));
const { LastRunCard } = await import("./LastRunCard");

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("Why didn't this match? on the last run card (overnight brief AS-04)", () => {
  const st = apply(arrival([obs(E1)]));
  const view = surfaces(st, { now: new Date(at("09:00")) }).view;
  const run: CollectorRun = { at: at("09:00"), pages: [{ search: "A", searchId: 1, where: "Web cars.com", url: null, read: 10, fit: 0, added: 0 }], fits: st.fits, deals: 0 };
  const card = (previews?: Map<string, string>) =>
    text(renderToStaticMarkup(<LastRunCard ranAt={run.at} ago="1 hour ago" run={run} view={view} checks={new Map()} messages={new Map()} earlier={[]} market={null} gens={new Map()} strip={[]} deep={new Map()} previews={previews} />));

  it("a just-outside car says the one limit that would let it in, as a preview", () => {
    // E1: 120,001 miles in a search of at most 120,000.
    const r = view.left.find((g) => g.reason === "outside")!.cars[0].r!;
    const p = oneLimitPreview({ ...r.car, price: r.price }, SEARCHES.A, new Date(at("09:00")))!;
    expect(card(new Map([[r.url, p.text]]))).toContain(`outside: Just outside your search: over your miles. VIN ${r.vin ?? r.car.vin}. Would fit with at most 121,000 miles (yours: 120,000 miles). A preview only: your search isn't changed.`);
    // Negative control: no preview given, none said.
    expect(card()).not.toContain("Would fit with");
  });
});
