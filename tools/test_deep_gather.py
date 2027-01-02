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
import offline  # noqa: E402,F401  (no test reaches the internet)
import auto_collect as ac  # noqa: E402

URL = "https://www.example-dealer.com/used/2017-honda-accord-hybrid-123"


class Ask(unittest.TestCase):
    def test_gather_request(self):
        self.assertEqual(ac.gather_request({"gather": {"url": URL, "key": "k1"}, "left": 2}), {"url": URL, "key": "k1"})
        self.assertEqual(ac.gather_request({"gather": {"url": URL, "key": "k1", "search": 7}}), {"url": URL, "key": "k1", "search": 7})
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
        self.assertEqual(ac.cap_text("  2017  Accord\n\n\tHybrid \r\n"), "2017 Accord\nHybrid")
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
            {"src": "", "w": 0, "data": "https://img.x.com/lazy.jpg"},  # loads late: its own address, size unknown
            {"src": "https://img.x.com/unloaded.jpg", "w": 0},  # not loaded, no other address: skipped
            {"src": "data:image/png;base64,AAAA", "w": 800},  # not a web address
            {"src": "blob:https://x.com/1", "w": 800},
            {"src": "/3.webp#zoom", "w": 640},  # relative, fragment dropped
            "not an image",
        ]
        self.assertEqual(ac.pick_photos(imgs, "https://www.x.com/listing/9"),
                         ["https://img.x.com/1.jpg", "https://www.x.com/2-big.jpg", "https://img.x.com/lazy.jpg", "https://www.x.com/3.webp"])

    def test_late_gallery(self):
        # A Carsforsale dealer's page (Dec 27): one photo loaded, 35 behind the same drawing, the logo at 600 px.
        draw = "https://cdn.x.com/images/sports_car_front_view-700.png"
        car = lambda k: f"https://cdn.x.com/{k}/800x600/2014-honda-accord.jpg"
        imgs = [{"src": "https://cdn.x.com/dealerlogos/1/logo.png", "w": 600}, {"src": car(1), "w": 800}]
        imgs += [{"src": draw, "w": 700, "data": car(k)} for k in range(2, 37)] * 2  # the gallery and its full-screen copy
        imgs += [{"src": draw, "w": 700}, {"src": "https://cdn.x.com/similar/9.jpg", "w": 800, "other": True}]
        unsure = set()
        got = ac.pick_photos(imgs, URL, unsure=unsure)
        self.assertEqual(got, [car(k) for k in range(1, 37)])
        self.assertEqual(unsure, set(got[1:]))
        self.assertEqual([got.index(u) + 1 for u in ac.spread(got)[:8]], [1, 6, 11, 16, 21, 26, 31, 36])
        self.assertEqual(len(set(ac.spread(got))), 16)
        self.assertEqual(ac.spread(got[:5]), got[:5])
        self.assertEqual(ac.spread(got[:8]), got[:8])
        # Control: loaded since, the same page gives the same photos.
        self.assertEqual(ac.pick_photos([{"src": car(k), "w": 800, "data": car(k)} for k in range(1, 37)], URL), got)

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

    def test_a_late_thumbnail_is_no_photo(self):
        ctx = Ctx({"small": Resp(body=b"x" * 5_000), "big": Resp(body=b"x" * 50_000), "seen": Resp(body=b"x" * 5_000)})
        took = []
        self.assertEqual(len(ac.fetch_photos(ctx, ["small", "big", "seen"], time.monotonic() + 60, {"small", "big"}, took)), 2)
        self.assertEqual(took, ["big", "seen"])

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
        # Asked again after the page was sent: not read twice; the car is left for another run, and the next one asked for.
        self.answers({"gather": {"url": URL, "key": "k"}, "left": 2}, {"gather": {"url": URL, "key": "k"}, "left": 2})
        self.assertEqual(self.run_deep(), [])
        self.assertEqual(self.read, [URL])
        self.assertEqual([("page" in p, p["tried"]) for p, _ in self.sent], [(False, []), (True, []), (False, ["k"])])

    def test_no_browser(self):
        self.answers({"gather": {"url": URL, "key": "k"}, "left": 1}, {"result": self.result, "left": 0, "free": True})
        self.assertEqual(self.run_deep(gather=False), [self.result])
        self.assertEqual(self.sent[1][0]["page"]["error"], "the run's browser wasn't open")

    def test_free_extra_counts_as_a_result(self):
        other = {**self.result, "key": "other", "name": "2015 Toyota Camry Hybrid XLE"}
        self.answers({"result": self.result, "left": 1}, {"result": other, "left": 0, "free": True})
        self.assertEqual(len(self.run_deep()), 2)

    def test_asks_with_nothing_found_and_the_weeks_answers(self):
        # A run with no fits still asks: a car already on the board may be waiting only for its deep check.
        state = {"deep": {"old": {"at": time.time() - 86400, "day": "2000-01-01", "price": 9000, "result": {**self.result, "key": "old"}}}}
        self.rows = []
        self.answers({"stop": "Nothing to check."})
        self.assertEqual([r["key"] for r in ac.deep_checks({"key": "secret"}, self.rows, state)], ["old"])
        body = self.sent[0][0]
        self.assertEqual((body["fits"], body["tried"], [d["key"] for d in body["deep"]]), ([], [], ["old"]))

    def test_no_answer_twice_a_day_is_said(self):
        state = {}
        for n in range(3):
            self.answers({"gather": {"url": URL, "key": "k"}}, {"error": "timed out"})
            ac.deep_checks({"key": "secret"}, self.rows, state, gather=self.gather)
        # Three requests a run: the car, its page, then the others (never that car again in the same run).
        self.assertEqual([p["tried"] for p, _ in self.sent], [[], [], ["k"]] * 2 + [["k"], [], ["k"]])
        state["deep_tries"]["k"]["day"] = "2000-01-01"  # another day: tried again
        self.answers({"stop": "x"})
        ac.deep_checks({"key": "secret"}, self.rows, state)
        self.assertEqual(self.sent[-1][0]["tried"], [])

    def test_the_weeks_answers_newest_whole_older_short(self):
        checked = {str(i): {"at": i, "result": {"key": str(i), "done": {"priced": True}, "reasons": ["a", "b"], "confirmed": [1]}} for i in range(50)}
        out = ac.kept_answers(checked)
        self.assertEqual((len(out), out[0]["key"], out[0]["confirmed"], out[9]["reasons"]), (40, "49", [1], ["a", "b"]))
        self.assertEqual((out[10]["confirmed"], out[10]["reasons"], out[10]["done"]), ([], ["a"], {"priced": True}))
        self.assertEqual(checked["0"]["result"]["confirmed"], [1])  # what's kept isn't changed
        self.assertEqual(len(ac.kept_answers(checked, n=ac.DEEP_SENT)), 50)  # a request carries them all
        # A complete check never gives its place to newer ones cut short: a part that didn't run, or no AI review.
        checked["3"]["result"] = {"key": "3", "by": "ai", "done": {"priced": True, "pageRead": True}}
        checked["4"]["result"] = {"key": "4", "by": "code", "done": {"priced": True}}
        checked["5"]["result"] = {"key": "5", "by": "ai", "done": {"priced": False}}
        self.assertEqual([r["key"] for r in ac.kept_answers(checked)][:3], ["3", "49", "48"])

    def test_a_clean_answer_never_goes_without_the_same_cars_bad_news(self):
        ok = {"priced": True, "pageRead": True}
        checked = {str(i): {"at": i, "result": {"key": str(i), "vin": f"V{i}", "by": "ai", "done": ok}} for i in range(60)}
        bad = {"accident": {"fit": {"accident": {"status": "reported"}}}, "title": {"fit": {"title": {"status": "branded"}}},
               "skip": {"decision": "skip"}, "call": {"report": {"call": "skip"}}}
        for i, (k, r) in enumerate(bad.items()):
            checked[k] = {"at": -5, "result": {"key": k, "vin": f"v{50 + i}", "by": "code", **r}}
        keys = [r["key"] for r in ac.kept_answers(checked)]
        self.assertEqual((len(keys), len(set(keys))), (40, 40))
        for i, k in enumerate(bad):
            self.assertEqual(keys.index(k) + 1, keys.index(str(50 + i)))
        self.assertNotIn("0", keys)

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
        # None is in VinVerdict's inbox yet: all of them ride along, or their cars could never be recommended (Dec 26).
        self.assertEqual([r["key"] for r in ac.kept_reports(state)], ["e", "d", "b", "a"])
        for k in "abde":
            state["deep"][k]["result"] = {"key": k, "report": {"call": "buy-if", "saved": k != "a"}}
        self.assertEqual([r["key"] for r in ac.kept_reports(state)], ["a", "e", "d", "b"])
        many = {"deep": {str(i): {"at": i, "report": {"key": str(i)}} for i in range(20)}}
        self.assertEqual(len(ac.kept_reports(many)), 8)
        self.assertEqual(ac.kept_reports({}), [])


