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
 * bigger than the model's tested error. Nothing shows when there's no usable model for this car. Like for like: its
 * price plus fee against typical price plus fee, or, when its fee isn't known, asking against asking.
 */
export function ModelPrice(p: Props) {
  const fee = p.feeKnown ? p.fee : null;
  const key = `${p.make}|${p.model}|${p.hybrid}|${p.year}|${p.miles}|${p.trim}|${p.state}|${p.seller}|${p.price}|${fee}`;
  const [got, setGot] = useState<{ key: string; v: ModelVerdict | null } | null>(null);
  useEffect(() => {
    let live = true;
    modelPriceAction({ make: p.make, model: p.model, hybrid: p.hybrid === true, year: p.year, miles: p.miles, trim: p.trim, state: p.state, seller: p.seller, price: p.price, fee })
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
  // The same money on both sides (the verdict says which): price plus fee, or asking price when its fee isn't known.
  const mine = v.withFee ? p.price + p.fee : p.price;
  const gap = Math.abs(v.typical - mine);
  const answer = p.answer ? (v.withFee ? p.answer.likely + p.fee : p.answer.likely) : null;
  const vsAnswer = answer ? (v.typical - answer) / answer : null;
  return (
    <div className="card mt-4 text-[0.95rem]">
      <p className="nums">
        <strong>Your price model:</strong>{" "}
        {v.withFee ? (
          <>a typical {p.year} {name} like this one costs about <strong>{usd(v.typical)}</strong> (price plus dealer fee).</>
        ) : (
          <>a typical {p.year} {name} like this one asks about <strong>{usd(v.typical)}</strong>. This one&apos;s dealer fee isn&apos;t known, so both are asking prices, without the fee.</>
        )}{" "}
        {v.verdict === "about" ? (
          <>This one, at {usd(mine)}, is about typical: within the model&apos;s ±{v.errorPct}%.</>
        ) : v.verdict === "under" ? (
          <span className="text-good">This one is {usd(gap)} under ({Math.abs(v.gapPct ?? 0)}%){v.withFee ? "" : " on asking price; ask for its fee"}: good if its history checks out (far under typical can also mean damage or bait).</span>
        ) : (
          <span className="text-warn">This one is {usd(gap)} over ({Math.abs(v.gapPct ?? 0)}%){v.withFee ? "" : " on asking price alone"}: room to negotiate.</span>
        )}
      </p>
      {p.answer && answer != null && vsAnswer != null && Math.abs(vsAnswer) * 100 > v.errorPct && (
        <p className="nums mt-1 text-sm font-semibold text-warn">
          That&apos;s {Math.round(Math.abs(vsAnswer) * 100)}% {vsAnswer > 0 ? "above" : "below"} this page&apos;s price answer ({usd(answer)}{v.withFee ? " with the fee" : ""}, from {p.answer.basis === "price-check" ? "the VIN price check" : "the similar cars for sale"}), which is the one to go by: the model only knows asking prices your searches saw.
        </p>
      )}
      {learned}
    </div>
  );
}
