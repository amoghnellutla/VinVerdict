/**
 * The report folds its sections into rows (native <details>). A link to a section inside a closed row ("#price-check",
 * a source's "the proof you attached", a "Check this car" link's go=dealer-numbers) opens every row around it first,
 * so the jump lands on something visible. Returns the element, or null.
 */
export function reveal(id: string): HTMLElement | null {
  const el = document.getElementById(id);
  if (!el) return null;
  for (let p: HTMLElement | null = el; p; p = p.parentElement) {
    if (p instanceof HTMLDetailsElement && !p.open) p.open = true;
  }
  return el;
}

/** Opens what's around `id` and scrolls to it (smoothly unless the device asks for less motion). */
export function revealAndScroll(id: string): void {
  const el = reveal(id);
  if (!el) return;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  requestAnimationFrame(() => el.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" }));
}
