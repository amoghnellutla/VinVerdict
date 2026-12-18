"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { searchesFromRulesAction, type RulesPlanState } from "@/app/actions/searches";

/**
 * The plan (or the change) from the server. A dropped connection becomes a message under the button: thrown inside
 * the transition it would replace the whole Settings page with "This page couldn't load".
 */
export async function planFromRules(apply: boolean, call: (apply: boolean) => Promise<RulesPlanState> = searchesFromRulesAction): Promise<RulesPlanState> {
  try {
    return await call(apply);
  } catch {
    return { ok: false, message: "Couldn't reach VinVerdict. Check your connection and try again." };
  }
}

/**
 * Settings → My rules: one click makes saved searches for every car in his rules, every year from its first model year
 * to the newest, one per price limit, so each car found is judged against its own generation. Shows what would change first; the searches
 * it covers are paused, never deleted.
 */
export function SearchesFromRules() {
  const [plan, setPlan] = useState<RulesPlanState | null>(null);
  const [pending, start] = useTransition();
  const ask = (apply: boolean) => start(async () => setPlan(await planFromRules(apply)));

  const nothing = plan?.ok && !plan.create.length && !plan.pause.length;
  return (
    <div className="mt-8 max-w-3xl rounded-md border border-border p-4">
      <h3 className="font-semibold">Searches from My rules</h3>
      <p className="mt-1 text-sm text-muted">
        Saved searches for every car in your saved rules, every model year from its first year to the newest, one search per price limit (a Camry with its own 2021+ limit gets two). Deals are ranked within each generation. Once there&apos;s enough market data, each pick also shows what its own generation asks. Searches it covers are paused, not deleted.
      </p>
      {!plan || !plan.ok ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => ask(false)}>
            {pending ? "Checking…" : "Set up my searches from My rules"}
          </button>
          {plan && !plan.ok && <p role="status" className="text-sm text-muted">{plan.message}</p>}
        </div>
      ) : (
        <div className="mt-3 space-y-3 text-sm" role="status">
          {nothing ? (
            <p>Your searches already cover My rules{plan.keep.length ? `: ${plan.keep.join(", ")}` : ""}.</p>
          ) : (
            <>
              {plan.create.length > 0 && (
                <div>
                  <p className="font-semibold">{plan.done ? "Added" : "Will add"}</p>
                  <ul className="mt-1 list-disc pl-5">{plan.create.map((n) => <li key={n}>{n}</li>)}</ul>
                </div>
              )}
              {plan.pause.length > 0 && (
                <div>
                  <p className="font-semibold">{plan.done ? "Paused (resume any time on its page)" : "Will pause (resume any time on its page)"}</p>
                  <ul className="mt-1 list-disc pl-5">{plan.pause.map((n) => <li key={n}>{n}</li>)}</ul>
                </div>
              )}
              {plan.keep.length > 0 && <p className="text-muted">Already covered: {plan.keep.join(", ")}.</p>}
            </>
          )}
          <div className="flex flex-wrap gap-3">
            {plan.done || nothing ? (
              <Link href="/searches" className="btn btn-secondary">Open my searches</Link>
            ) : (
              <>
                <button type="button" className="btn btn-primary" disabled={pending} onClick={() => ask(true)}>{pending ? "Setting up…" : "Set them up"}</button>
                <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => setPlan(null)}>Cancel</button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