class LaterReview(unittest.TestCase):
    """A deep check made while the free AI was busy: its review is asked for alone, from the facts kept."""

    def setUp(self):
        self.api, self.save, self.sent = ac.api, ac.save, []
        ac.save = lambda *a, **k: None
        self.got = {"result": {"key": "a", "at": "T", "by": "ai", "decision": "closer-look", "report": {"call": "buy-if"}}, "report": {"key": "a", "at": "T", "by": "ai"}}

        def fake(cfg, payload, timeout=60):
            self.sent.append(payload)
            return self.got if payload["op"] == "deep_ai" else {"stop": "No more today."}
        ac.api = fake
        self.state = {"deep": {"a": {"at": time.time() - 9000, "day": "2000-01-01", "price": 9000, "facts": [{"id": "price"}], "report": {"key": "a", "at": "T", "by": "code"},
                                     "result": {"key": "a", "at": "T", "by": "code", "decision": "closer-look", "report": {"call": "buy-if", "saved": True}}}}}

    def tearDown(self):
        ac.api, ac.save = self.api, self.save

    def test_asked_first_and_never_a_new_check(self):
        out = ac.deep_checks({"key": "k"}, [], self.state)
        self.assertEqual([p["op"] for p in self.sent], ["deep_ai", "deep"])
        self.assertEqual(out[0]["by"], "ai")
        self.assertNotIn("facts", self.state["deep"]["a"])
        self.assertEqual((self.sent[1]["resume"], self.sent[1]["today"], self.sent[1]["today_paid"]), (["a"], 0, 0))
        self.assertEqual(self.state["deep"]["a"]["price"], 9000)

    def test_still_busy_or_an_older_server_changes_nothing(self):
        for got in ({"result": None}, {"error": "Unknown request."}, {"error": "HTTP 503"}):
            self.got = got
            self.assertEqual(ac.finish_reviews({}, self.state), 0)
        self.assertEqual(self.state["deep"]["a"]["result"]["by"], "code")
        self.assertIn("facts", self.state["deep"]["a"])

    def test_one_that_can_never_be_reviewed_doesnt_hold_up_the_others(self):
        good = self.got
        first = self.state["deep"]["a"]
        for never in ({"result": None, "drop": True}, {"error": "The deep check wasn't understood."}):
            self.state["deep"] = {"old": {**first, "at": time.time(), "result": {**first["result"], "key": "old"}}, "a": dict(first)}
            ac.api = lambda cfg, p, timeout=60: never if p["result"]["key"] == "old" else good
            self.assertEqual(ac.finish_reviews({}, self.state), 1)
            self.assertNotIn("facts", self.state["deep"]["old"])
            self.assertEqual(self.state["deep"]["a"]["result"]["by"], "ai")

    def test_without_its_facts_it_cant_be_finished_for_free(self):
        self.state["deep"]["a"].pop("facts")
        ac.deep_checks({"key": "k"}, [], self.state)
        self.assertEqual([p["op"] for p in self.sent], ["deep"])
        self.assertEqual(self.sent[0]["resume"], [])

    def test_the_facts_come_with_the_answer(self):
        state = {}
        ac.api = lambda cfg, payload, timeout=60: {"result": {"key": "b", "name": "x", "price": 1, "decision": "closer-look"}, "left": 0, "retry": [{"id": "price"}]}
        ac.deep_checks({"key": "k"}, [], state)
        self.assertEqual(state["deep"]["b"]["facts"], [{"id": "price"}])

    def test_a_report_the_last_run_carried_is_said_in_the_next_requests_only(self):
        self.state["deep"]["a"]["result"]["report"].pop("saved")
        ac.mark_on_page(self.state, [{"key": "a", "at": "T", "by": "code"}])
        self.assertTrue(ac.kept_answers(self.state["deep"], on_page=True)[0]["report"]["saved"])
        self.assertNotIn("saved", ac.kept_answers(self.state["deep"])[0]["report"])  # a run report is marked by VinVerdict
        ac.mark_on_page(self.state, [{"key": "a", "at": "T", "by": "ai"}])
        self.assertNotIn("saved", ac.kept_answers(self.state["deep"], on_page=True)[0]["report"])


class PhotosOnPage(unittest.TestCase):
    def test_none_only_when_nothing_could_be_a_photo(self):
        self.assertEqual(ac.photos_on_page([], []), 0)
        self.assertEqual(ac.photos_on_page([{"src": "logo.png", "w": 80}], []), 0)
        self.assertEqual(ac.photos_on_page([{"src": "lazy.jpg", "w": 0}], []), 1)  # not loaded: may be a photo
        self.assertEqual(ac.photos_on_page([{"src": "a.jpg", "w": 640}], ["a.jpg"]), 1)
        self.assertEqual(ac.photos_on_page(None, []), 0)


class Flush(unittest.TestCase):
    def test_the_noon_delivery_carries_the_deep_answers(self):
        ac.save(ac.STATE, {"deep": {"a": {"at": time.time(), "price": 1, "result": {"key": "a"}}}})
        try:
            self.assertEqual([r["key"] for r in ac.flush_body()["deep"]], ["a"])
        finally:
            ac.STATE.unlink()
        self.assertEqual(ac.flush_body(), {"op": "flush", "deep": [], "listed": []})


if __name__ == "__main__":
    unittest.main()
