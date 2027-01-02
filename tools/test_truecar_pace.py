"""
TrueCar's pages are spread through a run (it refused every TrueCar page that came within 11 pages of the one before,
Dec 13-22, and let the first through every run), at most a few a run, and the pages it still refuses open only in the
Chrome profile Lens is loaded in. Offline: no browser, no network.

Run: .venv\\Scripts\\python -I tools/test_truecar_pace.py
"""
import json
import os
import sys
import tempfile
import random
import unittest
from pathlib import Path

os.environ["VV_COLLECTOR_HOME"] = tempfile.mkdtemp(prefix="vv-collector-test-")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import offline  # noqa: E402,F401  (no test reaches the internet)
import auto_collect as ac  # noqa: E402

S = [{"id": i, "name": f"s{i}"} for i in range(3)]


def page(s, kind, hub):
    return (s, kind, hub, f"https://example.com/{s['id']}/{kind}/{hub}")


class Spread(unittest.TestCase):
    def queue(self, browser=30, cl=5):
        # As the run builds it: the stalest first, so all three refused TrueCar pages came first (runs since Dec 19).
        todo = [page(S[0], "cl", f"c{i}") for i in range(cl)]
        todo += [page(s, "web", "truecar") for s in S]
        todo += [page(S[i % 3], "fb" if i % 2 else "web", f"autotempest{i}" if not i % 2 else f"h{i}") for i in range(browser)]
        return todo

    def test_spaced_and_in_order(self):
        out = ac.spread_truecar(self.queue(), most=3, gap=12)
        browser = [x for x in out if x[1] != "cl"]
        at = [i for i, x in enumerate(browser) if x[2] == "truecar"]
        self.assertEqual(len(at), 3)
        self.assertEqual(at[0], 0)  # the first page of the browser: TrueCar let that one through every run
        self.assertTrue(all(b - a - 1 >= 12 for a, b in zip(at, at[1:])), at)  # 12 other pages between
        self.assertEqual([browser[i][0]["id"] for i in at], [0, 1, 2])  # stalest first, as given
        # Every other page is kept, in its order (Craigslist's plain reads still first).
        self.assertEqual([x for x in out if x[2] != "truecar"], [x for x in self.queue() if x[2] != "truecar"])
        self.assertTrue(all(x[1] == "cl" for x in out[:5]))

    def test_short_run_reads_fewer(self):
        # 15 browser pages: room for two TrueCar pages with 12 pages between; the third waits for a later run.
        out = ac.spread_truecar(self.queue(browser=15), most=3, gap=12)
        browser = [x for x in out if x[1] != "cl"]
        at = [i for i, x in enumerate(browser) if x[2] == "truecar"]
        self.assertEqual(at, [0, 13])
        self.assertEqual(len(out), len(self.queue(browser=15)) - 1)

    def test_at_most(self):
        out = ac.spread_truecar(self.queue(), most=1, gap=12)
        self.assertEqual(sum(1 for x in out if x[2] == "truecar"), 1)
        self.assertEqual(ac.spread_truecar(self.queue(), most=0), [x for x in self.queue() if x[2] != "truecar"])

    def test_only_truecar(self):
        out = ac.spread_truecar([page(S[0], "web", "truecar"), page(S[1], "web", "truecar")], most=3, gap=12)
        self.assertEqual(len(out), 1)  # nothing to put between them: one this run

    def test_other_sites_untouched(self):
        todo = [page(S[0], "web", "autotrader"), page(S[0], "fb", "nyc"), page(S[1], "web", "autotempest $1k-$10k")]
        self.assertEqual(ac.spread_truecar(todo), todo)

    def test_market_pages_count_as_truecar(self):
        mk = {"id": "market-camry-hybrid", "name": "Market"}
        todo = [page(mk, "web", "truecar $1k-$10k")] + [page(S[0], "web", f"x{i}") for i in range(3)]
        out = ac.spread_truecar(todo, most=3, gap=12)
        self.assertEqual(out[0][2], "truecar $1k-$10k")
        self.assertEqual(len(out), 4)


