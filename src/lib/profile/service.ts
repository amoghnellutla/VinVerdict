/**
 * A car's dated service records against its maker's schedule (./schedules.ts), item by item. Pure.
 *
 * Only a row that names the operation counts for it: "Vehicle serviced" and "10,000 mile service performed" name none.
 * A missing row is a record not seen, never proof the work wasn't done, so it leaves the item open. Only words that say
 * so (service declined, no records) make the records incomplete (lib/evidence/history-detail `serviceGapIn`).
 * An item no report ever names (`id: null`), or one the maker prints no interval for, stays open and is named: it's
 * never dropped to make the rest look complete.
 */
import type { ServiceEntry, ServiceItem } from "@/lib/evidence/history-detail";

/** One operation the maker asks for: every so many miles or months, whichever comes first. */
export type ScheduleItem = {
  /** What a history report calls it. Null: none of the words the reader knows (history-detail `ITEMS`) mean this item. */
  id: ServiceItem | null;
  label: string;
  /** Both null: the maker prints no interval, the car's own reminder says when. */
  miles: number | null;
  months: number | null;
  /** The first time, where the maker sets it apart ("first at 100,000 miles, then every 50,000"). */
  first?: { miles: number | null; months: number | null };
  /** The shorter interval that holds unless something no record says ("0W-20 oil" at every change). */
  short?: { miles: number; months: number; unless: string };
};
/** `source`: the maker's own page or booklet. A schedule without one isn't used. */
export type Schedule = {
  items: ScheduleItem[];
  source: string;
  /** The day the maker's document was read. */
  read?: string;
  /** Where the maker's list ends: past it, nothing says what's due. */
  through?: { miles: number; months: number };
  /** What the schedule takes for granted, in the maker's terms. */
  note?: string;
  /** The car's own reminder, where the maker leaves the timing to it ("Maintenance Minder"). */
  reminder?: string;
};
export type ServiceReview = {
  state: "complete" | "open";
  /** Open items a report could have shown, and when. */
  missing: string[];
  /** Due items no history report names: only a receipt can show them. */
  unread: string[];
  /** Items the maker prints no interval for: the car's own reminder says when. */
  byCar: string[];
  checked: number;
};

/** An appointment a little late is on time: records round miles, and nobody goes in to the mile. */
export const SERVICE_GRACE = { miles: 1_000, days: 31 } as const;
const DAY = 86_400_000;
const n = (x: number) => x.toLocaleString("en-US");
const years = (months: number) => (months % 12 ? `${months} months` : `${months / 12} years`);

type Point = { miles: number; at: number };
type Every = { miles: number | null; months: number | null };
const late = (from: Point, to: Point, every: Every) =>
  Number.isNaN(from.at) || (every.miles != null && to.miles - from.miles > every.miles + SERVICE_GRACE.miles) || (every.months != null && to.at - from.at > every.months * 30.44 * DAY + SERVICE_GRACE.days * DAY);

/** The first stretch that's longer than the maker allows, or null. */
function gapIn(points: Point[], every: Every, first: Every): { from: Point; to: Point } | null {
  for (let i = 1; i < points.length; i++) if (late(points[i - 1], points[i], i === 1 ? first : every)) return { from: points[i - 1], to: points[i] };
  return null;
}

export function reviewService(entries: ServiceEntry[], schedule: Schedule, car: { miles: number; inService: string; now: Date }): ServiceReview {
  const missing: string[] = [], unread: string[] = [], byCar: string[] = [];
  const start: Point = { miles: 0, at: Date.parse(`${car.inService}T00:00:00Z`) };
  const today: Point = { miles: car.miles, at: car.now.getTime() };
  for (const item of schedule.items) {
    if (item.miles == null && item.months == null) {
      byCar.push(item.label);
      continue;
    }
    const done = entries.filter((e) => item.id != null && e.items.includes(item.id) && (item.miles == null || e.miles != null)).sort((a, b) => (a.date < b.date ? -1 : 1));
    const points = [start, ...done.map((e) => ({ miles: e.miles ?? 0, at: Date.parse(`${e.date}T00:00:00Z`) })), today];
    const gap = gapIn(points, item, item.first ?? item);
    if (gap && item.id == null) unread.push(item.label);
    else if (gap) missing.push(`${item.label} between ${n(gap.from.miles)} and ${n(gap.to.miles)} miles`);
    else if (item.short && gapIn(points, item.short, item.short)) missing.push(`${item.label} at least every ${n(item.short.miles)} miles or ${item.short.months} months, or proof that ${item.short.unless} was used each time`);
  }
  const { through } = schedule;
  if (through && late(start, today, through)) missing.push(`what's due now: the maker's list ends at ${n(through.miles)} miles or ${years(through.months)}`);
  return { state: schedule.items.length && schedule.source && !missing.length && !unread.length && !byCar.length ? "complete" : "open", missing, unread, byCar, checked: schedule.items.length };
}
