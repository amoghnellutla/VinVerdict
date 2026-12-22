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
import auto_collect as ac  # noqa: E402


class DigestLog(unittest.TestCase):
    def test_names_each_car_sent(self):
        sent = []
        ac.phone_send = lambda cfg, msg: sent.append(msg) or True
        noon = time.mktime((2026, 12, 21, 12, 0, 0, 0, 0, -1))
        state = {"digest": [
            {"line": "Good deal: 2019 Accord Hybrid EX-L, $11,157, 88k mi, clean title (seller says)", "url": "https://example.com/a", "at": noon - 3600},
            {"line": "Worth a look: 2015 Camry Hybrid LE, $9,999, 120k mi, clean title (verified)", "url": "https://example.com/b", "at": noon - 1800},
        ]}
        said = ac.digest_send({"phone": "vv-test"}, state, "https://vinverdict.example", now=noon + 3 * 3600)
        self.assertEqual(len(sent), 1)
        self.assertTrue(said.startswith("digest of 2 cars sent"))
        for p in [
            "Good deal: 2019 Accord Hybrid EX-L, $11,157, 88k mi, clean title (seller says)  https://example.com/a",
            "Worth a look: 2015 Camry Hybrid LE, $9,999, 120k mi, clean title (verified)  https://example.com/b",
        ]:
            self.assertIn(p, said)
        self.assertNotIn("vv-test", said)  # the private ntfy topic never goes in the log


class DealLine(unittest.TestCase):
    def test_price_and_link(self):
        d = {"title": "2019 Accord Hybrid EX-L", "price": 11157, "url": "https://www.cargurus.com/Cars/listing/467295339"}
        self.assertEqual(ac.deal_text(d), "2019 Accord Hybrid EX-L $11,157  https://www.cargurus.com/Cars/listing/467295339")

    def test_no_title_falls_back_to_link(self):
        d = {"price": 9500, "url": "https://example.com/c"}
        self.assertEqual(ac.deal_text(d), "$9,500  https://example.com/c")


if __name__ == "__main__":
    unittest.main()
