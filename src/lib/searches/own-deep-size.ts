/** What of a deep check's answer is kept with its car (./own-deep). Pure. */
import type { DeepResult } from "./deep-result";

/** The tracker's column holds 4,000 bytes, with his note and reports in it. */
const ROOM = 2_600;
const short = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
/** What the board and the report page need of an answer, within the room there is: what it found against the car is never what goes. */
export function kept(d: DeepResult, room = ROOM): DeepResult | null {
  for (const [n, words] of [[6, 220], [4, 150], [2, 110], [0, 90]] as const) {
    const out: DeepResult = {
      ...d, headline: short(d.headline, 240), reasons: d.reasons.slice(0, Math.max(3, n)).map((t) => short(t, words)), confirmed: d.confirmed.slice(0, n), assumptions: d.assumptions.slice(0, n),
      todo: d.todo.slice(0, n).map((t) => short(t, words)), changeMind: d.changeMind.slice(0, Math.min(2, n)).map((t) => short(t, words)), ...(d.open ? { open: d.open.slice(0, 6).map((t) => short(t, words)) } : {}),
    };
    if (Buffer.byteLength(JSON.stringify(out)) <= room) return out;
  }
  return null;
}
