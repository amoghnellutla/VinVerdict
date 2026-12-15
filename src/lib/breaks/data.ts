import "server-only";
import raw from "./data.json";
import type { MarketCar } from "@/lib/deal/market";
import { plugIn } from "@/lib/searches/match";
import { breaksFor, breaksQuestion, type BreaksData, type BreaksReport } from "./breaks";

/** The monthly NHTSA data (engines/breaks), kept on the server: a page gets only its own car's answer. */
const DATA = raw as unknown as BreaksData;

export function loadBreaks(car: Parameters<typeof breaksFor>[1]): BreaksReport | null {
  return DATA.v === 1 ? breaksFor(DATA, car) : null;
}

/** Auto search's seller question for a found car (never a plug-in: its own car, not in this data). */
export function breaksAskFor(c: MarketCar): string | null {
  if (plugIn(c)) return null;
  return breaksQuestion(loadBreaks({ make: c.make ?? null, model: c.model ?? null, year: c.year ?? null, miles: c.miles ?? null, hybrid: c.hybrid ?? null }));
}
