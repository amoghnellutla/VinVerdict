import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { OwnerHub } from "@/components/cars/OwnerHub";
import { AttachReport } from "@/components/reports/AttachReport";
import { CarReportView } from "@/components/reports/CarReportView";
import { DeepSection } from "@/components/reports/DeepSection";
import { OfferReportView } from "@/components/reports/OfferReportView";
import { PrintOnOpen } from "@/components/reports/PrintOnOpen";
import { njAssumed } from "@/lib/costs/nj";
import { outTheDoor } from "@/lib/costs/outTheDoor";
import { zipToState } from "@/lib/geo/zip";
import { decideFor } from "@/lib/profile/decide";
import { policyFor } from "@/lib/profile/policy";
import { offerReport } from "@/lib/profile/report";
import { rowFor } from "@/lib/profile/view";
import { carReport } from "@/lib/searches/car-report";
import { deepLookup } from "@/lib/searches/deep-lookup";
import { POLICY, twinsByVin } from "@/lib/searches/eligibility";
import { holdsUntil } from "@/lib/searches/until";
import { listingKey } from "@/lib/searches/run-view";
import { deepAt, optionsOf } from "@/lib/searches/car-options";
import { listSearches } from "@/lib/searches/store";
import { deepAnswers, reviewActive, rulesOnce } from "../../searches/board-data";
import { RANK, statusWords } from "@/lib/searches/look";
import { placeOf } from "@/lib/searches/place";
import { loadProfile, LOOK_ON } from "../../searches/load";
import { keptReports } from "../kept";

export const metadata: Metadata = { title: "Car report" };

/** A VIN as typed in the link: 17 letters and digits, never I, O or Q. */
const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;

