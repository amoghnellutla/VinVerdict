/** Sizes both the page and the server keep to for a question (its own file, so the page doesn't load the checker). Pure. */
export type AskTurn = { q: string; a: string };
export const ASK_LIMITS = { question: 300, lead: 500, turns: 4, turnText: 500, notes: 4, /** The whole answer, about. */ words: 70, /** The least room the why gets under a long first sentence. */ minWhy: 25 } as const;
