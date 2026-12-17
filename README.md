<p align="center">
  <a href="https://vinverdict.vercel.app"><img src="docs/images/banner.png" alt="VinVerdict: is this used car worth it? A real 2021 Toyota Camry checked (verdict: Verify before visiting, with three reasons and one next step) next to a scam ad on a phone (verdict: Stop before proceeding)" width="100%"></a>
</p>

<p align="center">
  <b>VinVerdict tells you whether a used car is worth your time, before you drive out or pay a cent.</b><br>
  Paste a listing from Facebook Marketplace, Craigslist, Autotrader, Cars.com or a dealer's site, a few screenshots, or just the VIN.<br>
  You get one clear answer, the reasons behind it, and the one thing to do next. Every fact links to its source.
</p>

<p align="center">
  <a href="https://vinverdict.vercel.app"><b>Check a car free</b></a>
  &nbsp;&nbsp;|&nbsp;&nbsp;
  <a href="https://vinverdict.vercel.app/scam-signs">Used-car scam signs</a>
  &nbsp;&nbsp;|&nbsp;&nbsp;
  <a href="https://vinverdict.vercel.app/accuracy">How accurate is it?</a>
  &nbsp;&nbsp;|&nbsp;&nbsp;
  <a href="https://vinverdict.vercel.app/deal">Check a dealer's numbers</a>
  &nbsp;&nbsp;|&nbsp;&nbsp;
  <a href="#run-it-yourself">Run it yourself</a>
</p>

<p align="center">
  <a href="https://github.com/amoghnellutla/VinVerdict/actions/workflows/ci.yml"><img src="https://github.com/amoghnellutla/VinVerdict/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/amoghnellutla/VinVerdict/actions/workflows/codeql.yml"><img src="https://github.com/amoghnellutla/VinVerdict/actions/workflows/codeql.yml/badge.svg" alt="CodeQL"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT"></a>
  <img src="https://img.shields.io/badge/cost-free%2C%20no%20sign--up-2ea44f" alt="Free, no sign-up">
  <img src="https://img.shields.io/badge/US%20used%20cars-Toyota%20%C2%B7%20Honda%20%C2%B7%20more-4f7fd8" alt="US used cars">
  <img src="https://img.shields.io/badge/scam%20test%20set-39%2F39%20caught%2C%200%20false%20alarms-2ea44f" alt="Scam test set: 39 of 39 caught, 0 false alarms">
</p>

## See it work

<p align="center">
  <img src="docs/images/demo.gif" alt="Walkthrough on the live site in 10 captioned steps: paste a listing or try an example; a real 2021 Toyota Camry dealer ad gets Verify before visiting with three reasons; the report rows; the VIN's past listings; the price range and offer; the seller's new price typed in and the report updating; a scam ad gets Stop before proceeding; and the result on a phone" width="100%">
</p>

<p align="center"><sub>Recorded on the live site with its built-in examples: a real Camry dealer listing, a typical Facebook scam ad and a private-seller Accord on a phone.</sub></p>

## Why people use it

**One answer, not a wall of data.** Every check ends in one of four answers with up to three reasons and a single next step. The evidence sits underneath, one tap away.

**Facts about this exact car.** The VIN is decoded by NHTSA and compared with the ad. Every past listing of the VIN shows who sold it, when, for how much and at what miles. Recalls, owner complaints and crash ratings come for its model year.

**It never pretends.** A listing feed's "0 accidents" never clears a car, a price is always labelled as an estimate with what it rests on, and when the ad gives two answers VinVerdict says "not sure" and shows both. It never calls a car "safe".

**Free and private.** No sign-up. Screenshots are read on your phone, nothing you paste is saved, and the service is built to never run up a bill.

## The answer

<table>
<tr>
<td width="50%"><img src="docs/images/verdict-real.png" alt="A real 2021 Toyota Camry: Verify before visiting, three numbered reasons, a Message the dealer button"></td>
<td width="50%" valign="middle">

### Four answers, each with one next step

