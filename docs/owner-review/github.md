# GitHub presentation: drafts for the owner's review

*Prepared 2026-12-17 from the repo at `9ef3eba` and a read-only `gh repo list`. Nothing here has been applied: no settings, pins, profile, release or tag were changed. Edit freely; every claim should stay checkable.*

## 1. Profile README (`amoghnellutla/amoghnellutla`)

```markdown
### Hi, I'm Amogh

I build security and consumer-protection tools that show their evidence.

**[VinVerdict](https://github.com/amoghnellutla/VinVerdict)** ([live](https://vinverdict.vercel.app)): reads a used-car listing and the seller's replies,
explains which dealer charges apply, and pauses price advice when the evidence conflicts. Deterministic rules with named
sources, a labelled scam/honest evaluation with a held-out set, and an offline test suite anyone can run with no keys.

**[breachgraph](https://github.com/amoghnellutla/breachgraph)**: links Semgrep, Gitleaks, Trivy, Checkov and zizmor
findings into attack paths across code, Kubernetes, cloud IAM and GitHub Actions.

**[Trustsoc](https://github.com/amoghnellutla/Trustsoc)**: evidence-based SOC automation.

Languages in these projects: TypeScript (Next.js), Python, Go, SQL (Postgres/Supabase).
```

(The breachgraph and Trustsoc lines are taken from those repos' own descriptions; check them against the code before publishing.)

## 2. Bio (160 characters max)

> Building security and consumer-protection tools that show their evidence. VinVerdict: used-car listing and scam checks, publicly evaluated.

(Under 160 characters. Adjust the first words to your actual role.)

## 3. VinVerdict repo About text

Current: "Free used car checker: paste a Facebook Marketplace, Craigslist or dealer listing (or a VIN) to see scam warning signs, a fair price, NHTSA recalls and what to check before you buy. Every fact linked to its source."

Suggested (shorter, matches the new README's lead):

> Reads a used-car listing and the seller's replies: which dealer charges apply, scam warning signs, NHTSA recalls. Pauses price advice when evidence conflicts. Every fact linked to its source.

Website: keep `https://vinverdict.vercel.app`. Topics: the current 20 are fine; `dealer-fees` would describe the new work if a slot is wanted.

## 4. Pinning order (advice)

Public repos found: VinVerdict, breachgraph, Trustsoc, ddos-attack-prediction, Byzantine-Fault-Tolerant-IDS, ftnt-smoke-test-evidence.

1. **VinVerdict**: live product, CI and CodeQL, dated evaluation, case study.
2. **breachgraph**: the strongest security-tooling project by description.
3. **Trustsoc**
4. **Byzantine-Fault-Tolerant-IDS**
5. **ddos-attack-prediction**: its description claims "98%+ accuracy". Before pinning, consider giving that number a denominator and a test-set description, the same standard VinVerdict now follows.
6. Leave **ftnt-smoke-test-evidence** unpinned: it has no description, and its purpose isn't clear from the listing.

Private repos `VinVerdict-page-unused` and `vinverdict-Archive` are not visible to others and need nothing.

## 5. Draft release note

> Not created. If you publish it, create the tag yourself (for example `v0.2.0`; `package.json` says `0.1.0` and there are no tags yet).

### Dealer fee breakdowns and seller conversation checks

This release covers the Dec 16–17 review work on the public checker. Each item is in the commit log; the logic is pinned in `src/lib/vv-regression.test.ts`, `src/lib/vv-dec17.test.ts` and `src/lib/vv-master.test.ts`, which run offline with no keys.

**Dealer fees and the real price**
- A required down payment, the doc fee and a mandatory dealer package the ad excludes are added up: the Civic example's advertised $16,995 becomes $22,284 before tax and registration. An optional or included package adds nothing, a repeated line counts once, and a package whose status isn't stated is asked about, never added. (`6ea54d5`)
- A seller saying the required package was removed shows a separate, seller-reported total next to the ad's, once, with Undo. (`9ef3eba`)
- A conditional price shows one total, with its breakdown one click away. (`9ef3eba`)
- The price rule counts the dealer's fee the same way as the rest of the page; the price box's doc charge and prices with conditions are read correctly. (`3b47606`, `2ba2c76`)

**Seller conversation checks**
- A demand for money before viewing gets the same Stop whether pasted raw or as "the seller said", including slang, split lines and Spanish. A buyer's own question or a denial raises nothing, and "These were my words" undoes it. (`b504b53`)
- A request split over two messages ("Zelle me $75." then "Then I'll send you the address.") is the same Stop as one message. "Zelle is available after the purchase." is not. (`6ea54d5`; write-up: `docs/case-study-split-payment.md`)
- Inspection answers are read in order and the latest decides: refused, then allowed, is a check; refused again, or allowed only after paying, is a Stop. (`23581c7`, `6ea54d5`)
- A seller's conversation is kept per ad and seller, not per VIN, and a one-line "Seller: …" message survives a reload. (`3b47606`)

**Disputed mileage**
- A reading that disagrees with the ad pauses every price figure (fair range, offer, walk-away, Deal finder, report) while the asking price stays; the header says "Mileage disputed, pricing paused". Another car's or a part's miles never count, and a sequence like 198k → 148k → 198k is kept whole. (`b504b53`, `23581c7`, `6ea54d5`)
- Odometer shorthand ("reads 198k, not 98k") and kilometers are understood; "I meant $12k, not $13k" is a price, not miles. (`9ef3eba`)

**The result page**
- One decision on top with up to three reasons and one action; the evidence sits in closed rows; the first screen's action comes from the state (payment demand, VIN mismatch, disputed miles, unclear price, then history or inspection). (`3b47606`, `9d8bb32`, `9ef3eba`)
- The ad's own words are kept: "accident or damage" stays that, multiple owners is shown with no made-up count. (`06a9e1a`)

**Evaluation**
- Seller replies from the review's regression list are a separate scorecard row, labelled as a regression check written after the fixes (8 / 8 caught, 0 / 8 false alarms). (`23581c7`)
- Dated evaluation: `docs/evaluation-2026-12-17.md`.

**Limitations**
- The scam numbers come from small, mostly synthetic sets (held-out: 12 scams, 13 honest ads; all synthetic). Real-world accuracy is unknown and likely lower.
- The fee breakdown reads what the ad says. The dealer still has to confirm the final cash price in writing.
- Price checks and listing history depend on free-tier data and are rationed.
- Owner-only experiments from the same days (accounts and the Hunt Pass plan, Auto search, the PC collector) are not part of this release.

## Notes for the owner

- On Dec 16 the license was briefly changed to all-rights-reserved (`9fee007`) and restored to MIT the same day (`ecddf4f`). A release dated after `ecddf4f` is MIT throughout.
- The README now links `https://vinverdict.vercel.app/examples`, which is being built in parallel. Check it is live before publishing the README or the release.
