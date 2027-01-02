"use client";

import { useEffect, useRef, useState } from "react";
import { askPcAction, pcCommandAction, pcStateAction, type PcState } from "@/app/actions/agent";
import type { PcAsk, PcStatus } from "@/lib/agent/status";
import { LiveAudit } from "./LiveAudit";

/**
 * "Your PC": whether the PC is on, whether a search is running and when the next one is, with Run now, Snooze and
 * Skip. The phone's request goes to the PC agent (agent/, Go) through VinVerdict's database; the PC answers within
 * about 20 seconds and the answer shows here. Refreshes every 20 seconds while the page is open.
 */

const clock = (t: number) => new Date(t * 1000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

function day(t: number): string {
  const d = new Date(t * 1000);
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (d.toDateString() === now.toDateString()) return clock(t);
  if (d.toDateString() === tomorrow.toDateString()) return `tomorrow ${clock(t)}`;
  return `${d.toLocaleDateString("en-US", { weekday: "short" })} ${clock(t)}`;
}

function inWords(sec: number): string {
  if (sec < 60) return "under a minute";
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  return s < 60 ? "just now" : `${inWords(s)} ago`;
}

function lines(pc: PcStatus): { head: string; tone: "good" | "muted" | "warn"; rest: string[] } {
  const now = Date.now() / 1000;
  if (!pc.online) {
    return {
      head: `Off or asleep (last heard ${ago(pc.seenAt)})`,
      tone: "muted",
      rest: ["A request waits 15 minutes for it. Scheduled runs it misses run when it wakes."],
    };
  }
  const rest: string[] = [];
  if (pc.running) rest.push(`Searching now${pc.runSince ? `, since ${clock(pc.runSince)}` : ""}. Results come to Auto search when it ends.`);
  if (pc.skip && pc.next) rest.push(`The ${clock(pc.next)} run is skipped.`);
  else if (pc.holdUntil && pc.next) rest.push(`The ${clock(pc.next)} run is snoozed to ${clock(pc.holdUntil)}.`);
  if (pc.upcoming) rest.push(`Next search ${day(pc.upcoming)} (in ${inWords(pc.upcoming - now)}).`);
  else if (!pc.running) rest.push("No search is scheduled on the PC (run tools/auto_collect.py --schedule).");
  if (pc.lastRun) rest.push(`Last one ended ${day(pc.lastRun)}.`);
  if (pc.fast?.on) rest.push(`Fast lane on: new Craigslist listings every ${pc.fast.every} min (15 at night)${pc.fast.lastAt ? `, last checked ${clock(pc.fast.lastAt)}${pc.fast.lastNew ? `, ${pc.fast.lastNew} new` : ""}` : ""}.`);
  else if (pc.fast) rest.push("Fast lane off.");
  if (pc.problem) rest.push(pc.problem);
  return { head: "On", tone: pc.problem ? "warn" : "good", rest };
}

export function YourPc({ compact = false }: { compact?: boolean }) {
  const [state, setState] = useState<PcState | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const load = () => {
      if (document.visibilityState === "visible") pcStateAction().then((s) => alive.current && setState(s)).catch(() => {});
    };
    load();
    const t = setInterval(load, 20_000);
    document.addEventListener("visibilitychange", load);
    return () => {
      alive.current = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", load);
    };
  }, []);

  async function ask(a: PcAsk, label: string) {
    setBusy(label);
    setNote(null);
    const r = await askPcAction(a);
    if (!r.ok) {
      setNote({ ok: false, text: r.message });
      setBusy(null);
      return;
    }
    setNote({ ok: true, text: "Sent to the PC: waiting for its answer…" });
    // The PC answers on its next heartbeat (up to 20 seconds).
    for (let i = 0; i < 30 && alive.current; i++) {
      await new Promise((res) => setTimeout(res, 2000));
      const c = await pcCommandAction(r.id);
      if (c?.doneAt) {
        setNote({ ok: !!c.ok, text: c.result ?? (c.ok ? "Done." : "The PC couldn't do it.") });
        break;
      }
      if (i === 29) setNote({ ok: false, text: "No answer from the PC yet: it may be asleep. The request waits 15 minutes for it." });
    }
    const s = await pcStateAction();
    if (alive.current) setState(s);
    setBusy(null);
  }

  if (state === undefined) return compact ? null : <p className="text-muted">Checking your PC…</p>;
  if (state === null) return null;
  if (state.status === "not-set-up") {
    return compact ? null : <p className="text-muted">Run <code className="[overflow-wrap:anywhere]">supabase/migrations/20261214_agent.sql</code> in the Supabase SQL editor once to see your PC here.</p>;
  }
  if (state.status === "error") return compact ? null : <p className="text-muted">Couldn&apos;t reach your PC&apos;s status just now.</p>;
  if (!state.pc) {
    return compact ? null : (
      <p className="max-w-2xl text-muted">
        Your PC isn&apos;t connected yet. On the PC, run <code>agent\build.ps1</code>, then <code className="[overflow-wrap:anywhere]">agent\bin\vinverdict-agent.exe --install</code>: it sits next to the clock, and from here you can run, snooze or skip its searches.
      </p>
    );
  }

  const pc = state.pc;
  // A search speaks for itself, and only while it runs: between runs nothing says the PC is off, and it takes no requests.
  if (pc.byRun) return compact || !pc.live ? null : <LiveAudit live={pc.live} seenAt={pc.seenAt} />;
  const l = lines(pc);
  const off = !pc.online;
  return (
    <div className="border-l-4 border-border pl-4" aria-live="polite">
      <p>
        <span className="font-semibold">Your PC: </span>
        <span className={`font-semibold ${l.tone === "good" ? "text-good" : l.tone === "warn" ? "text-warn" : "text-muted"}`}>{l.head}</span>
      </p>
      {l.rest.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-[0.95rem] text-muted">
          {l.rest.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn btn-secondary" disabled={!!busy || pc.running || off} onClick={() => ask({ kind: "run" }, "run")}>
          {busy === "run" ? "Asking…" : "Run a search now"}
        </button>
        {pc.holdUntil || pc.skip ? (
          <button type="button" className="btn btn-secondary" disabled={!!busy || off} onClick={() => ask({ kind: "resume" }, "resume")}>
            {busy === "resume" ? "Asking…" : "Put it back on time"}
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-secondary" disabled={!!busy || off || !pc.next} onClick={() => ask({ kind: "snooze", minutes: 60 }, "s60")}>
              {busy === "s60" ? "Asking…" : "Snooze 1 h"}
            </button>
            <button type="button" className="btn btn-secondary" disabled={!!busy || off || !pc.next} onClick={() => ask({ kind: "snooze", minutes: 120 }, "s120")}>
              {busy === "s120" ? "Asking…" : "Snooze 2 h"}
            </button>
            <button type="button" className="btn btn-secondary" disabled={!!busy || off || !pc.next} onClick={() => ask({ kind: "skip" }, "skip")}>
              {busy === "skip" ? "Asking…" : "Skip the next run"}
            </button>
          </>
        )}
        {pc.fast && (
          <button type="button" className="btn btn-secondary" disabled={!!busy || off} onClick={() => ask({ kind: pc.fast!.on ? "fast-off" : "fast-on" }, "fast")}>
            {busy === "fast" ? "Asking…" : pc.fast.on ? "Turn the fast lane off" : "Turn the fast lane on"}
          </button>
        )}
      </div>
      <p role="status" className={`mt-2 min-h-[1.25rem] text-sm ${note ? (note.ok ? "text-good" : "text-bad") : ""}`}>
        {note?.text}
      </p>
    </div>
  );
}