- **Stop before proceeding:** a known scam pattern or a serious problem (a branded title, a rolled-back odometer, a VIN that isn't this car, a deposit demanded before you see it)
- **Verify before visiting:** settle these points with the seller before you travel or pay
- **Worth investigating:** nothing wrong found yet, and here's what's still unknown
- **More information needed:** no VIN and no price to check

The answer comes from fixed rules, not a chatbot, so the same listing always gets the same answer. Every serious finding is named on top, even past the first three reasons.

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

Type what the seller said, or paste their messages, a Carfax or the dealer's paperwork, and the whole report updates, with Undo. A new price changes the offer and the total; "Seller: I need a $500 deposit on Zelle first" turns the answer to Stop, and it stays that way when you come back. What you add is kept for that ad and that seller on your device, so another seller's ad for the same car starts clean.

</td>
</tr>
</table>

## What it checks

| Question | What you see |
| --- | --- |
| **Is this ad a scam?** | Deposits before viewing, gift cards, wire transfers, "the car is with a shipping company", a seller who's away, curbstoners posing as owners, a title in someone else's name, an email hidden from the site's filters, a price too good to be true. It reads context: "send $200 by Zelle to hold it" is a warning, "no deposit needed, pay at the bank" isn't. English and Spanish.<br><sub>Based on FBI, FTC and NICB guidance ([each sign](https://vinverdict.vercel.app/scam-signs))</sub> |
| **Is the VIN real, and is it this car?** | The check digit, then year, make, model and engine compared with the ad. A typo like the letter O for zero is caught and corrected.<br><sub>NHTSA vPIC</sub> |
| **What will I really pay?** | The price with the dealer's own fees counted once (doc, e-filing, processing), and a warning when the price only holds with money down, the dealer's financing or a trade-in. Then the out-the-door total with your state's tax and fees.<br><sub>The ad's own price box · state tax tables</sub> |
| **Is the price fair?** | A fair range adjusted for miles, seller type and this car's history, an opening offer and a walk-away price, with what the number rests on. A hybrid is priced only against hybrids. Ranked against similar cars for sale across the US in the **Deal finder**.<br><sub>Similar cars for sale (MarketCheck, Auto.dev)</sub> |
| **Where has it been before?** | Every listing of the VIN with dealer, dates, prices and miles. Flags odometer drops, quick resales and two sellers at once.<br><sub>MarketCheck, Auto.dev</sub> |
| **Are the dealer's numbers right?** | Attach the buyer's order, contract or a texted quote (PDF, photo or text, English or Spanish). Every line is marked right, wrong, remove or "check this": add-ons to refuse, a price above the ad, a payment above the loan math, a doc fee over the state cap. Then a target out-the-door price and a message to send. Also at [/deal](https://vinverdict.vercel.app/deal).<br><sub>FTC, CFPB, state doc-fee laws</sub> |
| **Recalls and safety** | Model-year recalls ("don't drive" and "park outside" marked), crash-test stars, owner complaints, and a link to check this VIN's open recalls.<br><sub>NHTSA</sub> |
| **What breaks next at these miles?** | For a Camry Hybrid or Accord Hybrid: what owners of that model year report to NHTSA around this car's miles, and the maker's own service bulletins, as a list for your mechanic.<br><sub>NHTSA complaint and bulletin files</sub> |
| **Hybrid battery** | How much of the maker's hybrid battery warranty is left, from the published terms, and what to have checked when it's over.<br><sub>Toyota and Honda warranty terms</sub> |
| **Is the seller's story changing?** | Paste their replies or chat screenshots: deposit requests, shipping stories, refused inspections, changed miles, title or accident claims, each with a safe reply to copy. Two different mileages are both kept until an odometer photo settles it.<br><sub>Read on your device</sub> |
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

## Honest by design

> [!IMPORTANT]
> A tool that sounds sure when it isn't does more harm than one that says "not checked". So VinVerdict:
> - **never says a car is safe.** The best answer is "worth investigating", with what's still unknown;
> - **never clears a car's history from listing data.** Only a history report you attach can;
> - **names what every number rests on:** a price check by VIN, one by year, model and miles, or a value you typed in yourself;
> - **says "not sure" instead of guessing** when an ad gives two prices or two mileages;
> - **doesn't replace a mechanic** or seeing the title in person;
> - **never opens a link you paste** and never logs in to anyone's Facebook.

## Accuracy: measured, not claimed

Every ad is labelled by hand as a scam or as an honest ad that uses the same words innocently ("no deposits", "I don't take Zelle", "I'm stationed at the base, come see it"). A warning counts when VinVerdict says **Stop before proceeding**. The tests regenerate these numbers on every change; the [accuracy page](https://vinverdict.vercel.app/accuracy) has the full write-up.

| Checked by | Scams caught | False alarms on honest ads | Warnings that were right |
| --- | :-: | :-: | :-: |
| VinVerdict, **held-out ads** (never used to tune the rules) | 12 / 12 | 0 / 13 | 100% |
| VinVerdict, tuning ads | 39 / 39 | 0 / 99 | 100% |
| A keyword filter (payment app, shipping, deposit, away) | 34 / 39 | **30 / 99** | 53% |
| VinVerdict, **seller replies** | 12 / 12 | 0 / 13 | 100% |
| The keyword filter, same replies | 10 / 12 | **7 / 13** | 59% |
| VinVerdict, review regression replies (written after the fixes: a regression check, not a fair test) | 8 / 8 | 0 / 8 | 100% |

A keyword filter catches most scams but warns on about a third of honest ads. VinVerdict reads the context, which is where those false alarms go.

**Reading listings:** 82 listing pages are checked fact by fact (real pages from Facebook, Craigslist, Autotrader, Cars.com and dealer sites, plus stress-test layouts with other cars' prices, crossed-out prices, fee stacks and payments shown first): **647 facts right, 0 wrong.** Every page is also pasted ten other ways (lines joined, other cars around it, screenshot misreads like "$1O,995"): **5,216 the same, 444 "not sure", 0 wrong.**

> [!NOTE]
> Most scam test ads are written from published scam patterns. Real-world numbers will be lower, and real listings are scored separately as they're added.

## Free, private and secure

| Promise | How it's kept |
| --- | --- |
| **Never costs you money** | No sign-up, no card. Paid data lookups are metered and refused before a free quota runs out; the AI uses only free models and only for open questions, and an answer with a number or link that isn't on the page is thrown away. |
| **Private by default** | Visitors' checks aren't stored. Screenshots, chat messages and My list stay on your device. Visitor IPs are kept only as a salted one-way hash, for rate limits. |
| **Secured** | A strict Content-Security-Policy, API keys only on the server, every input validated, two-step login and row-level security on every table. Attacked on purpose before release (script injection, malicious files, forged requests, brute force, inputs built to freeze the reader). See [SECURITY.md](SECURITY.md). |

## How it works

<p align="center">
  <img src="docs/images/how-it-works.png" alt="How it works: the listing is read, then checked by scam rules, NHTSA and market data; what you learn later also goes in; fixed rules decide one answer: Stop before proceeding, Verify before visiting, Worth investigating or More information needed, with up to three reasons, one action and every source" width="100%">
</p>

**Why rules and not a chatbot?** A chatbot asked "is this a scam?" can answer differently each time, rarely shows its evidence and can't be measured. Every VinVerdict warning is a deterministic rule with a named source, so it's repeatable, scored against labelled ads and free to run.

## Coming next

Being tested on the owner account now: **Lens**, a browser extension that checks listings as you browse Facebook Marketplace, Craigslist, Autotrader, CarGurus, Cars.com and more; and **Auto search**, which hunts for the car you want and only alerts you to clean-title deals worth your time.

## Under the hood

**Where AI fits.** AI is used only where it helps (open questions, reading a pasted history report or a dealer's paperwork), only free models, and its answer is checked against the page: one with a number or link that isn't there is thrown away.

**How it's built**

- **Stack:** Next.js 16 (App Router, Cache Components, React 19, TypeScript, Tailwind CSS 4) on Vercel; Supabase (Postgres with row-level security on every table, Auth with TOTP two-step login); Cloudflare Turnstile; tesseract.js and zxing-wasm self-hosted for on-device screenshot and barcode reading; a Go engine for "What breaks next".
- **Deterministic decision engine:** listing parser, scam rules and price check feed one pure `decide()` function that runs in the browser, so anything the buyer adds updates the answer instantly. Details: [ARCHITECTURE.md](docs/ARCHITECTURE.md).
- **Tested like a product:** 2,100+ Vitest tests, a hand-labelled listing corpus scored fact by fact on every run, mutation tests that paste each listing ten other ways, and labelled scam/honest datasets with a held-out set.
- **Secure by default:** strict CSP, server-only keys, validated inputs, rate limits, quota meters that fail closed, CI with CodeQL and Dependabot, and an attack test suite in [security-tests/](security-tests/). See [SECURITY.md](SECURITY.md).

Scope and change log: [PLAN.md](docs/PLAN.md).

## Run it yourself

You need Node.js 20.9+ (22 recommended) and a free [Supabase](https://supabase.com) project.

```bash
git clone https://github.com/amoghnellutla/VinVerdict.git
cd VinVerdict
npm install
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
| `npm test` | All tests, offline, with the parser and scam scorecards |
| `npm run lint` / `npx tsc --noEmit` | Lint / type-check |
| `npm run build` then `npm start` | Production build, run locally |
| `npm run add-case -- --name <name> --label scam\|honest --file listing.txt` | Add a listing to the labelled dataset (phone numbers and emails removed) |
| `npm run retrain` | Retrain the model, refresh the scorecard and the dataset, run every test |

</details>

## Help improve it

The most useful thing you can send is a listing VinVerdict got wrong.

- **[It got a listing wrong](https://github.com/amoghnellutla/VinVerdict/issues/new?template=wrong-answer.yml):** a wrong price, miles or year, a missed scam sign or a false alarm. It becomes a test case, so the mistake can't come back.
- **[Suggest an improvement](https://github.com/amoghnellutla/VinVerdict/issues/new?template=idea.yml):** a check it should do, something confusing, or a free official data source it should use.
- **Pull requests:** open an issue first for anything big, keep `npm test` and `npm run lint` green, add a test case for a rule or parser fix, and link a source for any new fact.
- **Security problem?** Please [report it privately](https://github.com/amoghnellutla/VinVerdict/security/advisories/new).

## License

[MIT](LICENSE). Data from NHTSA, FuelEconomy.gov, MarketCheck and Auto.dev stays under its providers' own terms.

<sub>VinVerdict is an independent project, not affiliated with NHTSA, the FBI, the FTC, NICB, Carfax, AutoCheck, MarketCheck, Auto.dev or any carmaker. It gives information, not legal or financial advice. Always see the car, the title and the seller in person, and have an independent mechanic inspect it before you pay.</sub>
