"use client";

import { useMemo, useState } from "react";
import { ExternalLink } from "@/components/ExternalLink";
import type { Analysis } from "@/lib/analyze";
import { atMiles, bulletinAsk, type BreaksItem, type BreaksReport } from "@/lib/breaks/breaks";
import { buildChecklist, checklistText, type ChecklistItem } from "@/lib/inspection";
import { REF } from "@/lib/sources";

/** Feature F: what to ask your mechanic to check, with a copy button. */
export function InspectionList({ a }: { a: Analysis }) {
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const carName = a.vehicle ? `${a.vehicle.year} ${a.vehicle.make} ${a.vehicle.model}` : "this car";
  const list = useMemo(
    () =>
      buildChecklist({
        year: a.vehicle?.year ?? null,
        make: a.vehicle?.make ?? null,
        model: a.vehicle?.model ?? null,
        displacementL: a.decoded?.displacementL ?? null,
        cvt: /cvt|continuously variable/i.test(a.decoded?.transmission ?? "") || /\bcvt\b/i.test(a.text),
        complaintAreas: a.complaints?.topComponents.map((c) => c.component) ?? [],
        breaks: atMiles(a.breaks, a.listing.miles),
      }),
    [a],
  );

  async function copy() {
    try {
      await navigator.clipboard.writeText(checklistText(carName, list));
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  }

  return (
    <section className="border-t border-border pt-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="section-title">Inspection checklist for your mechanic</h2>
        <button
          type="button"
          onClick={copy}
          className="btn btn-secondary"
        >
          {copied === "done" ? "Copied" : "Copy as text"}
        </button>
      </div>
      {copied === "failed" && <p className="mt-2 text-sm text-bad">Couldn&apos;t copy. Select the list and copy it instead.</p>}

      {list.breaks && <WhatBreaks r={list.breaks} />}

      <div className={`mt-6 grid gap-6 ${list.breaks ? "lg:grid-cols-2" : "lg:grid-cols-3"}`}>
        <Group title="Known issues for this model" items={list.known} empty="None on our list for this model and year. The complaint areas still apply." />
        {!list.breaks && <Group title="Most common owner complaints" items={list.fromComplaints} empty="No complaint data for this car." />}
        <Group title="Every used car" items={list.general} />
      </div>
    </section>
  );
}

/**
 * "What breaks next": the parts owners of this hybrid's model year report to NHTSA, the miles they report them at
 * against this car's, what to check, and the maker's bulletin when there is one.
 */
function WhatBreaks({ r }: { r: BreaksReport }) {
  const top = Math.max(150_000, ...r.items.map((i) => (i.range ? i.range[1] : 0)), r.miles ?? 0) * 1.1;
  return (
    <div className="mt-4 rounded-lg border border-border bg-surface p-4 sm:p-5">
      <h3 className="font-semibold">What owners of the {r.name} report</h3>
      <p className="mt-1 max-w-prose text-sm text-muted">
        Complaints owners filed with NHTSA ({r.complaints.toLocaleString("en-US")} for this model year), hybrids only: each one&apos;s VIN decoded by
        NHTSA. These are counts of reports, not failure rates. Parts at this car&apos;s miles come first.
      </p>
      <ul className="mt-4 divide-y divide-border">
        {r.items.map((i) => (
          <Item key={i.key} i={i} maker={r.maker} miles={r.miles} top={top} />
        ))}
      </ul>
      <p className="mt-3 text-sm text-muted">
        <ExternalLink href={REF.nhtsaData.href}>{REF.nhtsaData.name}</ExternalLink>, updated monthly (last {r.built}).
      </p>
    </div>
  );
}

const WHERE_LABEL: Record<BreaksItem["where"], { text: string; cls: string } | null> = {
  now: { text: "At this car's miles", cls: "bg-warn-soft text-foreground" },
  ahead: { text: "Coming up", cls: "bg-surface-muted text-foreground" },
  past: { text: "Behind it: ask if it was fixed", cls: "bg-surface-muted text-foreground" },
  unknown: null,
};

function Item({ i, maker, miles, top }: { i: BreaksItem; maker: string; miles: number | null; top: number }) {
  const label = WHERE_LABEL[i.where];
  const pct = (n: number) => `${Math.min(100, (n / top) * 100).toFixed(1)}%`;
  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="font-medium">{i.part}</span>
        {i.detail && <span className="text-sm text-muted">mostly {i.detail}</span>}
        <span className="text-sm text-muted">
          {i.complaints} {i.complaints === 1 ? "report" : "reports"}
          {i.crashOrFire > 0 ? `, ${i.crashOrFire} with a crash or fire` : ""}
        </span>
        {label && <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${label.cls}`}>{label.text}</span>}
      </div>
      {i.range && (
        // The middle half of the reported miles (shaded) and this car's miles (the line). The sentence below says the same.
        <div className="relative mt-2 h-2 max-w-md rounded-full bg-surface-muted" aria-hidden="true">
          <div className="absolute inset-y-0 rounded-full bg-accent/40" style={{ left: pct(i.range[0]), width: `max(4px, calc(${pct(i.range[1])} - ${pct(i.range[0])}))` }} />
          {miles != null && <div className="absolute -inset-y-1 w-0.5 rounded bg-foreground" style={{ left: pct(miles) }} />}
        </div>
      )}
      <p className="mt-1.5 text-sm">{i.whenText}</p>
      <p className="mt-1 text-sm text-muted">
        <span className="font-medium text-foreground">Check:</span> {i.check}
      </p>
      {i.bulletins.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {i.bulletins.map((b) => (
            <li key={b.id} className="border-l-2 border-accent pl-2 text-sm">
              <span className="font-medium">
                {maker} {b.warranty ? "warranty extension" : "service bulletin"} {b.id}
              </span>
              {b.date && <span className="text-muted"> ({b.date})</span>}: <span className="text-muted [overflow-wrap:anywhere]">{b.summary}</span>{" "}
              <span className="font-medium">{bulletinAsk(b)}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function Group({ title, items, empty }: { title: string; items: ChecklistItem[]; empty?: string }) {
  return (
    <div>
      <h3 className="font-semibold">{title}</h3>
      {items.length === 0 ? (
        <p className="mt-1 text-sm text-muted">{empty}</p>
      ) : (
        <ul className="mt-2 space-y-2.5">
          {items.map((i) => (
            <li key={i.title} className="text-sm">
              <span className="font-medium">{i.title}.</span> <span className="text-muted">{i.check}</span>
              {i.source && (
                <span className="block text-sm">
                  <ExternalLink href={i.source.url}>{i.source.label}</ExternalLink>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
