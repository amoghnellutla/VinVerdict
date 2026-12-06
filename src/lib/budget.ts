/**
 * A slow outside service shouldn't hold a page: the answer if it comes within `ms`, else null (said as "not known" on
 * the page). The call itself keeps going, so a cached lookup (NHTSA's `"use cache"` functions) is ready next time.
 * A failure is null too.
 */
export function withinBudget<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

/** How long a page waits for NHTSA (its lookups usually take 0.3 to 9 seconds; a few time out after 30). */
export const NHTSA_PAGE_BUDGET_MS = 4_000;
