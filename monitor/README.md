# Night Drive monitor and the Daily Drive page

The Daily Drive page (`showcase/index.html`) and the website check (`monitor/`) live outside the Next.js app. They aren't part of the Vercel build (`.vercelignore`), the type check, lint or Vitest. The workflow `.github/workflows/night-drive.yml` publishes them on GitHub Pages:

**https://amoghnellutla.github.io/VinVerdict/**

## What it does

Every run (twice an hour, at :17 and :47 UTC, or when started by hand):

1. Copies the page and its media into `_site/` (`showcase/index.html`, and nine files from `docs/night-drive/` into `_site/media/`).
2. Opens four separate, signed-out browser sessions on the live site and checks one thing on each page:

   | Step | Page | Observed when |
   | --- | --- | --- |
   | Listing input | `/` | the "Or paste it yourself" box is editable and the "Paste & check" button is there. It never runs a check (that would post), so it says nothing about whether checks work |
   | Dealer example | `/deal` | "No paper yet? Try it with an example" fills the made-up RAV4 buyer's order ($21,998) into the box **and** the check's own answer for it appears ("Up to $2,593 you can ask them to take off the price", `QUOTE_ANSWER` in `run.cjs`, kept equal to the production rules by `src/lib/dealsheet/monitor-example.test.ts`). A page that loads and fills the box but whose check is broken is unconfirmed (`stopped at: example answer`). It's read in the browser: no server call, no AI, no paid lookup |
   | Car guide | `/cars` | searching "Find a car" for Camry (a GET form) lists Toyota Camry |
   | Evaluation | `/accuracy` | a "held-out ads" row is visible |

   Each session allows only **GET/HEAD requests to vinverdict.vercel.app**. Form posts, Server Actions, analytics beacons, Turnstile and every other site are blocked, so a check can't post anything, count against a quota or show up as a visitor in analytics. Nothing from the pages is saved: no text, screenshots, storage or VINs.
3. Writes `status.json` (the time and observed/unconfirmed for each step), `status.svg` (the README badge) and `daily.svg` (today's first practice case, for the README).
4. Deploys `_site/` to GitHub Pages.

The page reads `status.json` once a minute while it's open. Visitors never start a browser check. A report older than 90 minutes is shown as **Stale**, and no step counts as observed. A report that's missing, malformed or dated in the future shows **No reading**.

**If the check can't run at all** (the browser won't install or start), the page is still deployed, but with no `status.json`: it shows **No reading**, `status.svg` says "no current reading", and the run is marked failed so it shows up red in the Actions tab. Nothing is ever marked observed unless a browser saw it.

A green run means a report was published, not that all four steps passed. Read the job summary: it lists each step and, for an unconfirmed one, where it stopped (`stopped at: example text`). An unconfirmed step can be a changed button label, a blocked request or a real problem on the site.

## Traffic and cost

- **On vinverdict.vercel.app:** 48 runs a day × 4 page loads = **192 anonymous GET page loads a day** (about 5,800 a month), plus the same-origin scripts, styles and fonts each page loads. No sign-in, no POST, no Server Action, so no MarketCheck, Auto.dev, AI or Supabase calls and nothing on the usage meter.
- **GitHub Actions:** free, because the repository is public (standard GitHub-hosted runners). Each run takes about 2 to 3 minutes, mostly installing Chromium.
- **GitHub Pages:** free for a public repository.
- GitHub turns off scheduled workflows in a public repository after 60 days with no activity in it. Any commit, or a manual run, turns them back on.

## Turning it on

1. Settings → Pages → Build and deployment → Source: **GitHub Actions** (set 2026-12-18). The `github-pages` environment only accepts deployments from `main`.
2. Merge the `night-drive` branch into `main`, so `.github/workflows/night-drive.yml` is on the default branch.
3. Actions → **Night Drive** → Run workflow → Branch: `main` → Run workflow.
4. When it's green, open and check:
   - https://amoghnellutla.github.io/VinVerdict/ (the page, with "Last checked" and four tiles)
   - https://amoghnellutla.github.io/VinVerdict/status.json
   - https://amoghnellutla.github.io/VinVerdict/status.svg
   - https://amoghnellutla.github.io/VinVerdict/daily.svg
5. Read the run's job summary for the four steps.
6. Look at the README on GitHub: the Daily Drive card and the website-check badge load from the Pages URLs. GitHub caches images, so a new badge can take a few minutes to appear; the date printed on each is the real one.

## Turning it off or rolling back

- **Pause:** Actions → Night Drive → ⋯ → **Disable workflow**. The page stays up with its last report, which shows as Stale after 90 minutes.
- **Remove:** delete `.github/workflows/night-drive.yml`; then Settings → Pages → **Unpublish site** (or set Source back to what it was). Remove the Night Drive sections at the top of `README.md` and the links in `docs/README.md`, `docs/ARCHITECTURE.md` and `docs/evaluation-2026-12-17.md`.
- **Delete the files** only if you want them gone: `showcase/`, `monitor/`, `docs/night-drive/`, `maintainer/`, `.github/ISSUE_TEMPLATE/night-drive.yml` and the Night Drive part of `.github/pull_request_template.md`. Nothing in the website uses them.

## Testing it

```bash
npm run monitor:test     # node monitor/test.cjs: offline, with test doubles; not evidence about the live site
```

It covers the report files, stale/missing/malformed/future reports, the "no reading" fallback, the Civic totals, the fee crossover at $599/$600/$601, the challenge and replay, the commit feed parser, all seven daily cards, the request filter, and that `cases.json` matches the cases inside `showcase/index.html`.

**Local preview** (the same files the workflow publishes):

```bash
mkdir -p _site/media
cp showcase/index.html _site/
cp docs/night-drive/{still.png,drive.gif,lot.png,poster-0.png,poster-1.png,poster-2.png,case-0.mp4,case-1.mp4,case-2.mp4} _site/media/
python -m http.server 8080 --directory _site     # then open http://localhost:8080/
```

Without a `status.json` the preview shows "No reading", which is correct. `_site/` is gitignored.

**A live run against production** (4 anonymous page loads; only with the owner's go-ahead): install the pinned Playwright in a folder outside the repo, then run with that `NODE_PATH`:

```bash
export PLAYWRIGHT_BROWSERS_PATH=/tmp/pw/browsers   # its own folder: a shared install removes other versions' browsers
npm install --prefix /tmp/pw --ignore-scripts playwright@1.56.1
/tmp/pw/node_modules/.bin/playwright install chromium
NODE_PATH=/tmp/pw/node_modules node monitor/run.cjs     # writes _site/status.json, status.svg, daily.svg
```

## Changing things

- **The practice cases** are in two places that must match: `monitor/cases.json` (the README card) and the `cases` array in `showcase/index.html` (the page). `npm run monitor:test` fails if they differ. Each case says where its numbers come from (`Real ad: …` or `Written example…`). A "real" case must trace to a listing in the repo (the Camry is `src/lib/listing/corpus/cases/82-autotrader-camry-hybrid-doc-charge.txt`). After editing copy, check all seven cards for clipping.
- **A step goes unconfirmed after a UI change:** update its selector in `monitor/run.cjs` to the new visible label (the header comment lists which component each one follows).
- **Actions** are pinned to commit SHAs; Dependabot (`.github/dependabot.yml`) updates them. Playwright's version is in the workflow's `npm install` line; the check job runs on `ubuntu-24.04` because 1.56.1 has no Chromium for `ubuntu-latest` (26.04), so raise both together.
