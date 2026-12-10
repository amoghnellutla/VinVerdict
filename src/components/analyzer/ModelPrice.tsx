"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { modelPriceAction } from "@/app/actions/searches";
import { usd } from "@/lib/format";
import type { ModelVerdict } from "@/lib/searches/price-model";

type Props = {
  make: string; model: string; hybrid: boolean | null; year: number; miles: number; trim: string | null;
  state: string | null; seller: "dealer" | "private" | null; price: number; fee: number; feeKnown: boolean;
  /** The page's one price answer (lib/value/answer.ts), when there is one: the model is a second opinion beside it. */
  answer?: { likely: number; basis: "price-check" | "similar-cars" } | null;
};

/**
 * The owner's own price model on any car he checks: trained on every listing his Auto searches have found for this
 * make and model (no lookups, no quota), shown before anything is spent. Says "under" or "over" only when the gap is
 * bigger than the model's tested error. Nothing shows when there's no usable model for this car.
 */
export function ModelPrice(p: Props) {
  const cost = p.price + p.fee;
  const key = `${p.make}|${p.model}|${p.hybrid}|${p.year}|${p.miles}|${p.trim}|${p.state}|${p.seller}|${cost}`;
  const [got, setGot] = useState<{ key: string; v: ModelVerdict | null } | null>(null);
  useEffect(() => {
    let live = true;
    modelPriceAction({ make: p.make, model: p.model, hybrid: p.hybrid === true, year: p.year, miles: p.miles, trim: p.trim, state: p.state, seller: p.seller, cost })
      .then((v) => live && setGot({ key, v }))
      .catch(() => live && setGot({ key, v: null }));
    return () => {
      live = false;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const v = got?.key === key ? got.v : null;
  if (!v) return null;
  const name = `${p.model}${p.hybrid ? " Hybrid" : ""}`;
  const learned = (
    <p className="mt-1 text-sm text-muted">
      Learned from {v.n.toLocaleString("en-US")} {name} listings your <Link href="/searches" className="link">Auto searches</Link> found (age, miles, trim, region, seller), tested error ±{v.errorPct}% on listings it didn&apos;t see. Free: no lookups used.
    </p>
  );
  if (v.verdict === "outside" || v.typical == null) {
    return (
      <div className="card mt-4 text-[0.95rem]">
        <p><strong>Your price model:</strong> can&apos;t price this car: {v.outside}. A number from it would be a guess, so it isn&apos;t shown.</p>
        {learned}
      </div>
    );
  }
  const gap = Math.abs(v.typical - cost);
  // Its typical cost against the page's answer (both price plus this car's fee).
  const vsAnswer = p.answer ? (v.typical - (p.answer.likely + p.fee)) / (p.answer.likely + p.fee) : null;
  return (
    <div className="card mt-4 text-[0.95rem]">
      <p className="nums">
        <strong>Your price model:</strong> a typical {p.year} {name} like this one costs about <strong>{usd(v.typical)}</strong> (price plus dealer fee).{" "}
        {v.verdict === "about" ? (
          <>This one, at {usd(cost)}{p.feeKnown ? "" : " before its dealer fee"}, is about typical: within the model&apos;s ±{v.errorPct}%.</>
        ) : v.verdict === "under" ? (
          <span className="text-good">This one is {usd(gap)} under ({Math.abs(v.gapPct ?? 0)}%){p.feeKnown ? "" : ", before its dealer fee"}: good if its history checks out (far under typical can also mean damage or bait).</span>
        ) : (
          <span className="text-warn">This one is {usd(gap)} over ({Math.abs(v.gapPct ?? 0)}%){p.feeKnown ? "" : ", even before its dealer fee"}: room to negotiate.</span>
        )}
      </p>
      {p.answer && vsAnswer != null && Math.abs(vsAnswer) * 100 > v.errorPct && (
        <p className="nums mt-1 text-sm font-semibold text-warn">
          That&apos;s {Math.round(Math.abs(vsAnswer) * 100)}% {vsAnswer > 0 ? "above" : "below"} this page&apos;s price answer ({usd(p.answer.likely + p.fee)} with the fee, from {p.answer.basis === "price-check" ? "the VIN price check" : "the similar cars for sale"}), which is the one to go by: the model only knows asking prices your searches saw.
        </p>
      )}
      {learned}
    </div>
  );
}
