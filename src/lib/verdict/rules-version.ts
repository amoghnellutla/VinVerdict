/**
 * The date the checks last changed in a way that can change a saved car's verdict or findings. Bump it with such a
 * change: a car saved before it is shown as "checked with older rules", with Check it again, and its saved verdict
 * stays as it was (it's a snapshot of that day's check, not a live answer).
 */
export const CHECK_RULES = "2026-12-17";

/** "older" when the saved check predates the current rules (or carries no stamp: saved before stamps existed). */
export function checkAge(checked: { on: string; rules: string } | null | undefined): "current" | "older" {
  return checked && checked.rules >= CHECK_RULES ? "current" : "older";
}
