/**
 * The login forms' calls to their Server Actions, made safe for a dropped connection. A failed fetch throws inside
 * useActionState, which replaces the whole page with "This page couldn't load" and loses what was typed (the same bug
 * Settings had, 8fd5687). Only the browser's network failure (a TypeError: "Failed to fetch", "Load failed",
 * "NetworkError when attempting to fetch resource") becomes the message; anything else, including Next.js's own
 * redirect signal, is thrown on unchanged.
 */
export const OFFLINE_MESSAGE = "Couldn't reach VinVerdict. Check your connection and try again.";

export async function reachOr<S>(call: () => Promise<S>, offline: S): Promise<S> {
  try {
    return await call();
  } catch (err) {
    if (err instanceof TypeError) return offline;
    throw err;
  }
}
