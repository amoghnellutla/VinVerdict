<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/night-drive/still.png">
  <img width="100%" src="docs/night-drive/drive.gif" alt="VinVerdict. A mint-green car crosses a bridge at sunset.">
</picture>

<h1 align="center">Is this used car worth the trip?</h1>
<p align="center">Paste a listing, screenshots or a VIN. Check the price, spot red flags and decide what to ask next.</p>
<p align="center"><strong><a href="https://vinverdict.vercel.app/">Check a car free ↗</a></strong>　 ·　 <a href="https://vinverdict.vercel.app/deal">Check a dealer quote</a>　 ·　 <a href="https://vinverdict.vercel.app/accuracy">See the tests</a></p>

<p align="center">
  <a href="https://github.com/amoghnellutla/VinVerdict/actions/workflows/ci.yml"><img src="https://github.com/amoghnellutla/VinVerdict/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/amoghnellutla/VinVerdict/actions/workflows/codeql.yml"><img src="https://github.com/amoghnellutla/VinVerdict/actions/workflows/codeql.yml/badge.svg" alt="CodeQL"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT"></a>
  <a href="https://vinverdict.vercel.app/accuracy"><img src="https://img.shields.io/badge/evaluation-method%20and%20denominators-4f7fd8" alt="Evaluation: method and denominators"></a>
</p>

## Could you catch it?

