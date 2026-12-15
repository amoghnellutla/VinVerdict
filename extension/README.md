# VinVerdict Lens (Chrome extension)

Puts VinVerdict's answer on every listing card on Facebook Marketplace, Craigslist, Autotrader, CarGurus, Cars.com, AutoTempest, TrueCar, OfferUp, CarMax and Carvana: your rules, the price against cars like it, the ad's own red flags. Cars that break your rules are dimmed or hidden.

## Install (once, about 2 minutes)

1. In a terminal in the VinVerdict folder, run `npm run build:extension`. It makes the folder `extension\dist`.
2. In Chrome, open `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and pick the folder `extension\dist`.
5. Click the puzzle-piece icon in Chrome's toolbar, then the pin next to **VinVerdict Lens**, so its icon stays visible.
6. In the same Chrome, open VinVerdict and log in (with your authenticator code). Lens uses that login; there is no key to copy.
7. Click the Lens icon: the side panel opens on the right and should say "Logged in to VinVerdict". Under **Settings** pick what happens to cars that break your rules (dim, hide or just badge).
8. Open a Marketplace or Craigslist search: each car gets a row of badges under it. Point at a badge (or tap it) for the reasons. The side panel lists the cars on the page that fit your rules, best first.
9. Open one listing: the side panel shows the car, each of your rules, and the buttons: **Run the full check** (free: NHTSA and the free AI analyst, about 30 seconds), **Open in VinVerdict** (for the price check), **Not interested**, **Save to Auto search**.
10. Open a chat with a seller (Facebook Messages or the Marketplace inbox): the side panel reads his messages on screen and shows what he's told you (the VIN, decoded by NHTSA, and his word on the title, accidents, owners and price), what doesn't add up (a VIN that decodes as another car, a price that went up, a deposit request) and your next message, ready to **Copy**. **Save to tracker** puts his price, a note line and "Replied" on the car in Auto search, and his VIN on it when it matches the ad.

11. On a listing, the side panel's **Photos** section says whether the same photos are on another listing VinVerdict has seen (another price or place, the same car posted again, mirrored copies) or are stock photos. The memory grows as you scroll results pages (each car's thumbnail fingerprint; never the photo). It needs `supabase/migrations/20261216_photos.sql` run once.
12. Press **Look for damage in the photos** (free AI, about 20 s): it looks at up to 6 of the listing's photos for repaint, uneven gaps, a newer headlight, damage, water inside, a lit warning light, the odometer against the ad and a VIN against the ad's. Each is a reason to look at the car in person, never proof.
13. On a Camry or Accord Hybrid listing, **Price model** shows what cars like it ask (a range that held 9 in 10 of the cars the model never saw), where this one's asking price sits, and what moved its price (model year, miles, trim, seller, region). It appears once the weekly trainer has kept a model (`tools/train_price.py`, needs `supabase/migrations/20261217_price_model.sql`).

14. On a Camry or Accord Hybrid listing, **What breaks next** lists the parts owners of that year most often report to NHTSA, the miles they failed at and whether this car's miles are there now, still ahead or past, with the maker's service bulletin for it (when it describes a fix: ask whether it was done). These are counts of owner reports, not failure rates.

15. On a results page, a car that fits one of your active Auto searches and isn't in it yet is added to it (badge **Added to Auto search**), the same as the PC's run would. That's the way around a site that refuses the PC's browser (TrueCar's Press & Hold): open the page in this Chrome.

After pulling new code, run step 1 again and click the reload arrow on Lens's card in `chrome://extensions`.

## What it never does

- It never spends a paid lookup (MarketCheck, Auto.dev): prices come from listings VinVerdict already collected.
- It talks only to VinVerdict (vinverdict.vercel.app, or localhost:3000 when picked for testing), never to anywhere else.
- It reads only pages you open yourself: listing cards, and a chat's messages only when the side panel is open on it.
- It never sends, types or clicks anything in a chat: you copy the message and send it yourself.
- Photos are read once by VinVerdict's server from the listing sites' own image hosts and turned into fingerprints (and, only when you press Look for damage, shown to a free AI model for that one read); the photos themselves are never kept.
