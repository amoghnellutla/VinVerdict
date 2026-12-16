"use server";

import { ownerAccount } from "@/lib/plan/entitlements";
import { parseAsk, type PcCommand, type PcStatus } from "@/lib/agent/status";
import { askPc, getCommand, getPc } from "@/lib/agent/store";
import { rateLimit } from "@/lib/rate-limit";

/**
 * "Your PC" (Auto search and Alerts): the PC agent's status, and asking it to run now, snooze or skip the next run.
 * Every action checks the two-step login first and accepts only the known requests (lib/agent/status parseAsk).
 */

export type PcState = { status: "not-set-up" } | { status: "error" } | { status: "ready"; pc: PcStatus | null; recent: PcCommand[] };

export async function pcStateAction(): Promise<PcState | null> {
  if (!(await ownerAccount())) return null;
  const r = await getPc();
  if (!r.ok) return { status: r.error === "not-set-up" ? "not-set-up" : "error" };
  return { status: "ready", pc: r.value.status, recent: r.value.recent };
}

export async function askPcAction(raw: unknown): Promise<{ ok: true; id: number } | { ok: false; message: string }> {
  const user = await ownerAccount();
  if (!user) return { ok: false, message: "Your login has expired. Reload and log in again." };
  const ask = parseAsk(raw);
  if (!ask) return { ok: false, message: "That isn't something the PC can do." };
  if (!rateLimit(`pc-ask:${user.id}`, 12, 10 * 60_000)) return { ok: false, message: "That's a lot of requests to the PC: try again in a few minutes." };
  const r = await askPc(ask);
  if (!r.ok) return { ok: false, message: r.error === "not-set-up" ? "Run supabase/migrations/20261214_agent.sql first." : "Couldn't send it just now. Try again." };
  return { ok: true, id: r.value };
}

/** One request's answer (the panel asks every 2 seconds until the PC answers, at most a minute). */
export async function pcCommandAction(id: unknown): Promise<PcCommand | null> {
  if (!(await ownerAccount())) return null;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) return null;
  return getCommand(id);
}
