/**
 * The report folds its sections into rows (native <details>). A link to a section inside a closed row ("#price-check",
 * a source's "the proof you attached", a "Check this car" link's go=dealer-numbers) opens every row around it first,
 * so the jump lands on something visible. Returns the element, or null.
 */
export function reveal(id: string): HTMLElement | null {
  return openAround(document.getElementById(id));
}

/** Opens every closed <details> around an element (the follow-up panel's box, a section in a row). */
export function openAround<T extends HTMLElement>(el: T | null): T | null {
  for (let p: HTMLElement | null = el; p; p = p.parentElement) {
    if (p instanceof HTMLDetailsElement && !p.open) p.open = true;
  }
  return el;
}

/** The row that holds a section, for a car whose report doesn't have the section itself (no listing history found…). */
const ROW_OF: Record<string, string> = { "listing-history": "row-history", "history-report": "row-history", "check-yourself": "row-history", "price-check": "row-price", "deal-finder": "row-price", "costs": "row-price", "before-you-buy": "row-before", "dealer-numbers": "row-finance", "safety": "row-safety" };

/** A "go" button ("#price-check"): opens the closed rows around the section and scrolls to it, or to its row. */
export function goToSection(target: string): void {
  const id = target.replace(/^#/, "");
  const row = ROW_OF[id];
  const to = document.getElementById(id) ? id : row && document.getElementById(row) ? row : null;
  if (to) revealAndScroll(to);
}

/** Opens what's around `id` and scrolls to it (smoothly unless the device asks for less motion). */
export function revealAndScroll(id: string): void {
  const el = reveal(id);
  if (!el) return;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  requestAnimationFrame(() => el.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" }));
}
