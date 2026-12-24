"""
Deep check v2: VinVerdict may ask for the deep check car's whole page ({"gather": {"url", "key"}}); the collector reads
it once in its own browser (words, Carfax/AutoCheck links, gallery photos) and asks again with it. A VinVerdict that
doesn't ask gets the old exchange. Offline: no browser, no network (the API and the page read are stand-ins).

Run: .venv\\Scripts\\python -I tools/test_deep_gather.py
"""
import base64
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path

os.environ["VV_COLLECTOR_HOME"] = tempfile.mkdtemp(prefix="vv-collector-test-")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import auto_collect as ac  # noqa: E402

URL = "https://www.example-dealer.com/used/2017-honda-accord-hybrid-123"


class Ask(unittest.TestCase):
    def test_gather_request(self):
        self.assertEqual(ac.gather_request({"gather": {"url": URL, "key": "k1"}, "left": 2}), {"url": URL, "key": "k1"})
        # No key: the collector's own listing key.
        self.assertEqual(ac.gather_request({"gather": {"url": URL}})["key"], ac.listing_key(URL))

    def test_not_a_gather(self):
        self.assertIsNone(ac.gather_request({"result": {"key": "k"}, "left": 1}))  # today's answer
        self.assertIsNone(ac.gather_request({"result": {"key": "k"}, "gather": {"url": URL}}))  # a result wins
        self.assertIsNone(ac.gather_request({"error": "Unknown request."}))
        self.assertIsNone(ac.gather_request({"stop": "No car to check."}))
        self.assertIsNone(ac.gather_request({"gather": {"url": "javascript:alert(1)"}}))
        self.assertIsNone(ac.gather_request({"gather": {"url": "file:///C:/Windows/win.ini"}}))
        self.assertIsNone(ac.gather_request({"gather": "https://x.com"}))
        self.assertIsNone(ac.gather_request(None))


class PageParts(unittest.TestCase):
    def test_cap_text(self):
        self.assertEqual(ac.cap_text("  2017  Accord\n\n\tHybrid \r\n"), "2017 Accord Hybrid")
        self.assertEqual(len(ac.cap_text("word " * 10000)), ac.DEEP_TEXT_MAX)
        self.assertEqual(ac.cap_text(None), "")

    def test_report_links(self):
        hrefs = ["https://www.carfax.com/vehicle/1HGCR6F5XHA000000", "http://www.carfax.com/plain", "https://autocheck.com/r?v=1",
                 "https://evilcarfax.com/x", "https://www.carfax.com.evil.net/x", "https://www.carfax.com/vehicle/1HGCR6F5XHA000000",
                 "javascript:carfax.com", "https://cars.com/x"]
        self.assertEqual(ac.report_links(hrefs), ["https://www.carfax.com/vehicle/1HGCR6F5XHA000000", "https://autocheck.com/r?v=1"])
        many = [f"https://www.carfax.com/v/{i}" for i in range(15)]
        self.assertEqual(len(ac.report_links(many)), ac.DEEP_LINKS)

    def test_srcset_largest(self):
        self.assertEqual(ac.srcset_largest("a.jpg 640w, b.jpg 1600w, c.jpg 800w"), ("b.jpg", 1600))
        self.assertEqual(ac.srcset_largest("a.jpg 1x, b.jpg 2x"), ("b.jpg", 0))
        self.assertEqual(ac.srcset_largest(""), ("", 0))

    def test_pick_photos(self):
        imgs = [
            {"src": "https://img.x.com/logo.png", "w": 120},  # a logo: too small
            {"src": "https://img.x.com/1.jpg", "w": 1024},
            {"src": "https://img.x.com/1.jpg", "w": 1024},  # the same photo twice (gallery and lightbox)
            {"src": "https://img.x.com/2-small.jpg", "w": 300, "srcset": "/2-small.jpg 300w, /2-big.jpg 1280w"},  # srcset's biggest
            {"src": "", "w": 0, "data": "https://img.x.com/lazy.jpg"},  # not loaded, size unknown: skipped
            {"src": "data:image/png;base64,AAAA", "w": 800},  # not a web address
            {"src": "blob:https://x.com/1", "w": 800},
            {"src": "/3.webp#zoom", "w": 640},  # relative, fragment dropped
            "not an image",
        ]
        self.assertEqual(ac.pick_photos(imgs, "https://www.x.com/listing/9"),
                         ["https://img.x.com/1.jpg", "https://www.x.com/2-big.jpg", "https://www.x.com/3.webp"])
        lots = [{"src": f"https://img.x.com/{i}.jpg", "w": 800} for i in range(40)]
        self.assertEqual(len(ac.pick_photos(lots, URL)), ac.DEEP_PHOTOS * 2)

    def test_photo_ok(self):
        self.assertTrue(ac.photo_ok("image/jpeg", b"x" * 100))
        self.assertTrue(ac.photo_ok("image/webp; charset=binary", b"x"))
        self.assertFalse(ac.photo_ok("image/gif", b"x"))
        self.assertFalse(ac.photo_ok("text/html", b"<html>"))
        self.assertFalse(ac.photo_ok("image/png", b""))
        self.assertFalse(ac.photo_ok("image/png", None))
        self.assertFalse(ac.photo_ok("image/jpeg", b"x" * (ac.DEEP_PHOTO_BYTES + 1)))
        self.assertTrue(ac.photo_ok("image/jpeg", b"x" * ac.DEEP_PHOTO_BYTES))
        # The whole request's room for photos.
        self.assertFalse(ac.photo_ok("image/jpeg", b"x" * 1000, used=ac.DEEP_PHOTOS_TOTAL - 999))

    def test_page_dict(self):
        p = ac.page_dict(URL, " Clean  title\n", ["https://www.carfax.com/a", "https://x.com"], ["AAAA"] * 12)
        self.assertEqual(p, {"url": URL, "text": "Clean title", "links": ["https://www.carfax.com/a"], "photos": ["AAAA"] * ac.DEEP_PHOTOS})
        self.assertNotIn("error", p)
        bad = ac.page_dict(URL, "some text", ["https://www.carfax.com/a"], ["AAAA"], "a bot check")
        self.assertEqual(bad, {"url": URL, "text": "", "links": [], "photos": [], "error": "a bot check"})


