# Case study: a payment request split over two messages

*Draft, 2026-12-17. Line numbers refer to commit `9ef3eba`.*

## The failure

A seller who wants money before the buyer sees the car rarely says it in one sentence. A review of VinVerdict (regression ids VV-028 and VV-049) sent two follow-up messages one after the other:

1. `Zelle me $75.`
2. `Then I'll send you the address.`

Sent together as one message, this already got **Stop before proceeding**. Sent as two messages, it got no Stop at all.

Running the pre-fix router (`src/lib/assistant/route.ts` at `23581c7`) on each message alone shows why. (This was a one-off check: the old `route.ts` and `seller-demand.ts` with today's helper modules, in a throwaway Vitest config. It is not committed.)

| Message | Old route | What that meant |
| --- | --- | --- |
| `Zelle me $75.` | `{ kind: "intent", intent: "scam" }` | Answered as a general "is this a scam?" question. Not recorded as the seller's words. |
| `Then I'll send you the address.` | `{ kind: "small-talk" }` | Ignored. |
| Both, joined with a newline | `moneyBeforeViewing` → `purpose: "address"` | The detector itself was right. |

## Why the rule tests missed it

The detector had good unit tests: given the whole conversation as one string, `moneyBeforeViewing` found the ask, the amount, the method and what it was tied to. But the verdict never got the whole conversation. The page's verdict reads only messages the follow-up box has recorded as the seller's (`told` items with a `reply`), joined in order:

- `src/components/analyzer/Result.tsx:261` joins pasted replies and `toldReplies(told)`; line 265 runs `checkReplies` on the result.
- A message becomes a told reply only when `routeMessage` returns `kind: "said"` (or `"chat"`): `src/components/analyzer/Assistant.tsx:402` (`onTell({ id, label: "Seller said: …", reply: text })`).

So the bug sat between two correct pieces. Each message was routed alone, neither looked like the seller's words, so neither reached the detector. Tests that call the rule on a prepared string can't see a routing decision made one message at a time. The fix needed tests at the routing layer, written as the page sees messages: one call per message, with what came before.

## The fix (commit `6ea54d5`)

**1. A bare request for money is recorded, and remembered.** `paymentAsk` (`src/lib/seller-demand.ts:105-120`) recognises someone asking the buyer to send them money (`SEND_ME`: "Zelle me", "send me", "Mándame", "I need $…") even when nothing yet says what for. `routeMessage` returns it as `{ kind: "said", payAsk }` (`src/lib/assistant/route.ts:239-240`), so the message is recorded as the seller's and the buyer gets a caution, never reassurance. It is not a Stop on its own.

**2. The next message is read with the pending one.** `routeMessage(text, vin, { pending })` (`route.ts:161`) takes the earlier request. If the new message isn't a demand by itself, isn't a question, and the pending one isn't already a full demand, it tests the two together (`route.ts:233-236`):

```ts
if (!demand && !question && opts.pending && text.length <= 600 && !moneyBeforeViewing(opts.pending)) {
  const joined = moneyBeforeViewing(`${opts.pending}\n${text}`);
  if (joined) return { kind: "said", facts: [], demand: joined };
}
```

The page finds `pending` from the last three told messages (`Assistant.tsx:328-329`): the most recent one for which `paymentAsk` is not null.

**3. The detector links a later line only when it carries on.** In `moneyBeforeViewing` (`seller-demand.ts:76-101`), a sentence with an ask but no purpose can be tied to a later sentence, up to three lines on, only if that sentence starts like a continuation (`CARRY_ON`, line 51: "then", "after that", "once it…", "luego", "después") and doesn't describe paying in person. That is why `Zelle me $75.` / `The car is blue.` / `Then I'll send you the address.` is still a Stop, while `Zelle me $75.` / `The transmission was serviced at 60,000 miles.` is not.

## Undo removes one event

Every told message has an id. Undo is a filter: `onUndo={(id) => setTold((x) => x.filter((t) => t.id !== id))}` (`Result.tsx:964`). Because the verdict is recomputed from the remaining told messages, and the pending request is recomputed from them on the next message, undoing one message removes exactly its contribution:

- Undo `Then I'll send you the address.` and the Stop goes away; `Zelle me $75.` stays recorded as a caution.
- Undo `Zelle me $75.` and nothing is pending any more, so a later "Then I'll send you the address." is small talk again.

The test `"VV-055 / VV-032 / VV-035: a withdrawn demand keeps its history; undoing the second turn restores the first"` (`src/lib/vv-dec17.test.ts:149`) checks that the first message alone is not a Stop.

## The innocent counterexample

`Zelle is available after the purchase.` followed by `I'll send you the address this evening.` is how an honest private seller talks. It must not be a Stop, and it isn't:

- It is never pending: `SEND_ME` needs someone asking to be sent money ("Zelle **me**"), and `IN_PERSON` (`seller-demand.ts:42`) matches "after the purchase".
- The same commit narrowed `ASK` so a payment app's name alone ("Zelle is…") is no longer an ask; it must be followed by "me", "us", an amount and the like.
- Pinned in `vv-dec17.test.ts:140-147`, next to a buyer's own question ("Is it safe if I Zelle $75 before I get the address?") and a quoted example ("My friend got a text saying 'Zelle me $75 and I'll send the address' - is that a scam?"), neither of which is a Stop.

## Tests

`src/lib/vv-dec17.test.ts:124-155` ("payment asked for across separate messages (P0.4)"):

- the two-message Stop, through `routeMessage` with `pending` and through the joined verdict;
- an unrelated line in between, and the Spanish pair `Mándame $75 por Zelle.` / `Luego te paso la dirección.`;
- the negative controls above;
- undo.

Run them offline with `npx vitest run src/lib/vv-dec17.test.ts` (21 tests, all passing on `9ef3eba`).

## What's still open

- The window is short on purpose. The page looks for a pending request in the last three told messages, and the detector links a continuation at most three lines after the ask: with two unrelated lines between it's a Stop, with three it isn't (checked on `9ef3eba`).
- Past the very next sentence, the link depends on the continuation words in `CARRY_ON`. A next message like "Address after." is linked by the next-sentence rule (checked: `routeMessage("Address after.", null, { pending: "Zelle me $75." })` gives `purpose: "address"`); the same words two lines later are not.
- These are synthetic messages written from published scam patterns; no real split-message scams are in the labelled sets yet.

## Lesson

When a feature works on a whole input but the product feeds it in pieces, test it in pieces. The regression tests for this bug call the same function the page calls, one message at a time, with the same memory the page keeps.