export default function CarReportPage(props: PageProps<"/reports/car">) {
  return (
    <>
      <div className="print-hidden">
        <OwnerHub active="/reports" description="One car's full report: the decision, its value, mileage and condition, history, auction trail, real budget and what to ask the seller." />
      </div>
      <Suspense fallback={<p className="text-muted">Building the report…</p>}>
        <Report searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

async function Report({ searchParams }: { searchParams: PageProps<"/reports/car">["searchParams"] }) {
  // Request-time only: reads his saved searches and the clock.
  await connection();
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v.trim() : "");
  const vin = one(sp.vin).toUpperCase();
  const u = one(sp.u).slice(0, 2_000);
  const print = one(sp.print) === "quick" ? "quick" : one(sp.print) === "full" ? "full" : null;
  if (vin && !VIN.test(vin)) return <p className="text-bad">That isn&apos;t a VIN (17 letters and digits). Open the report from Auto search.</p>;
  if (!vin && !/^https?:\/\//.test(u)) return <p>Open a car&apos;s report from <Link href="/searches" className="link">Auto search</Link>.</p>;
  const s = await listSearches();
  if (!s.ok) return <p className="text-bad">Couldn&apos;t load your searches just now. Reload to try again.</p>;
  const [items, deep, mine] = await Promise.all([reviewActive(s.value), deepAnswers(), rulesOnce()]);
  const all = items.flatMap((i) => i.reviewed.map((r) => ({ i, r })));
  const key = u ? listingKey(u) : null;
  // In two overlapping searches (or on two sites) it has a row in each: the report is about the row the board goes by,
  // the best its rules allow, not the first one read (2026-12-26: a pick's report said "outside your search").
  const asked = (r: (typeof all)[number]["r"]) => (vin ? (r.vin ?? r.car.vin ?? "").toUpperCase() === vin : listingKey(r.url) === key || r.alsoOn.some((a) => listingKey(a.url) === key));
  const hits = all.filter(({ r }) => asked(r));
  // While the nationwide rules are on, the report says what their board says about this car, from the same row.
  const profile = await loadProfile(s.value);
  const policy = profile?.input.policy ?? policyFor(s.value);
  const own = profile ? rowFor(profile.input, asked) : null;
  const now = new Date();
  const rules = mine?.rules ? { noAccidents: mine.rules.noAccidents, cleanTitle: mine.rules.cleanTitle } : null;
  const deepOf = deepLookup(deep.values());
  const twinsMap = twinsByVin(items);
  const twinsOf = (r: (typeof all)[number]["r"]) => twinsMap.get((r.vin ?? r.car.vin ?? "").toUpperCase()) ?? [];
  // `at`: its part of the board, by the same rule as the board's own (lib/searches/place).
  const decided = hits.map((h) => {
    const d = decideFor(policy, h.r, { rules, twins: twinsOf(h.r), deep: deepOf(h.r), now });
    return { ...h, d, at: placeOf({ r: h.r, decision: d, deep: deepOf(h.r), others: twinsOf(h.r) }, now) };
  });
  const hit = decided.find((h) => own && h.r.url === own.x.r.url) ?? decided.find((h) => h.d.outcome === "best") ?? [...decided].sort((a, b) => RANK[a.at.section] - RANK[b.at.section] || a.r.price - b.r.price).find((h) => !h.r.car.miss && !h.r.gone) ?? decided[0];
  // The full buyer's report, linked only when the Deep checks page really has it.
  const { reports } = await keptReports();
  const fullOf = (urls: string[], v: string) => {
    const keys = urls.map(listingKey);
    const x = reports.find((x) => keys.includes(listingKey(x.report.url)) || (!!v && x.report.vin?.toUpperCase() === v));
    return x ? { href: `/reports#${x.anchor}`, at: x.at } : null;
  };
  if (!hit) {
    // A car shared from the phone, or from a search since removed: its deep check is still here when one is kept.
    const shared = u ? deepAt(deep, [u]) ?? null : null;
    const full = fullOf(u ? [u] : [], vin);
    return (
      <div className="max-w-3xl">
        <p>This car isn&apos;t among the cars your active searches have found. <Link href="/searches" className="link">Back to Auto search</Link>.</p>
        {shared && <h1 className="mt-4 text-2xl font-semibold">{shared.name}</h1>}
        {(shared || full) && <DeepSection d={shared} asking={shared?.price ?? 0} now={now} full={full} held="It's not among the cars your active searches have found, so its other checks aren't known" />}
      </div>
    );
  }
  const { i, r } = hit;
  const id = (r.vin ?? r.car.vin ?? "").toUpperCase();
  const twins = twinsOf(r);
  const d = deepOf(r);
  const decision = own?.x.decision ?? hit.d;
  // This listing's own deep check, else the one on another listing of the same VIN.
  const twinDeep = d ? null : deepAt(deep, [...twins.flatMap((t) => [t.url, ...t.alsoOn.map((a) => a.url)]), ...(u ? [u] : [])]) ?? null;
  const full = fullOf([r.url, ...r.alsoOn.map((a) => a.url)], id);
  const options = optionsOf(r, deep, now);
  const deepLink = options.deepLink ? { ...options.deepLink, href: "#deep" } : twinDeep || full ? { href: "#deep", note: twinDeep ? "another listing of this VIN" : "earlier check" } : null;
  const state = i.zip ? zipToState(i.zip) : null;
  const otd = state && r.car.year ? { state, ...outTheDoor({ state, price: r.price, docFee: r.car.fee?.amount ?? 0, seller: r.car.seller === "private" ? "private" : "dealer", modelYear: r.car.year, inspection: 0, nj: { weightClass: "light", financed: false } }), assumed: state === "NJ" ? njAssumed({ modelYear: r.car.year, weightClass: "light", financed: false }) : null } : null;
  // How long a "best" answer holds on a page left open (components/searches/WhileCurrent).
  const until = decision.outcome === "best" ? holdsUntil(now, (at) => decideFor(policy, r, { rules, twins, deep: d, now: at }).outcome === "best", POLICY.offerHours) : null;
  const rep = carReport({ r, decision, twins, comps: i.reviewed, otd });
  // His pastes on any listing of this car, each with the row it's saved on, so one saved by mistake can come off.
  const rows = [r, ...(r.merged ?? []), ...twins].filter((x, k, a) => a.findIndex((y) => y.id === x.id) === k);
  const pastes = rows.flatMap((x) => (x.track?.reports ?? []).map((a) => ({ id: x.id, at: a.at, label: a.label })));
  const self = vin ? `/reports/car?vin=${encodeURIComponent(vin)}` : `/reports/car?u=${encodeURIComponent(u)}`;
  return (
    <article className={`car-report max-w-3xl ${print === "quick" ? "report-quick" : ""}`}>
      {print && <PrintOnOpen mode={print} />}
      {LOOK_ON && decision.outcome !== "best" && <p className="mb-3 max-w-[70ch] text-sm"><strong>On your board:</strong> {statusWords(placeOf({ r: own?.x.r ?? r, decision, deep: d, others: twins }, now))}</p>}
      {own ? (
        <OfferReportView rep={offerReport({ r: own.x.r, row: own.row, money: own.money, at: now, gaps: profile!.board.gaps })} attach={<AttachReport id={r.id} saved={pastes} />} listing={{ ...options, url: r.url, deepLink }} />
      ) : (
        <CarReportView rep={rep} until={until} attach={<AttachReport id={r.id} saved={pastes} />} listing={{ ...options, url: r.url, deepLink }} />
      )}
      <DeepSection d={d ?? twinDeep} asking={r.price} miles={r.car.miles} now={now} state={d ? decision.deep : undefined} twin={!!twinDeep} full={full} held={decision.outcome === "best" ? null : decision.reason} />
      <div className="mt-6 flex flex-wrap gap-2 print-hidden">
        <Link href={`${self}&print=quick`} className="btn btn-secondary">Print or save the quick PDF (2 pages)</Link>
        <Link href={`${self}&print=full`} className="btn btn-secondary">Print or save the full PDF</Link>
        <Link href="/searches" className="btn btn-secondary">Back to Auto search</Link>
      </div>
    </article>
  );
}
