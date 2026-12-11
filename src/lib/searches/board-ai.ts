import "server-only";
import { cacheLife } from "next/cache";
import { aiJson } from "@/lib/ai/client";
import { boardMessages, checkBoard, type BoardCar, type BoardPick } from "./board";

/**
 * The free AI's "which one first" for the board's finalists (lib/searches/board), kept for a few hours for the same
 * finalists and facts: the page doesn't call the AI on every visit, and a new car or a changed price asks again. A busy
 * or failed AI throws, so nothing is kept and the page simply shows the board without it.
 */
export async function boardPick(cars: BoardCar[]): Promise<BoardPick> {
  "use cache";
  cacheLife({ stale: 1_800, revalidate: 6 * 3_600, expire: 24 * 3_600 });
  const r = await aiJson({ messages: boardMessages(cars), validate: (raw) => checkBoard(raw, cars), maxTokens: 900, deadlineMs: 40_000 });
  if (!r.ok) throw new Error(`board: ${r.reason}`);
  return r.data;
}