class Resp:
    def __init__(self, status=200, ctype="image/jpeg", body=b"jpg"):
        self.ok, self.headers, self._body = 200 <= status < 300, {"content-type": ctype}, body

    def body(self):
        return self._body


class Ctx:
    def __init__(self, answers):
        self.answers, self.asked = answers, []
        self.request = self

    def get(self, url, timeout=None):
        self.asked.append(url)
        a = self.answers[url]
        if isinstance(a, Exception):
            raise a
        return a


class Fetch(unittest.TestCase):
    def test_once_each_skip_failures(self):
        ctx = Ctx({"a": Resp(body=b"A"), "b": Resp(404), "c": TimeoutError("slow"), "d": Resp(ctype="text/html"), "e": Resp(ctype="image/png", body=b"E")})
        out = ac.fetch_photos(ctx, list("abcde"), time.monotonic() + 60)
        self.assertEqual(out, [base64.b64encode(b"A").decode(), base64.b64encode(b"E").decode()])
        self.assertEqual(ctx.asked, list("abcde"))  # one try each, never again
        self.assertFalse(out[0].startswith("data:"))

    def test_stops_at_eight_and_at_the_end(self):
        ctx = Ctx({str(i): Resp() for i in range(16)})
        self.assertEqual(len(ac.fetch_photos(ctx, [str(i) for i in range(16)], time.monotonic() + 60)), ac.DEEP_PHOTOS)
        self.assertEqual(len(ctx.asked), ac.DEEP_PHOTOS)
        late = Ctx({"a": Resp()})
        self.assertEqual(ac.fetch_photos(late, ["a"], time.monotonic() + 1), [])  # under 2 s left: none started
        self.assertEqual(late.asked, [])


