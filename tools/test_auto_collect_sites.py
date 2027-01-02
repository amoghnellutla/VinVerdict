"""
The collector's search pages on Autolist (added Dec 23, 2026: nationwide, every card links to its car by VIN). Its
search lives in the address's fragment, with the names its own page uses (checked in the collector's browser). Offline:
no browser, no network.

Run: .venv\\Scripts\\python -I tools/test_auto_collect_sites.py
"""
import os
import sys
import tempfile
import unittest
import urllib.parse
from pathlib import Path

os.environ["VV_COLLECTOR_HOME"] = tempfile.mkdtemp(prefix="vv-collector-test-")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import offline  # noqa: E402,F401  (no test reaches the internet)
import auto_collect as ac  # noqa: E402


def fragment(url: str) -> dict:
    return dict(urllib.parse.parse_qsl(url.split("#", 1)[1]))


class Autolist(unittest.TestCase):
    camry = {"make": "Toyota", "model": "Camry", "hybrid": True, "minYear": 2013, "maxYear": 2020, "maxPrice": 15000, "floor": 6500, "maxMiles": 150000}

    def test_nationwide_cheapest_first_with_the_search_filters(self):
        u = ac.site_url(self.camry, "autolist")
        self.assertTrue(u.startswith("https://www.autolist.com/listings#"))
        self.assertEqual(fragment(u), {"make": "Toyota", "model": "Camry Hybrid", "year_min": "2013", "year_max": "2020", "price_min": "6500",
                                       "price_max": "15000", "mileage_max": "150000", "radius": "any", "sort_filter": "price:asc"})
        self.assertIn("model=Camry%20Hybrid", u)  # a space, as Autolist's own links write it

    def test_a_gas_search_and_one_without_limits(self):
        q = fragment(ac.site_url({"make": "Honda", "model": "Civic", "minYear": 2018, "maxYear": 2027}, "autolist"))
        self.assertEqual(q["model"], "Civic")
        for k in ("price_min", "price_max", "mileage_max"):
            self.assertNotIn(k, q)
        # An explicit price band wins over the believable-price floor, as on the other sites.
        self.assertEqual(fragment(ac.site_url({**self.camry, "minPrice": 10000}, "autolist"))["price_min"], "10000")

    def test_read_every_run_and_by_the_market_sampler(self):
        self.assertIn("autolist", ac.SITES)
        self.assertIn("autolist", ac.MARKET_SITES)
        pages = [x for x in ac.market_queue("08540") if x[2].startswith("autolist ")]
        self.assertEqual(len(pages), len(ac.MARKET) * len(ac.MARKET_BANDS))
        self.assertTrue(all(fragment(x[3])["model"].endswith(" Hybrid") for x in pages))
        self.assertEqual(ac.watch_words({"name": "Camry Hybrid", "id": "s1"}, "web", "autolist")[0], "Searching Autolist, whole US")
        self.assertEqual(ac.SITE_HOME["autolist"], "https://www.autolist.com/")
        self.assertEqual(ac.listing_site("https://www.autolist.com/listings/1HGCR6F75EA007880"), "autolist")


class SlowPages(unittest.TestCase):
    def test_only_a_page_that_ran_out_of_time_is_tried_again_and_a_dozen_at_most(self):
        late = Exception("Page.goto: Timeout 45000ms exceeded.")
        self.assertTrue(ac.retry_slow(late, 0))
        self.assertFalse(ac.retry_slow(late, ac.SLOW_TRIES))
        self.assertFalse(ac.retry_slow(Exception("Target page, context or browser has been closed"), 0))


class PageWord(unittest.TestCase):
    def test_a_page_that_refused_is_never_called_read(self):
        self.assertIn("couldn't be read (a bot check)", ac.page_word({"error": "a bot check"}))
        self.assertIn("was read", ac.page_word({"error": None}))


if __name__ == "__main__":
    unittest.main()
