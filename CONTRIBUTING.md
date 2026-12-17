# Contributing

Thanks for helping. The most useful contribution is a listing or seller message VinVerdict reads wrong, turned into a test case so the mistake can't come back.

- Report a wrong answer or an idea with the [issue templates](https://github.com/amoghnellutla/VinVerdict/issues/new/choose).
- Report a security problem privately, as described in [SECURITY.md](SECURITY.md).

## The smallest offline test loop

No accounts, API keys or `.env.local` are needed. Tests never call paid APIs.

```bash
npm ci
npx vitest run src/lib/vv-dec17.test.ts
```

That runs one logic suite (seller replies across several messages, disputed miles, required dealer charges) in a couple of seconds. Then:

```bash
npx vitest run src/lib/vv-master.test.ts       # odometer shorthand, dealer quote revisions
npx vitest run src/lib/scam/eval --silent=false # scam scorecard (prints the table)
npx vitest run src/lib/listing/corpus --silent=false  # listing corpus scorecard
npm test                                        # everything
npm run lint
```

Vitest hides `console.log` from passing tests, so add `--silent=false` to see the scorecards.

Known local quirk: on Windows with `core.autocrlf=true`, one test in `src/lib/ai/ai.test.ts` ("fences the report…") fails because its Markdown fixture is checked out with CRLF line endings. CI runs on Linux and is not affected.

## Fixture rules

- **Fictional data only.** Use made-up dealers ("Garden Example Motors"), towns and amounts. No real VINs, names, phone numbers, emails, addresses or account handles. If a case starts from a real listing, rewrite those parts before committing (`npm run add-case` removes phone numbers and emails, but check names yourself).
- **A VIN only when the test needs one**, and then a made-up VIN that passes the check digit, or no VIN at all.
- **One behaviour per test**, named after what the buyer should see, with the review id if there is one (for example `VV-049`).
- **Add negative controls.** For every new warning, add an innocent message that uses the same words ("Zelle is available after the purchase.") and assert it is *not* a Stop.
- **Labelled scam/honest sets:** a case in `src/lib/scam/eval/holdout.json` is never used to tune rules. If it leads to a rule change, it moves to `cases.json` and a new held-out case replaces it. After changing rules or cases, refresh the published scorecard with `UPDATE_SCORECARD=1 npx vitest run src/lib/scam/eval` and commit `scorecard.json` and `dataset/vinverdict-labelled.jsonl` with the change.
- **Listing pages** go in `src/lib/listing/corpus/cases/` (see its [README](src/lib/listing/corpus/README.md)).

## Reporting expected vs actual

Say what you pasted, what VinVerdict said, and what it should have said and why. A sanitized example:

```text
Pasted (seller messages, one at a time):
  1. Zelle me $75.
  2. Then I'll send you the address.

Expected: Stop before proceeding (money asked for before seeing the car, tied to the address).
Actual:   No Stop. The first message was answered as a general scam question and the
          second as small talk, so neither was counted as the seller's words.
Why:      The two messages are one request, split in two.
```

As a test, that becomes:

```ts
const second = routeMessage("Then I'll send you the address.", null, { pending: "Zelle me $75." });
expect(second.kind === "said" && second.demand?.purpose).toBe("address");
```

(This example is the real case pinned in `src/lib/vv-dec17.test.ts`; it passes today.)

## Pull requests

- Open an issue first for anything big.
- Keep `npm test` and `npm run lint` green, and add a test for every rule or parser fix.
- Link an official source for any new fact (`src/lib/sources.ts`).
- Never add a paid service, plan or model: every outside service stays on its free tier.