class Handshake(unittest.TestCase):
    """deep_checks with VinVerdict's API and the page read stood in."""

    def setUp(self):
        self.api, self.sent, self.read = ac.api, [], []
        self.save = ac.save
        ac.save = lambda *a, **k: None
        self.rows = [{"where": "Web", "search": "s1", "kept": [{"url": URL, "label": "2017 Accord Hybrid"}]}]
        self.result = {"key": ac.listing_key(URL), "name": "2017 Honda Accord Hybrid Touring", "price": 14500, "decision": "Skip it"}

    def tearDown(self):
        ac.api, ac.save = self.api, self.save

    def answers(self, *got):
        queue = list(got)

        def fake(cfg, payload, timeout=60):
            self.sent.append((payload, timeout))
            return queue.pop(0) if queue else {"stop": "No more today."}
        ac.api = fake

    def gather(self, url):
        self.read.append(url)
        return ac.page_dict(url, "Clean title, one owner", [], ["AAAA"])

    def run_deep(self, gather=True):
        return ac.deep_checks({"key": "secret"}, self.rows, {}, gather=self.gather if gather else None)

    def test_old_server(self):
        # A VinVerdict without the handshake: one request per car, no page read.
        self.answers({"result": self.result, "left": 0, "note": "1 of 3 today"})
        out = self.run_deep()
        self.assertEqual(out, [self.result])
        self.assertEqual(len(self.sent), 1)
        self.assertEqual(self.read, [])
        self.assertNotIn("page", self.sent[0][0])

    def test_gather_then_result(self):
        report = {"call": "skip", "callText": "Don't buy it as listed", "url": "https://vinverdict.vercel.app/reports#x"}
        self.answers({"gather": {"url": URL, "key": "k"}, "left": 2, "note": "1 of 3"}, {"result": self.result, "left": 0, "report": report})
        out = self.run_deep()
        self.assertEqual(out, [self.result])
        self.assertEqual(self.read, [URL])
        first, second = self.sent
        self.assertEqual(second[0]["page"], {"url": URL, "text": "Clean title, one owner", "links": [], "photos": ["AAAA"]})
        self.assertEqual({k: v for k, v in second[0].items() if k != "page"}, first[0])  # the same request, plus the page
        self.assertEqual((first[1], second[1]), (90, 120))
        self.assertEqual(ac.deep_report_line(self.result, report),
                         "Deep report: 2017 Honda Accord Hybrid Touring: Don't buy it as listed (on VinVerdict's Deep checks page)")

    def test_one_gather_per_car(self):
        # Asked again after the page was sent: not read twice; the car is left for another run.
        self.answers({"gather": {"url": URL, "key": "k"}, "left": 2}, {"gather": {"url": URL, "key": "k"}, "left": 2})
        self.assertEqual(self.run_deep(), [])
        self.assertEqual(self.read, [URL])
        self.assertEqual(len(self.sent), 2)

    def test_no_browser(self):
        self.answers({"gather": {"url": URL, "key": "k"}, "left": 1}, {"result": self.result, "left": 0, "free": True})
        self.assertEqual(self.run_deep(gather=False), [self.result])
        self.assertEqual(self.sent[1][0]["page"]["error"], "the run's browser wasn't open")

    def test_free_extra_counts_as_a_result(self):
        other = {**self.result, "key": "other", "name": "2015 Toyota Camry Hybrid XLE"}
        self.answers({"result": self.result, "left": 1}, {"result": other, "left": 0, "free": True})
        self.assertEqual(len(self.run_deep()), 2)

    def test_report_line(self):
        self.assertIsNone(ac.deep_report_line(self.result, None))
        self.assertIsNone(ac.deep_report_line(self.result, {"callText": "  "}))
        # A call that already names the car isn't named twice.
        self.assertEqual(ac.deep_report_line(self.result, {"callText": "2017 Honda Accord Hybrid Touring: Buy it"}),
                         "Deep report: 2017 Honda Accord Hybrid Touring: Buy it (on VinVerdict's Deep checks page)")



class Reports(unittest.TestCase):
    def test_newest_reports_ride_in_the_run_report(self):
        state = {"deep": {
            "a": {"at": 1, "report": {"key": "a"}},
            "b": {"at": 3, "report": {"key": "b"}},
            "c": {"at": 2},
            "d": {"at": 4, "report": {"key": "d"}},
            "e": {"at": 5, "report": {"key": "e"}},
        }}
        self.assertEqual([r["key"] for r in ac.kept_reports(state)], ["e", "d", "b"])
        self.assertEqual(ac.kept_reports({}), [])

if __name__ == "__main__":
    unittest.main()
