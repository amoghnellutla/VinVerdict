"""
The collector's run log names every car it tells the phone about, and every "good deal" it takes back, with its price
and link (audit of Dec 18-22: "Phone: digest of 1 car sent." didn't say which car, so the title it was sent on couldn't
be checked; two different 2019 Accord Hybrid EX-Ls were taken back as the same line). Offline: no browser, no network.

Run: .venv\\Scripts\\python -I tools/test_auto_collect_log.py
"""
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path

os.environ["VV_COLLECTOR_HOME"] = tempfile.mkdtemp(prefix="vv-collector-test-")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import offline  # noqa: E402,F401  (no test reaches the internet)
import auto_collect as ac  # noqa: E402


class DigestLog(unittest.TestCase):
    def test_names_each_car_sent(self):
        sent = []
        real = ac.phone_send, ac.api
        self.addCleanup(lambda: (setattr(ac, "phone_send", real[0]), setattr(ac, "api", real[1])))
        ac.phone_send = lambda cfg, msg: sent.append(msg) or True
        noon = time.mktime((2026, 12, 21, 12, 0, 0, 0, 0, -1))
        state = {"digest": [
            {"line": "Good deal: 2019 Accord Hybrid EX-L, $11,157, 88k mi, clean title (seller says)", "url": "https://example.com/a", "at": noon - 3600},
            {"line": "Worth a look: 2015 Camry Hybrid LE, $9,999, 120k mi, clean title (verified)", "url": "https://example.com/b", "at": noon - 1800},
        ]}
        # VinVerdict backs both, in the same words.
        ac.api = lambda cfg, p, timeout=60: {"digest": [{"url": x["url"], "state": "backed", "reason": "", "line": x["line"], "price": 1} for x in state["digest"]]}
        said = ac.digest_send({"phone": "vv-test"}, state, "https://vinverdict.example", now=noon + 3 * 3600)
        self.assertEqual(len(sent), 1)
        self.assertTrue(said.startswith("digest of 2 cars sent"))
        for p in [
            "Good deal: 2019 Accord Hybrid EX-L, $11,157, 88k mi, clean title (seller says)  https://example.com/a",
            "Worth a look: 2015 Camry Hybrid LE, $9,999, 120k mi, clean title (verified)  https://example.com/b",
        ]:
            self.assertIn(p, said)
        self.assertNotIn("vv-test", said)  # the private ntfy topic never goes in the log


class RunNotReviewed(unittest.TestCase):
    """A run VinVerdict couldn't review says so (None), apart from one with nothing held back: then no car may be
    announced as a good deal."""

    ROW = {"search": "S", "searchId": 1, "where": "Web truecar", "url": None, "read": 1, "fit": 1, "new": 1, "kept": []}

    def send(self, answer):
        real, ac.api = ac.api, lambda *a, **k: answer
        try:
            return ac.send_run({"key": "x", "base": "http://localhost"}, [self.ROW], {}, "http://localhost", "2026-12-24T00:00:00Z", [], {})
        finally:
            ac.api = real

    def test_an_error_is_none(self):
        self.assertIsNone(self.send({"error": "HTTP 503"}))

    def test_held_back_cars_are_named(self):
        self.assertEqual(self.send({"pushed": {}, "notDeals": ["https://www.truecar.com/a/"]}), {ac.listing_key("https://www.truecar.com/a/")})


class DealLine(unittest.TestCase):
    def test_price_and_link(self):
        d = {"title": "2019 Accord Hybrid EX-L", "price": 11157, "url": "https://www.cargurus.com/Cars/listing/467295339"}
        self.assertEqual(ac.deal_text(d), "2019 Accord Hybrid EX-L $11,157  https://www.cargurus.com/Cars/listing/467295339")

    def test_no_title_falls_back_to_link(self):
        d = {"price": 9500, "url": "https://example.com/c"}
        self.assertEqual(ac.deal_text(d), "$9,500  https://example.com/c")


if __name__ == "__main__":
    unittest.main()
