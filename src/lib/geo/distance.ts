/**
 * Rough distances for the Deal finder: a ZIP code's 3-digit area centre (US Census ZCTA Gazetteer, via
 * tools/build_zip3.py) and great-circle miles. Good to about 20–40 miles: shown as "about N miles", never exact.
 */

import data from "./zip3.json";

const ZIP3 = (data as unknown as { zip3: Record<string, [number, number]> }).zip3;

export type Point = { lat: number; lng: number };

export function zipPoint(zip: string | null | undefined): Point | null {
  const z = (zip ?? "").replace(/\D/g, "");
  if (z.length < 3) return null;
  const p = ZIP3[z.slice(0, 3)];
  return p ? { lat: p[0], lng: p[1] } : null;
}

export function milesBetween(a: Point, b: Point): number {
  const r = (x: number) => (x * Math.PI) / 180;
  const dLat = r(b.lat - a.lat);
  const dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "about 110 miles" (rounded to 10 under 100, to 50 above). */
export function aboutMiles(m: number): string {
  const n = m < 100 ? Math.max(10, Math.round(m / 10) * 10) : Math.round(m / 50) * 50;
  return `about ${n.toLocaleString("en-US")} miles`;
}