class Nationwide(unittest.TestCase):
    def test_truecar_page_is_nationwide(self):
        # Without searchRadius TrueCar shows the cars within about 40 miles (Dec 22: 7, all in NY/NJ); 5000 is the US.
        u = ac.site_url({"make": "Toyota", "model": "Camry", "hybrid": True, "minYear": 2013, "maxYear": 2020, "maxPrice": 15000, "minPrice": 4500}, "truecar")
        self.assertTrue(u.startswith("https://www.truecar.com/used-cars-for-sale/listings/toyota/camry-hybrid/year-2013-2020/?"), u)
        self.assertIn("searchRadius=5000", u)
        self.assertIn("price_low=4500", u)
        self.assertIn("price_high=15000", u)


class LensChrome(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="vv-lens-test-"))
        self.env = {k: os.environ.get(k) for k in ("LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)")}
        os.environ["LOCALAPPDATA"] = str(self.tmp)
        os.environ["ProgramFiles"] = str(self.tmp / "pf")
        os.environ["ProgramFiles(x86)"] = str(self.tmp / "pf86")
        exe = self.tmp / "Google/Chrome/Application/chrome.exe"
        exe.parent.mkdir(parents=True)
        exe.write_text("")
        self.data = self.tmp / "Google/Chrome/User Data"

    def tearDown(self):
        for k, v in self.env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

    def profile(self, name, ext_path):
        d = self.data / name
        d.mkdir(parents=True)
        (d / "Secure Preferences").write_text(json.dumps({"extensions": {"settings": {"abc": {"path": str(ext_path), "location": 4}}}}), encoding="utf-8")

    def test_finds_the_profile_with_lens(self):
        lens = self.tmp / "VinVerdict/extension/dist"
        lens.mkdir(parents=True)
        (lens / "manifest.json").write_text(json.dumps({"name": "VinVerdict Lens"}), encoding="utf-8")
        other = self.tmp / "other"
        other.mkdir()
        (other / "manifest.json").write_text(json.dumps({"name": "Something else"}), encoding="utf-8")
        self.profile("Default", other)
        self.profile("Profile 7", lens)
        self.assertEqual(ac.lens_chrome(), (str(self.tmp / "Google/Chrome/Application/chrome.exe"), "Profile 7"))

    def test_none_without_lens(self):
        # This PC on Dec 22: Chrome with many profiles, Lens in none, Edge the default browser.
        self.profile("Default", "relative/path")
        (self.data / "Profile 2").mkdir(parents=True)
        (self.data / "Profile 2" / "Preferences").write_text("not json", encoding="utf-8")
        self.assertIsNone(ac.lens_chrome())


class RunOrder(unittest.TestCase):
    """His own searches, then the nationwide one straight after, then the market sampler: one run, in that order."""

    def page(self, who, kind, hub, n):
        return ({"id": who}, kind, hub, f"https://x/{who}/{n}")

    def test_nationwide_follows_his_last_page_and_the_sampler_is_last(self):
        rnd = random.Random(7)
        for _ in range(300):
            mk = lambda who, n, tc: [self.page(who, *rnd.choice([("web", "cargurus"), ("fb", "nyc"), ("cl", "newyork")]), i) for i in range(n)] + [self.page(who, "web", "truecar", 100 + i) for i in range(tc)]  # noqa: E731
            his, nation, market = mk("his", rnd.randint(0, 35), rnd.randint(0, 5)), mk("nation", rnd.randint(0, 40), rnd.randint(0, 2)), mk("market", rnd.randint(0, 10), 0)
            rnd.shuffle(his); rnd.shuffle(nation)
            out = ac.run_order(his, nation, market)
            who = [x[0]["id"] for x in out]
            last = max((i for i, w in enumerate(who) if w == "his"), default=-1)
            self.assertNotIn("nation", who[:last + 1])
            self.assertNotIn("market", who[:last + 1])
            not_tc = lambda xs: [x for x in xs if x[2] != "truecar"]  # noqa: E731
            # Every page is kept, in its own order; only TrueCar's may wait for a later run.
            self.assertEqual(not_tc(out), not_tc(his) + not_tc(nation) + market)
            browser = [x for x in out if x[1] != "cl"]
            at = [i for i, x in enumerate(browser) if x[2] == "truecar"]
            self.assertTrue(all(b - a >= ac.TRUECAR_GAP for a, b in zip(at, at[1:])), at)
            self.assertLessEqual(sum(w == "nation" and x[2] == "truecar" for w, x in zip(who, out)), 1)

    def test_with_the_nationwide_search_off_a_run_is_his_pages_then_the_sampler(self):
        his = [self.page("his", "web", "cargurus", i) for i in range(4)]
        market = [self.page("market", "web", "cargurus", 9)]
        self.assertEqual(ac.run_order(his, [], market), his + market)


