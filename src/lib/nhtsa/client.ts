import "server-only";
import { cacheLife } from "next/cache";
import {
  parseRatingDetail,
  parseRatingVariants,
  parsePowertrainBatch,
  parseRecalls,
  parseVinDecode,
  summarizeComplaints,
  type ComplaintSummary,
  type DecodedVin,
  type Recall,
  type SafetyRating,
} from "./parse";

/**
 * NHTSA data fetchers (free, no key). Server-only.
 * Results are cached with "use cache: remote": one shared cache for every server
 * instance, so a car looked up once is instant for the next visitor (PLAN.md §10: cached per
 * model/year). Only the small parsed objects are cached, not raw responses.
 * Errors throw and are not cached, so a failed call is retried next time.
 */

const VPIC = "https://vpic.nhtsa.dot.gov/api/vehicles";
const API = "https://api.nhtsa.gov";
const TIMEOUT_MS = 10_000;

export type VehicleKey = { year: number; make: string; model: string };

export class NhtsaError extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "VinVerdict/0.1" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  // NHTSA answers "nothing on file" (a model year with no recalls or complaints yet) with HTTP 400 and
  // "Count": 0, not an empty list: that's an answer, not a failure.
  if (res.status === 400) {
    const body = (await res.json().catch(() => null)) as { Count?: unknown; count?: unknown } | null;
    if (body && (body.Count === 0 || body.count === 0)) return { Count: 0, results: [] };
  }
  if (!res.ok) throw new NhtsaError(`NHTSA returned HTTP ${res.status} for ${new URL(url).pathname}`);
  return res.json();
}

function assertVehicle({ year, make, model }: VehicleKey) {
  const maxYear = new Date().getFullYear() + 2;
  if (!Number.isInteger(year) || year < 1981 || year > maxYear) throw new NhtsaError(`Invalid year: ${year}`);
  if (!make.trim() || !model.trim() || make.length > 40 || model.length > 60) throw new NhtsaError("Invalid make/model");
}

const q = (s: string) => encodeURIComponent(s.trim());

/**
 * Hybrid or not for up to 50 VINs in one free NHTSA call (DecodeVINValuesBatch), cached for weeks. Callers pass
 * format-checked VINs, sorted, so the same set hits the cache.
 */
export async function powertrainBatch(vins: string[]): Promise<Record<string, boolean | null>> {
  "use cache: remote";
  cacheLife("weeks");
  const list = vins.filter((v) => /^[A-HJ-NPR-Z0-9]{17}$/.test(v)).slice(0, 50);
  if (!list.length) return {};
  const res = await fetch(`${VPIC}/DecodeVINValuesBatch/`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "VinVerdict/0.1" },
    body: new URLSearchParams({ DATA: list.join(";"), format: "json" }).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS * 2),
  });
  if (!res.ok) throw new NhtsaError(`NHTSA returned HTTP ${res.status} for the batch decode`);
  return parsePowertrainBatch(await res.json());
}

/**
 * The full decode of up to 50 VINs in one free NHTSA call (DecodeVINValuesBatch, the same fields as a single decode),
 * cached for weeks. A list of cars is decoded in a call or two: dozens of single decodes at once get the server's
 * address refused by NHTSA's firewall (HTTP 403) for a while. Callers pass format-checked VINs, sorted, so the same set
 * hits the cache.
 */
export async function decodeVinBatch(vins: string[]): Promise<Record<string, DecodedVin>> {
  const list = vins.filter((v) => /^[A-HJ-NPR-Z0-9]{17}$/.test(v)).slice(0, 50);
  if (!list.length) return {};
  // Kept by `fetch`, not by "use cache": that one is emptied by every release (Next's guide "migrating to Cache Components"),
  // so each release made the site ask about every car again, the slowest part of the board and enough to be refused. Only
  // good answers are kept.
  const res = await fetch(`${VPIC}/DecodeVINValuesBatch/`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "VinVerdict/0.1" },
    body: new URLSearchParams({ DATA: list.join(";"), format: "json" }).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS * 2),
    cache: "force-cache",
    next: { revalidate: 30 * 86_400 },
  });
  if (!res.ok) throw new NhtsaError(`NHTSA returned HTTP ${res.status} for the batch decode`, res.status);
  const rows = ((await res.json()) as { Results?: Record<string, unknown>[] })?.Results ?? [];
  const out: Record<string, DecodedVin> = {};
  for (const r of rows) {
    const vin = typeof r.VIN === "string" ? r.VIN.trim().toUpperCase() : "";
    if (list.includes(vin)) out[vin] = parseVinDecode(vin, { Results: [r] });
  }
  return out;
}

/** Decode a VIN. Caller must pass a format-checked VIN (see lib/vin.ts). */
export async function decodeVin(vin: string): Promise<DecodedVin> {
  "use cache: remote";
  cacheLife("weeks");
  return parseVinDecode(vin, await getJson(`${VPIC}/DecodeVinValues/${q(vin)}?format=json`));
}

/** All recalls for the model/year (not per-VIN open status; see PLAN.md §13). */
export async function getRecalls(v: VehicleKey): Promise<Recall[]> {
  "use cache: remote";
  cacheLife("days");
  assertVehicle(v);
  return parseRecalls(
    await getJson(`${API}/recalls/recallsByVehicle?make=${q(v.make)}&model=${q(v.model)}&modelYear=${v.year}`),
  );
}

/** Crash-test stars for each body variant (e.g. 4-door FWD, 2-door FWD). */
export async function getSafetyRatings(v: VehicleKey): Promise<SafetyRating[]> {
  "use cache: remote";
  cacheLife("weeks");
  assertVehicle(v);
  const variants = parseRatingVariants(
    await getJson(`${API}/SafetyRatings/modelyear/${v.year}/make/${q(v.make)}/model/${q(v.model)}`),
  );
  const details = await Promise.all(
    variants.slice(0, 4).map(async (x) => parseRatingDetail(await getJson(`${API}/SafetyRatings/VehicleId/${x.vehicleId}`))),
  );
  return details.filter((d): d is SafetyRating => d !== null);
}

export async function getComplaintSummary(v: VehicleKey): Promise<ComplaintSummary> {
  "use cache: remote";
  cacheLife("days");
  assertVehicle(v);
  return summarizeComplaints(
    await getJson(`${API}/complaints/complaintsByVehicle?make=${q(v.make)}&model=${q(v.model)}&modelYear=${v.year}`),
  );
}