[![Today’s practice question. Open Daily Drive for three buyer decisions.](https://amoghnellutla.github.io/VinVerdict/daily.svg)](https://amoghnellutla.github.io/VinVerdict/#challenge)

[Play three cases](https://amoghnellutla.github.io/VinVerdict/#challenge) · [Compare two offers](https://amoghnellutla.github.io/VinVerdict/#compare) · [See recent commits](https://amoghnellutla.github.io/VinVerdict/#build)

<details>
<summary>Try one here. The dealer adds &#36;895 to a &#36;14,200 car. Is it still cheaper than a &#36;14,800 offer with fees included?</summary>

No. The first subtotal is &#36;15,095. The second offer costs &#36;295 less before taxes and registration, assuming the other costs are equal.

</details>

## From the live website

[![Last published check of VinVerdict’s listing input, quote example, car guide and evaluation](https://amoghnellutla.github.io/VinVerdict/status.svg)](https://amoghnellutla.github.io/VinVerdict/#checks)

[Open Night Drive](https://amoghnellutla.github.io/VinVerdict/) · [See the run history](https://github.com/amoghnellutla/VinVerdict/actions/workflows/night-drive.yml) · [Watch real site recordings](#see-it-work) · [How the checks work](monitor/README.md)

The timestamp is the last observation. Treat results older than 90 minutes as stale. A question mark means a step could not be confirmed. Four signed-out page loads, twice an hour; nothing is posted.

## What would you do?

Pick an 8-second story or open the answer below.

<p align="center">
<a href="docs/night-drive/case-0.mp4"><img width="32%" src="docs/night-drive/poster-0.png" alt="Watch Worth the trip? (8 seconds)"></a>
<a href="docs/night-drive/case-1.mp4"><img width="32%" src="docs/night-drive/poster-1.png" alt="Watch Send a deposit? (8 seconds)"></a>
<a href="docs/night-drive/case-2.mp4"><img width="32%" src="docs/night-drive/poster-2.png" alt="Watch Pay &#36;122 twice? (8 seconds)"></a>
</p>

<details>
<summary><strong>The ad says &#36;3,302 below market. What would you ask first?</strong></summary>

<p>The 2016 Camry Hybrid had 107,886 miles. Further down, under Vehicle History Report, the listing said “Accident or Damage Reported.” The discount came from the site’s “Great Price” badge, and it says nothing about the damage. Ask for the history report and the repair invoices before driving out.</p>

</details>

<details>
<summary><strong>The seller wants &#36;500 in gift cards. What gives it away?</strong></summary>

<p>In this example the seller wants gift card codes before a viewing. Stop here. Don’t send money or codes. Even a real VIN can be copied into a fake listing.</p>

</details>

<details>
<summary><strong>The price says &#36;14,998. Where did the &#36;122 go?</strong></summary>

<p>The Camry’s listing price was &#36;14,876. Add &#36;85 for document preparation and &#36;37 for electronic filing and you get &#36;14,998. Both fees are already included. Ask for a written total with taxes and registration.</p>

</details>

*Illustrated examples. The Camry numbers come from one real Autotrader listing, kept as a parser test case ([case 82](src/lib/listing/corpus/cases/82-autotrader-camry-hybrid-doc-charge.txt)). The seller message is fictional.*

<p align="center">
  <a href="https://vinverdict.vercel.app"><img src="docs/images/banner.png" alt="VinVerdict: is this used car worth it? A real 2021 Toyota Camry checked (verdict: Verify before visiting, with three reasons and one next step) next to a scam ad on a phone (verdict: Stop before proceeding)" width="100%"></a>
</p>

### A used-car listing says $16,995. The fine print brings it to **$22,284 before tax and registration**.

VinVerdict reads the listing and the seller's replies, explains which charges apply, and pauses price advice when the evidence conflicts.

**[Try VinVerdict](https://vinverdict.vercel.app/)** · [Try the examples](https://vinverdict.vercel.app/examples) · See the logic tests ([vv-master](src/lib/vv-master.test.ts), [vv-dec17](src/lib/vv-dec17.test.ts)) · [Architecture](docs/ARCHITECTURE.md) · [Evaluation](https://vinverdict.vercel.app/accuracy) · [Security](SECURITY.md)

**Where the extra $5,289 comes from**

| Line in the ad | Amount |
| --- | --: |
| Advertised price (the balance after a required down payment) | $16,995 |
| + Required down payment | $2,995 |
| + Documentation fee | $799 |
| + Mandatory dealer-installed protection package, not included | $1,495 |
| **= Required before tax and registration** | **$22,284** |

Change *mandatory* to *optional* and the required subtotal falls to $20,789. The dealer still needs to confirm the final cash price in writing.

<details>
<summary>The full example listing (fictional dealer, no VIN)</summary>

```text
2020 Honda Civic LX
Garden Example Motors | Newark, NJ
48,211 miles
$249/mo for 72 months
$2,995 down payment
Was $18,995
Internet Price $16,995
The advertised price of $16,995 is the remaining balance AFTER a required down payment of $2,995. Documentation fee $799 extra. Tax and registration extra.
Mandatory dealer-installed protection package $1,495 not included in advertised price.
```

The same text is a test fixture: `src/lib/vv-master.test.ts` and `src/lib/vv-dec17.test.ts` check the $22,284 total, the $20,789 optional-package total, that a repeated package line counts once, and that a package whose status isn't stated is asked about, never added.

</details>

**For developers:** [Run it yourself](#run-it-yourself) · [Contributing](CONTRIBUTING.md) (offline tests, no keys) · [Architecture](docs/ARCHITECTURE.md) · [Evaluation, 2026-12-17](docs/evaluation-2026-12-17.md) · [Security](SECURITY.md) · [Scope and change log](docs/PLAN.md)

## See it work

<p align="center">
  <img src="docs/images/demo.gif" alt="Walkthrough on the live site in 10 captioned steps: paste a listing or try an example; a real 2021 Toyota Camry dealer ad gets Verify before visiting with three reasons; the report rows; the VIN's past listings; the price range and offer; the seller's new price typed in and the report updating; a scam ad gets Stop before proceeding; and the result on a phone" width="100%">
</p>

<p align="center"><sub>Recorded on the live site with its built-in examples: a real Camry dealer listing, a typical Facebook scam ad and a private-seller Accord on a phone.</sub></p>

Paste a listing from Facebook Marketplace, Craigslist, Autotrader, Cars.com or a dealer's site, a few screenshots, or just the VIN. You get one of four answers (**Stop before proceeding**, **Verify before visiting**, **Worth investigating**, **More information needed**), up to three reasons, and one next step. Every fact links to its source. The answer comes from fixed rules, not a chatbot, so the same listing always gets the same answer.

## Honest by design

> [!IMPORTANT]
> A tool that sounds sure when it isn't does more harm than one that says "not checked". So VinVerdict:
> - **never says a car is safe.** The best answer is "worth investigating", with what's still unknown;
> - **never clears a car's history from listing data.** Only a history report you attach can;
> - **names what every number rests on:** a price check by VIN, one by year, model and miles, or a value you typed in yourself;
> - **says "not sure" instead of guessing** when an ad gives two prices or two mileages, and pauses the fair price, offer and walk-away while the miles are disputed;
> - **doesn't replace a mechanic** or seeing the title in person;
> - **never opens a link you paste** and never logs in to anyone's Facebook.

**Limitations.** It only sees the words and the public records it can reach. A scam written to sound normal, with stolen photos and a fair price, can pass. Most scam test ads are written from published FBI, FTC and NICB patterns, not collected from real scams, so real-world accuracy is unknown and likely lower than the numbers below. Price checks and listing history depend on free-tier data feeds and are rationed. US cars only; the rules were built around Toyota and Honda listings.

**Public vs experimental.** Everything above runs on the public site with no account. The browser extension (Lens), Auto search and the AI analyst on every check are experimental and run only on the owner's account (see [Experimental](#experimental-owner-account-only) below).

## Accuracy: measured, with denominators

Every ad is labelled by hand as a scam or as an honest ad that uses the same words innocently ("no deposits", "I don't take Zelle", "I'm stationed at the base, come see it"). A warning counts when VinVerdict says **Stop before proceeding** because of the listing or the payment. The tests check that these numbers match the code on every change. Dated write-up: [docs/evaluation-2026-12-17.md](docs/evaluation-2026-12-17.md); live page: [/accuracy](https://vinverdict.vercel.app/accuracy).

| Set | Scams caught | False alarms on honest examples |
| --- | :-: | :-: |
| **Held-out ads** (written after the rules were tuned, never used to tune them) | 12 / 12 | 0 / 13 |
| Tuning ads (the rules were developed on these, so this flatters) | 39 / 39 | 0 / 99 |
| A keyword filter on the tuning ads (payment app, shipping, deposit, away) | 34 / 39 | 30 / 99 |
| Seller replies (written before the first measurement) | 12 / 12 | 0 / 13 |
| The keyword filter on the same replies | 10 / 12 | 7 / 13 |

Of the 138 tuning ads, 14 come from real listings (1 scam, 13 honest); the rest are written for the test. These are small, mostly synthetic sets: they show the rules behave as designed on these examples, not how often they are right on real listings.

**Regression checks, kept separate.** 16 seller replies from the Dec 16 review (8 scam, 8 honest) were written *after* the fixes they test: 8 / 8 caught, 0 / 8 false alarms. That shows the fixes hold; it is not a fair test.

**Reading listings:** 82 listing pages are checked fact by fact (real pages from Facebook, Craigslist, Autotrader, Cars.com and dealer sites, plus stress-test layouts): 647 facts right, 0 wrong. 79 of them are also pasted ten other ways (lines joined, other cars around it, screenshot misreads like "$1O,995"): 5,216 the same, 444 "not sure", 0 wrong.

## What stays on your device

- **Kept in your browser only:** what you tell VinVerdict about a car (seller replies, prices, corrections) and the follow-up conversation, for 7 days per ad and seller; My list; walk-around marks; walk-around photos (in IndexedDB, never uploaded); your ZIP for tax estimates; dealer papers you compare. Clearing site data removes them.
- **Read on your device:** screenshots and the door-sticker barcode (tesseract.js and zxing-wasm, self-hosted). Seller messages you type or paste are checked in the browser.
- **Sent to the VinVerdict server to be checked, not saved by VinVerdict for visitors:** the listing text or VIN you paste. The VIN goes to NHTSA and FuelEconomy.gov; a price check you press sends the car's details to MarketCheck and Auto.dev.
- **Sent to a free AI service only when an AI feature runs** (asking a question, reading a history report or a dealer's paperwork closely): the text with phone numbers and email addresses removed, to GLM, Gemini or Groq.
- **Cloudflare Turnstile** runs the "I'm human" check before rationed lookups.
- **Stored on the server:** a salted one-way hash of a visitor's IP with daily counts, for rate limits. For the owner's account only, cars saved to My cars (including the listing text) in Supabase, behind row-level security.

<details>
<summary><b>The full tour: the answer, the evidence and what each check covers</b></summary>

<table>
<tr>
<td width="50%"><img src="docs/images/verdict-real.png" alt="A real 2021 Toyota Camry: Verify before visiting, three numbered reasons, a Message the dealer button"></td>
<td width="50%" valign="middle">

### Four answers, each with one next step

- **Stop before proceeding:** a known scam pattern or a serious problem (a branded title, a rolled-back odometer, a VIN that isn't this car, a deposit demanded before you see it)
- **Verify before visiting:** settle these points with the seller before you travel or pay
- **Worth investigating:** nothing wrong found yet, and here's what's still unknown
- **More information needed:** no VIN and no price to check

Every serious finding is named on top, even past the first three reasons.

</td>
</tr>
<tr>
<td width="50%" valign="middle">

### The evidence, folded away

Under the answer, the report is a short list of rows: History & title, Price & fees, the dealer's numbers, safety and reliability (with the hybrid battery on a hybrid), the car and its VIN, the seller or dealer, Before you buy, and Sources. Each shows its finding in one line and opens to the evidence. A serious seller warning moves its row to the top and opens it. Print opens everything.

</td>
<td width="50%"><img src="docs/images/rows.png" alt="The report rows, closed: History & title (Check), Price & fees (OK so far), Dealer's numbers & financing, Safety & reliability, The car & its VIN, Dealer & delivery, Before you buy, Sources"></td>
</tr>
<tr>
<td width="50%"><img src="docs/images/assistant.png" alt="He'd take 9,400 cash: the asking price and the out-the-door total update across the page, with Undo"></td>
<td width="50%" valign="middle">

### Tell it what you learn

Type what the seller said, or paste their messages, a Carfax or the dealer's paperwork, and the whole report updates, with Undo. A new price changes the offer and the total; "Seller: I need a $500 deposit on Zelle first" turns the answer to Stop, and it stays that way when you come back. A request split over two messages ("Zelle me $75." then "Then I'll send you the address.") gets the same Stop. What you add is kept for that ad and that seller on your device, so another seller's ad for the same car starts clean.

</td>
</tr>
</table>

### What it checks

| Question | What you see |
| --- | --- |
| **Is this ad a scam?** | Deposits before viewing, gift cards, wire transfers, "the car is with a shipping company", a seller who's away, curbstoners posing as owners, a title in someone else's name, an email hidden from the site's filters, a price too good to be true. It reads context: "send $200 by Zelle to hold it" is a warning, "no deposit needed, pay at the bank" isn't. English and Spanish.<br><sub>Based on FBI, FTC and NICB guidance ([each sign](https://vinverdict.vercel.app/scam-signs))</sub> |
| **Is the VIN real, and is it this car?** | The check digit, then year, make, model and engine compared with the ad. A typo like the letter O for zero is caught and corrected.<br><sub>NHTSA vPIC</sub> |
| **What will I really pay?** | The price with the dealer's own fees counted once (doc, e-filing, processing), required down payments and mandatory add-ons the ad excludes, and a warning when the price only holds with money down, the dealer's financing or a trade-in. Then the out-the-door total with your state's tax and fees.<br><sub>The ad's own price box · state tax tables</sub> |
| **Is the price fair?** | A fair range adjusted for miles, seller type and this car's history, an opening offer and a walk-away price, with what the number rests on. A hybrid is priced only against hybrids. Ranked against similar cars for sale across the US in the **Deal finder**.<br><sub>Similar cars for sale (MarketCheck, Auto.dev)</sub> |
| **Where has it been before?** | Past listings available from connected sources, with dealer, dates, prices and miles. Flags odometer drops, quick resales and two sellers at once.<br><sub>MarketCheck, Auto.dev</sub> |
| **Are the dealer's numbers right?** | Attach the buyer's order, contract or a texted quote (PDF, photo or text, English or Spanish). Every line is marked right, wrong, remove or "check this": add-ons to refuse, a price above the ad, a payment above the loan math, a doc fee over the state cap. Then a target out-the-door price and a message to send. Also at [/deal](https://vinverdict.vercel.app/deal).<br><sub>FTC, CFPB, state doc-fee laws</sub> |
| **Recalls and safety** | Model-year recalls ("don't drive" and "park outside" marked), crash-test stars, owner complaints, and a link to check this VIN's open recalls.<br><sub>NHTSA</sub> |
| **What breaks next at these miles?** | For a Camry Hybrid or Accord Hybrid: what owners of that model year report to NHTSA around this car's miles, and the maker's own service bulletins, as a list for your mechanic.<br><sub>NHTSA complaint and bulletin files</sub> |
| **Hybrid battery** | How much of the maker's hybrid battery warranty is left, from the published terms, and what to have checked when it's over.<br><sub>Toyota and Honda warranty terms</sub> |
| **Is the seller's story changing?** | Paste their replies or chat screenshots: deposit requests, shipping stories, refused inspections, changed miles, title or accident claims, each with a safe reply to copy. Two different mileages are both kept until an odometer photo settles it, and price advice pauses meanwhile.<br><sub>Read on your device</sub> |
| **At the car** | Scan the door-sticker barcode, photograph the windshield plate and the title: VinVerdict checks that all three match the ad and reads the title for brands (salvage, rebuilt, flood, "not actual mileage"). A walk-around list for this exact car works even with weak signal in a driveway.<br><sub>Read on your phone</sub> |
| **Are the photos really this car?** | One-tap reverse image search to find them in an older or faraway ad.<br><sub>Google Lens, Bing</sub> |
| **Stolen or a total loss?** | The free NICB VINCheck, one click away. Its result counts as proof once you paste it.<br><sub>NICB</sub> |

<table>
<tr>
<td width="50%"><img src="docs/images/price.png" alt="Price & fees, open: fair range, opening offer, walk-away price and the similar cars behind it"></td>
<td width="50%"><img src="docs/images/listing-history.png" alt="Listing history of the VIN: dealers, dates, prices and miles since 2021"></td>
</tr>
<tr>
<td width="50%"><img src="docs/images/knows.png" alt="Before you buy: what's known about the car and a button for each missing piece"></td>
<td width="50%" align="center"><img src="docs/images/phone.png" alt="VinVerdict home page on a phone" width="46%">&nbsp;<img src="docs/images/phone-verdict.png" alt="Stop before proceeding on a phone" width="46%"></td>
</tr>
</table>

**Also on a result:** a ready-to-send message for the seller, an inspection list for your mechanic, buying-day steps, a full report to download or print, and **My list** to save and compare cars on your device. Selling your own car? Switch to **It's mine** for its value and checks on buyers' messages for overpayment and fake-shipper scams.

</details>

## How it works

<p align="center">
  <img src="docs/images/how-it-works.png" alt="How it works: the listing is read, then checked by scam rules, NHTSA and market data; what you learn later also goes in; fixed rules decide one answer: Stop before proceeding, Verify before visiting, Worth investigating or More information needed, with up to three reasons, one action and every source" width="100%">
</p>

**Why rules and not a chatbot?** A chatbot asked "is this a scam?" can answer differently each time, rarely shows its evidence and can't be measured. Every VinVerdict warning is a deterministic rule with a named source, so it's repeatable, scored against labelled ads and free to run.

**Where AI fits.** AI is used only where it helps (open questions, reading a pasted history report or a dealer's paperwork), only free models, and its answer is checked against the page: one with a number or link that isn't there is thrown away.

<details>
<summary><b>Under the hood</b></summary>

- **Stack:** Next.js 16 (App Router, Cache Components, React 19, TypeScript, Tailwind CSS 4) on Vercel; Supabase (Postgres with row-level security on every table, Auth with TOTP two-step login); Cloudflare Turnstile; tesseract.js and zxing-wasm self-hosted for on-device screenshot and barcode reading; a Go engine for "What breaks next".
- **Deterministic decision engine:** listing parser, scam rules and price check feed one pure `decide()` function that runs in the browser, so anything the buyer adds updates the answer instantly. Details: [ARCHITECTURE.md](docs/ARCHITECTURE.md).
- **Tested like a product:** 2,200+ Vitest tests, a hand-labelled listing corpus scored fact by fact on every run, mutation tests that paste each listing ten other ways, and labelled scam/honest datasets with a held-out set.
- **Secure by default:** strict CSP, server-only keys, validated inputs, rate limits, quota meters that fail closed, CI with CodeQL and Dependabot, and an attack test suite in [security-tests/](security-tests/). See [SECURITY.md](SECURITY.md).
- **Never costs money:** every outside service stays on its free tier; paid data lookups are metered and refused before a free quota runs out, and the AI client only calls models on a free-model list.

</details>

## Experimental (owner account only)

<details>
<summary>Being tested on the owner account, not available on the public site</summary>

**Lens**, a browser extension that checks listings as you browse Facebook Marketplace, Craigslist, Autotrader, CarGurus, Cars.com and more; **Auto search**, which hunts for the car you want and only alerts you to clean-title deals worth your time; and the free AI analyst that writes the verdict from the same evidence, fact-checked by code.

</details>

## Run it yourself

You need Node.js 20.9+ (22 recommended). The tests run offline with no keys:

```bash
git clone https://github.com/amoghnellutla/VinVerdict.git
cd VinVerdict
npm ci
npx vitest run src/lib/vv-dec17.test.ts   # one logic suite, offline
npm test                                   # everything, offline
```

To run the site you also need a free [Supabase](https://supabase.com) project:

```bash
cp .env.example .env.local     # fill in what you have (see below)
npm run dev                    # http://localhost:3000
```

<details>
<summary><b>Settings and commands</b></summary>

| Setting in `.env.local` | Needed for | Where to get it |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Starting the app (saved cars, visitor limits) | [Supabase](https://supabase.com) free project |
| `MARKETCHECK_API_KEY` | Price check and listing history | [MarketCheck](https://www.marketcheck.com/apis) free plan |
| `AUTODEV_API_KEY` | Live listing lookup and photos | [Auto.dev](https://www.auto.dev/) free plan |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | The "I'm human" check | [Cloudflare Turnstile](https://dash.cloudflare.com/sign-up) (free) |
| `GUEST_HASH_SALT` | Hashing visitor IPs for rate limits | Any 64 random hex characters |

Without the listing-API keys, everything except the price and history lookups still works. Step-by-step setup, including the database tables: [docs/SETUP.md](docs/SETUP.md).

| Command | What it does |
| --- | --- |
| `npm run dev` | Local site with hot reload |
| `npm test` | All tests, offline (add `--silent=false` to see the parser and scam scorecards) |
| `npm run lint` / `npx tsc --noEmit` | Lint / type-check |
| `npm run build` then `npm start` | Production build, run locally |
| `npm run add-case -- --name <name> --label scam\|honest --file listing.txt` | Add a listing to the labelled dataset (phone numbers and emails removed) |
| `npm run retrain` | Retrain the model, refresh the scorecard and the dataset, run every test |

</details>

## Help improve it

The most useful thing you can send is a listing VinVerdict got wrong. See [CONTRIBUTING.md](CONTRIBUTING.md) for the offline test workflow and fixture rules.

- **[It got a listing wrong](https://github.com/amoghnellutla/VinVerdict/issues/new?template=wrong-answer.yml):** a wrong price, miles or year, a missed scam sign or a false alarm. It becomes a test case, so the mistake can't come back.
- **[Suggest an improvement](https://github.com/amoghnellutla/VinVerdict/issues/new?template=idea.yml):** a check it should do, something confusing, or a free official data source it should use.
- **Pull requests:** open an issue first for anything big, keep `npm test` and `npm run lint` green, add a test case for a rule or parser fix, and link a source for any new fact.
- **Security problem?** Please [report it privately](https://github.com/amoghnellutla/VinVerdict/security/advisories/new).

## License

[MIT](LICENSE). Data from NHTSA, FuelEconomy.gov, MarketCheck and Auto.dev stays under its providers' own terms.

<sub>VinVerdict is an independent project, not affiliated with NHTSA, the FBI, the FTC, NICB, Carfax, AutoCheck, MarketCheck, Auto.dev or any carmaker. It gives information, not legal or financial advice. Always see the car, the title and the seller in person, and have an independent mechanic inspect it before you pay.</sub>
