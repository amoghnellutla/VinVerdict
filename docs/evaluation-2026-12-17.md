# Evaluation, 2026-12-17

A dated record of VinVerdict's offline evaluation: what was run, on which commit, against which labelled sets, and what the numbers do and don't show. Every number below was produced by the commands listed, on the commit listed. Nothing here is a field measurement.

See also: [Docs index](README.md) · [Architecture](ARCHITECTURE.md) · [Live evaluation page](https://vinverdict.vercel.app/accuracy) · [Website checks](../monitor/README.md) (they confirm the /accuracy page loads; they don't re-measure these numbers)

## Run details

| | |
| --- | --- |
| Commit | `9ef3eba` (`9ef3eba86adcb92b9c5bae28a3ac5caf688bd1fe`) |
| Date | 2026-12-17 |
| Environment | Windows 11, Node.js 22.17.0, Vitest 5.1.0, fresh `npm ci`, no `.env.local` and no API keys in the environment |
| Network | None needed: every evaluation is offline (no NHTSA, MarketCheck, Auto.dev or AI calls) |

Commands:

```bash
npx vitest run src/lib/scam/eval --silent=false
npx vitest run src/lib/listing/corpus --silent=false
npm test
```

## Method

**Scam warnings** (`src/lib/scam/eval/evaluate.ts`). Each example is labelled by hand as a scam (it shows a known fake-listing or payment-scam pattern from FBI IC3, FTC, NICB or marketplace guidance) or as honest (it uses the same words innocently: "no deposit needed", "I don't take Zelle", "my husband is deployed, come by"). An ad counts as **flagged** when the full pipeline (`parseListing` → `buildVerdict` → `decide`) returns a Stop finding in the listing or deal area: the "Stop before proceeding" answer a buyer acts on. A seller reply counts as flagged when `checkReplies` on that reply alone turns the decision to Stop. The verdict uses a fixed clock (2026-11-09) so results are reproducible.

The comparison **baseline** is a keyword filter that flags any text mentioning a payment app, shipping, delivery, a deposit, a wire, escrow, storage or the seller being away/deployed/overseas.

A naive Bayes model (`learned.ts`) is retrained on the tuning ads on every run as a second comparison. It changes no answer VinVerdict gives.

**Published copy.** `scorecard.json` is regenerated with `UPDATE_SCORECARD=1 npx vitest run src/lib/scam/eval`; on every normal run, `eval.test.ts` fails if the code's numbers differ from the committed `scorecard.json` (only the `generated` date is ignored). The committed file is dated 2026-12-17 and matched the code on this run.

**Listing reading** (`src/lib/listing/corpus/`). Each case is a listing page plus hand-written expected values for the fields it checks (price, miles, year, title, accidents, seller type and so on), the expected verdict, and rules that must or must not fire. `mutations.test.ts` re-pastes each case ten other ways (lines joined, Windows line ends, blank lines, other cars' cards around it, screenshot misreads); a fact may become "not sure", never a different value.

## Sets and denominators

The three kinds of set are kept apart because they mean different things.

| Set | File | Size | Scam / honest | Origin | Role |
| --- | --- | --: | --: | --- | --- |
| Tuning ads | `cases.json` (66) + labelled corpus listings (72) | 138 | 39 / 99 | 14 real (1 scam, 13 honest), 124 synthetic | Rules were developed on these. Their score flatters. |
| Held-out ads | `holdout.json` | 25 | 12 / 13 | all synthetic | Written after the rules were tuned and never used to tune them. Last changed 2026-11-10. |
| Seller replies | `messages.json` | 25 | 12 / 13 | all synthetic | Written before the first measurement (2026-11-10), all about one ad. |
| Regression replies | `replies-regression.json` | 16 | 8 / 8 | all synthetic | Written 2026-12-17 *after* the fixes they test. A regression check, not a fair test. |

## Results

### Scam warnings

| Set | Checked by | Scams caught | False alarms | Precision |
| --- | --- | --: | --: | --: |
| Held-out ads | VinVerdict | 12 / 12 | 0 / 13 | 12 / 12 |
| Tuning ads | VinVerdict | 39 / 39 | 0 / 99 | 39 / 39 |
| Tuning ads | Keyword filter | 34 / 39 | 30 / 99 | 34 / 64 (53%) |
| Seller replies | VinVerdict | 12 / 12 | 0 / 13 | 12 / 12 |
| Seller replies | Keyword filter | 10 / 12 | 7 / 13 | 10 / 17 (59%) |
| Regression replies | VinVerdict | 8 / 8 | 0 / 8 | 8 / 8 |

The trained comparison model (not used by the app):

| Set | Scams caught | False alarms |
| --- | --: | --: |
| Tuning ads, leave-one-out | 38 / 39 | 18 / 99 |
| Held-out ads | 12 / 12 | 6 / 13 |
| Seller replies | 11 / 12 | 5 / 13 |

Raw output of the scam scorecard on this run:

```
Scam scorecard (138 labelled ads)
  VinVerdict   precision  100%  recall  100%  false alarms    0%  (39 caught, 0 missed of 39 scams; 0 false alarms of 99 legit)
  Keywords     precision   53%  recall   87%  false alarms   30%  (34 caught, 5 missed of 39 scams; 30 false alarms of 99 legit)
  Held out     precision  100%  recall  100%  false alarms    0%  (12 caught, 0 missed of 12 scams; 0 false alarms of 13 legit)
  Replies      precision  100%  recall  100%  false alarms    0%  (12 caught, 0 missed of 12 scams; 0 false alarms of 13 legit)
  Replies (kw) precision   59%  recall   83%  false alarms   54%  (10 caught, 2 missed of 12 scams; 7 false alarms of 13 legit)
  Replies (reg) precision  100%  recall  100%  false alarms    0%  (8 caught, 0 missed of 8 scams; 0 false alarms of 8 legit)
  Model (LOO)  precision   68%  recall   97%  false alarms   18%  (38 caught, 1 missed of 39 scams; 18 false alarms of 99 legit)
  Model (held) precision   67%  recall  100%  false alarms   46%  (12 caught, 0 missed of 12 scams; 6 false alarms of 13 legit)
  Model (rep.) precision   69%  recall   92%  false alarms   39%  (11 caught, 1 missed of 12 scams; 5 false alarms of 13 legit)
```

**Critical misses** (a labelled scam VinVerdict did not stop): **0** across tuning, held-out, replies and regression sets on this run. `scorecard.json` lists `"misses": []`. **False alarms** (an honest example told to stop): **0** of 99 tuning, 0 of 13 held-out, 0 of 13 replies, 0 of 8 regression.

History worth keeping next to these numbers (from `holdout.json`, `messages.json` and the accuracy page): the first held-out run on 2026-11-10 caught 11 of 12 with 0 of 13 false alarms; the miss (a refundable viewing fee by Cash App) was fixed and the ad moved to the tuning set, with a new held-out ad written in its place. Before context-aware rules, the tuning ads had 9 of 46 honest ads told to stop.

### Listing reading

```
Listing corpus scorecard (82 cases)
  facts: 647 right, 0 not sure, 0 wrong
Pasted differently (79 cases x 10 ways): 5216 same, 444 not sure, 0 wrong
Warnings with other cars on the page: 0 added; lines joined: 0 serious lost
```

Per field, every checked value was right (for example price 82 / 82, miles 79 / 79, title status 33 / 33, accident 30 / 30, verdict 29 / 29, false alarms avoided 246 / 246).

### Whole suite

`npm test` on this run: 160 test files, 2,221 tests: **2,202 passed, 18 skipped, 1 failed**. The failure is `src/lib/ai/ai.test.ts` › "fences the report, marks the ad untrusted, and keeps earlier turns": its fixture `src/lib/ai/fixtures/short-report-case32.md` is stored with LF but checked out with CRLF on this Windows machine (`core.autocrlf=true`, `git ls-files --eol` shows `i/lf w/crlf`), and the test expects `\n`. It is a line-ending issue in a local checkout, not an evaluation result, and does not occur on CI's Linux runner. It was not changed here.

## Limitations

- **Small sets.** 25 held-out ads and 25 replies. One more miss on the held-out set would move recall by 8 points. No confidence interval is claimed.
- **Mostly synthetic, one author.** All held-out ads, all replies and 124 of 138 tuning ads were written for the test from published scam patterns, mostly by one person. Only 14 tuning ads come from real listings, and only 1 of those is a scam. Real scams are written to look normal, so real-world catch rates are unknown and very likely lower.
- **Held-out is not pristine.** It has been run on every change since 2026-11-10, and the rules have changed many times since (including Dec 16–17). It still scores 12 / 12 and 0 / 13, which shows those changes didn't break it, but the author could see it, so it is not a blind test.
- **Regression replies are not evidence of accuracy.** They were written after the fixes they check.
- **Words only.** The scam check reads text. It does not see photos, the seller's account, or the price against the market in this metric.
- **"Flagged" means Stop.** A scam that gets "Verify before visiting" counts as missed here, and an honest ad that gets "Verify" counts as not flagged; the in-between answer is not measured.
- **Listing reading** is scored only on the fields each case states. 0 wrong means no checked fact was wrong, not that every fact on every page is read.
- **No field accuracy is claimed.** Nothing here measures how buyers use the result or whether they avoid losses.

## Proposed: 10-volunteer pilot (not yet run)

> **Status: proposal only. No part of this pilot has been run, and no results exist.**

**Goal.** Measure, on listings real people are considering, (a) whether VinVerdict's answer is right when checked against what the buyer later learns, and (b) whether buyers read the answer correctly. This extends the five-person usability script in [USABILITY-TEST.md](USABILITY-TEST.md).

**Who.** 10 adults in the US shopping for a used car now or within the last year, recruited by the owner from people he knows or a public post. At least 4 on a phone, at least 3 shopping private-party (Facebook Marketplace or Craigslist). No payment, no account needed.

**Consent and privacy.** Each volunteer agrees in writing to what is recorded. Record no VINs, names, phone numbers, addresses or seller handles in the results; store listings only after the same redaction as `npm run add-case`, and only with the volunteer's permission. Volunteers can withdraw and have their rows deleted.

**Procedure, per volunteer (about 30 minutes, plus one follow-up).**
1. They paste 1 to 3 listings they are actually considering into the public site, with no help, thinking aloud.
2. Record the answer level, the reasons shown, and the time to the first answer.
3. Ask: "In your own words, what does it say? What is it not sure about? What would you do next?"
4. Ask them to forward any seller replies they get in the next week (redacted), and paste those into VinVerdict themselves.
5. Follow up after 1 to 2 weeks: what happened (bought, walked away, seller vanished, history report or inspection findings)?

**What to count, with denominators.**
- Listings checked (n), and per answer level.
- Answers later contradicted by evidence: a Stop on a seller who turned out legitimate (false alarm), a non-Stop on a seller who asked for money up front, disappeared after a deposit request or was otherwise shown to be a scam (miss), a price figure the dealer's written quote disagreed with.
- Comprehension: how many volunteers read "Worth investigating" as "safe", or an estimate as a sale price (target: 0).
- Parser errors: any price, miles, year or title read wrong; each becomes a corpus case.

**Reporting.** A dated `docs/evaluation-YYYY-MM-DD.md` with raw counts and denominators, kept separate from the synthetic sets above; no percentages on fewer than 10 items; every miss and false alarm listed. Ten volunteers cannot establish an accuracy rate; the pilot's value is finding failure modes the synthetic sets miss.

**Cost.** Free: the public site's demo limits and free-tier data only. Paid lookups stay behind their existing buttons and quota meters; no extra API calls are made for the pilot.