class AskLess(unittest.TestCase):
    """What the logs to 2027-01-02 showed, and what a run does about it."""

    def test_one_page_after_a_refusal_then_one_more_for_each_run_that_went_well(self):
        st = {}
        self.assertEqual(ac.truecar_most(st), ac.TRUECAR_PAGES)
        seen = []
        for refused, read in ((True, 1), (False, 1), (False, 0), (False, 2), (False, 3), (True, 0)):
            ac.truecar_went(st, refused, read)
            seen.append(ac.truecar_most(st))
        self.assertEqual(seen, [1, 2, 2, 3, 3, 1])
        for odd in ("9", True, -4, None, 99):
            self.assertIn(ac.truecar_most({"truecar_most": odd}), (1, ac.TRUECAR_PAGES))

    def test_a_page_that_never_has_a_car_for_him_waits_longer_and_is_still_read(self):
        st = {"done": {"14|web|carvana": 1000.0, "14|fb|nyc": 1500.0}}
        for _ in range(ac.NONE_FIT - 1):
            ac.page_fit(st, "14|web|carvana", 24, 0)
        self.assertEqual(ac.page_due(st, "14|web|carvana"), 1000.0)
        ac.page_fit(st, "14|web|carvana", 0, 0)  # a page that showed no cars at all proves nothing
        self.assertEqual(ac.page_due(st, "14|web|carvana"), 1000.0)
        ac.page_fit(st, "14|web|carvana", 24, 0)
        self.assertEqual(ac.page_due(st, "14|web|carvana"), 1000.0 + ac.NONE_FIT_WAIT)
        self.assertEqual(ac.page_due(st, "14|fb|nyc"), 1500.0)
        ac.page_fit(st, "14|web|carvana", 24, 1)
        self.assertEqual(ac.page_due(st, "14|web|carvana"), 1000.0)

    def test_over_two_weeks_every_page_is_read_and_the_empty_ones_give_their_places_away(self):
        st, now, reads = {"done": {}, "none_fit": {"0|web|carvana": ac.NONE_FIT, "1|web|carvana": ac.NONE_FIT}}, 1_000_000.0, {}
        keys = [f"{i}|web|{x}" for i in range(3) for x in ac.SITES] + [f"{i}|fb|{h}" for i in range(3) for h in ac.FB_HUBS]
        for _ in range(56):
            for k in sorted(keys, key=lambda k: ac.page_due(st, k))[:30]:
                st["done"][k] = now
                reads.setdefault(k, []).append(now)
                now += 1
            now += 6 * 3600 - 30
        gaps = {k: max(b - a for a, b in zip(v, v[1:])) / 3600 for k, v in reads.items()}
        self.assertEqual(len(reads), len(keys))
        self.assertLessEqual(max(gaps.values()), 36)
        self.assertLess(len(reads["0|web|carvana"]), len(reads["2|web|carvana"]) * 0.6)

if __name__ == "__main__":
    unittest.main()


class HistoryFirst(unittest.TestCase):
    """Best so far fix (2026-12-24): a TrueCar page's own history section goes first, labelled, within the cap."""

    def test_history_first_and_capped(self):
        body = "Recommended for you\n2014 Honda Civic\nNo accidents\nClean title\n" + "x" * 7000
        t = ac.with_history("Vehicle history\n4 Accidents\n2 Owners\nPersonal use\nClean title", body)
        self.assertTrue(t.startswith("Vehicle history (this car):\nVehicle history\n4 Accidents"))
        self.assertIn("\nEnd of vehicle history (this car).\nRecommended for you", t)
        self.assertLess(t.index("4 Accidents"), t.index("Recommended for you"))
        self.assertEqual(len(t), 6000)

    def test_no_history_leaves_the_page_as_it_was(self):
        self.assertEqual(ac.with_history("", "page text"), "page text")
        self.assertEqual(ac.with_history("   ", "a" * 7000), "a" * 6000)
