"""
The cloud's slot (tools/profile_slot.py), with a made-up VinVerdict and made-up pages: nothing is opened.

Run: .venv\\Scripts\\python -I tools/test_profile_slot.py
"""
import re
import sys
import unittest
import urllib.error
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import profile_slot as ps  # noqa: E402

NOW = datetime(2026, 12, 28, 6, 50, tzinfo=timezone.utc).timestamp()
VIN = "1HGCR2F30FA000001"
PAGE = f"<html><title>2015 Honda Accord</title><body><h1>2015 Honda Accord EX</h1><script>var x=1</script><p>$9,900</p><p>VIN {VIN}</p></body></html>"


def item(url="https://www.dealer.example.com/car/1", vin=VIN):
    return {"url": url, "search": 7, "expect": {"year": 2015, "model": "Accord", "vin": vin}}


class Cloud(unittest.TestCase):
    def setUp(self):
        self.asked, self.said, self.got = [], [], []
        self.claim = {"ok": True, "token": 9, "slot": "2026-12-28T06Z"}
        self.items, self.pages, self.searches, self.saved = [item()], {}, [{"id": 7, "profile": {"rev": 1}}], {"saved": True}

    def ask(self, b):
        self.asked.append(b)
        if b["op"] == "searches":
            return {"searches": self.searches}
        if b["op"] == "slot":
            return self.claim if b["do"] == "claim" else {"ok": True}
        if b["op"] == "listed_plan":
            return {"items": self.items}
        if b["op"] == "listed":
            return {"entries": [{"key": "k", "url": c["url"], "state": "listed"} for c in b["checks"]]}
        return self.saved

    def get(self, url, most=0):
        self.got.append(url)
        x = self.pages.get(url, "User-agent: *\nAllow: /" if url.endswith("/robots.txt") else PAGE)
        if isinstance(x, Exception):
            raise x
        return x, url

    def run_it(self, key="secret-key"):
        code = ps.main(key, self.ask, self.get, lambda: NOW, self.said.append)
        out = " ".join(self.said)
        for private in ("secret-key", VIN, "dealer.example", "Accord", "http"):
            self.assertNotIn(private, out.replace("HTTP", ""))
        return code, out

    def ops(self):
        return [b["op"] + (":" + b["do"] if "do" in b else "") for b in self.asked]

    def test_off_without_the_secret(self):
        code, out = self.run_it(None)
        self.assertEqual((code, self.asked, self.got), (0, [], []))
        self.assertIn("Off", out)

    def test_nothing_unless_the_slot_is_free_and_set_up(self):
        for why in ("busy", "done", "partial", "not-set-up", "unreachable", "off"):
            self.setUp()
            self.claim = {"ok": False, "why": why, "slot": "2026-12-28T06Z"}
            code, out = self.run_it()
            self.assertEqual((code, self.ops(), self.got), (0, ["searches", "slot:claim"], []), why)
            self.assertIn("Nothing was done", out)
        self.setUp()
        self.searches = [{"id": 1}]
        self.assertEqual((self.run_it()[0], self.ops()), (0, ["searches"]))

    def test_confirms_a_dealers_page_and_claims_nothing_else(self):
        code, out = self.run_it()
        self.assertEqual(self.ops(), ["searches", "slot:claim", "listed_plan", "listed", "cloud_report", "slot:finish"])
        r = self.asked[-2]
        self.assertEqual((code, r["token"], len(r["report"]["listed"])), (0, 9, 1))
        c = r["report"]["coverage"]
        self.assertEqual((c["by"], c["state"], c["states"], c["sources"][0]["id"]), ("cloud", "partial", {}, "dealers"))
        self.assertIs(self.asked[-1]["done"], False)
        self.assertNotIn("var x", self.asked[3]["checks"][0]["main"])
        self.assertEqual(self.got, ["https://www.dealer.example.com/robots.txt", "https://www.dealer.example.com/car/1"])
        self.assertIn("1 still listed, 0 left", out)

    def test_never_says_a_car_is_gone(self):
        u = item()["url"]
        gone = urllib.error.HTTPError(u, 404, "no", None, None)
        for page in (gone, urllib.error.HTTPError(u, 403, "no", None, None), TimeoutError(), ps.Refused("x"), "<p>Other cars</p>", "",
                     PAGE.replace("<p>$", "<div hidden>This vehicle has been sold</div><p>$"), PAGE.replace("var x=1", '{"sold": true}'), PAGE + "<b>SOLD</b>", PAGE + "schema.org/OutOfStock", "captcha " + PAGE):
            self.setUp()
            self.pages[u] = page
            code, out = self.run_it()
            self.assertEqual((code, "cloud_report" in self.ops(), "listed" in self.ops()), (0, False, False), str(page)[:80])
            self.assertIn("0 still listed, 1 left for the PC", out)

    def test_what_vinverdict_cant_confirm_isnt_kept(self):
        real = self.ask
        ask = lambda b: {"entries": [{"key": "k", "state": s} for s in ("gone", "unknown")]} if b["op"] == "listed" else real(b)  # noqa: E731
        ps.main("k", ask, self.get, lambda: NOW, self.said.append)
        self.assertNotIn("cloud_report", self.ops())

    def test_robots_txt_is_kept(self):
        r = "https://www.dealer.example.com/robots.txt"
        err = lambda c: urllib.error.HTTPError(r, c, "x", None, None)  # noqa: E731
        for said, ok in (("User-agent: *\nDisallow: /", False), ("User-agent: VinVerdict-collector\nDisallow: /car", False), ("User-agent: *\nDisallow: /admin", True), (err(404), True), (err(403), False), (err(500), False), (TimeoutError(), False)):
            self.pages[r] = said
            self.assertEqual(ps.robots_allow(item()["url"], self.get), ok, str(said))

    def test_listing_sites_and_odd_addresses_are_left(self):
        for u in ("https://www.facebook.com/marketplace/item/1", "https://sfbay.craigslist.org/x.html", "https://www.cars.com/x", "http://dealer.example.com/1", "https://127.0.0.1/x", "https://2130706433/x", "https://0x7f.0.0.1/x", "https://[::1]/x", "https://localhost/x", "https://a:b@dealer.example.com/", "https://dealer.example.com:8443/", "javascript:alert(1)", "https://[bad"):
            self.assertFalse(ps.dealer_page(u), u)
        self.assertTrue(ps.dealer_page("https://www.mycars.com/x"))
        self.items = [item("https://www.cargurus.com/1"), item("https://dealer.example.com/1"), item("https://dealer.example.com/2")]
        self.assertIn("3 shortlisted cars due a look, 1 opened, 1 still listed, 2 left", self.run_it()[1])

    def test_an_inside_address_isnt_opened(self):
        for ip, ok in (("10.0.0.5", False), ("169.254.169.254", False), ("127.0.0.1", False), ("93.184.216.34", True)):
            with mock.patch.object(ps.socket, "getaddrinfo", return_value=[(0, 0, 0, "", (ip, 443))]):
                self.assertEqual(ps.public_host("dealer.example.com"), ok, ip)
                req = ps.urllib.request.Request("https://dealer.example.com/1")
                if not ok:
                    with self.assertRaises(ps.Refused):
                        ps.fetch("https://dealer.example.com/1")
                    with self.assertRaises(ps.Refused):
                        ps.SameRules().redirect_request(req, None, 302, "", {}, "https://www.dealer.example.com/2")
                else:
                    self.assertTrue(ps.SameRules().redirect_request(req, None, 302, "", {}, "https://www.dealer.example.com/2"))
                    with self.assertRaises(ps.Refused):
                        ps.SameRules().redirect_request(req, None, 302, "", {}, "https://elsewhere.example.net/2")

    def test_a_late_report_is_dropped_quietly_and_a_lost_connection_is_said(self):
        self.saved = {"error": "HTTP 409"}
        self.assertEqual(self.run_it()[0], 0)

        def off(b):
            raise OSError("https://private")
        self.assertEqual(ps.main("k", off, self.get, lambda: NOW, self.said.append), 1)
        self.assertNotIn("private", self.said[-1])

    def test_the_workflow_is_locked_down(self):
        at = Path(__file__).resolve().parent.parent / ".github" / "workflows" / "profile-slot.yml"
        if not at.exists():
            self.skipTest("the cloud workflow isn't in this repo yet: it waits for its own review")
        y = at.read_text(encoding="utf-8")
        self.assertTrue(all(re.search(r"@[0-9a-f]{40} # v", x) for x in re.findall(r"uses:.*", y)))
        self.assertIn("permissions:\n  contents: read\n", y)
        self.assertNotIn("write", y.split("jobs:")[1])
        self.assertIn("cron: '50 0,6,12,18 * * *'", y)


if __name__ == "__main__":
    unittest.main()
