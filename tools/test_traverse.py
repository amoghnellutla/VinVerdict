"""
Reading a results page to its end (tools/traverse.py), in a real Chromium against made-up pages on 127.0.0.1 only: every
address outside it is refused. None of this is proof of how a live site behaves.

Run: .venv\\Scripts\\python -I tools/test_traverse.py
"""
import contextlib
import http.server
import io
import json
import os
import re
import sys
import tempfile
import threading
import time
import unittest
import urllib.parse
from pathlib import Path

os.environ["VV_COLLECTOR_HOME"] = tempfile.mkdtemp(prefix="vv-collector-test-")
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import offline  # noqa: E402,F401  (no test reaches the internet)
import auto_collect as ac  # noqa: E402
import profile_jobs as pj  # noqa: E402
import traverse as tv  # noqa: E402


def reader_script() -> str:
    """The page reader as VinVerdict hands it out (src/lib/deal/collect.ts collectSource)."""
    lib = HERE.parent / "src" / "lib" / "deal"
    link = re.search(r"LISTING_LINK = String\.raw`(.*?)`;", (lib / "listing-link.ts").read_text(encoding="utf-8"), re.S)[1]
    src = re.search(r"const SOURCE = String\.raw`(.*?)`;\n", (lib / "collect.ts").read_text(encoding="utf-8").replace("\r\n", "\n"), re.S)[1]
    return src.replace("__ORIGIN__", '"https://example.invalid"').replace("__MAX__", "80").replace("__PAGE__", "6000").replace("__RE__", json.dumps(link))


SCRIPT = reader_script()
# A reader from before 2027-01-01: no id, no count of what it left out.
OLD_SCRIPT = r"""(function(){ var RE = /cars\.com\/vehicledetail\//, out = [], seen = {}, as = document.querySelectorAll("a[href]");
  for (var i = 0; i < as.length && out.length < 400; i++) { var u = as[i].origin + as[i].pathname, c = as[i].closest(".card"); if (!RE.test(u) || seen[u] || !/\$\d/.test(c.innerText)) continue; seen[u] = 1; out.push({ u: u, t: c.innerText }); }
  if (!out.length) { alert("none"); return; }
  window.open("https://example.invalid/collect#collect=" + encodeURIComponent(JSON.stringify({ from: "x", items: out }))); })();"""
tv.SOURCES["fixture"] = tv.Source("fixture", robots_search=True, robots_listing=False)
tv.SOURCES["cards"] = tv.Source("cards", card=".card", robots_search=True, a_turn=9)
tv.SOURCES["slow"] = tv.Source("slow", card=".card", no_total=True, a_turn=1, robots_search=True)
tv.SOURCES["closed"] = tv.Source("closed", card=".card", robots_search=False)
tv.SOURCES["sections"] = tv.Source("sections", card=".card", parts=("section.part", ".n", "button.more"), steps=("more", "scroll"), ends=True, robots_search=True)


def url(i) -> str:
    return f"https://www.cars.com/vehicledetail/car-{i:06d}/"


def card(i, price="$9,500", ad="", words=None, year=2015, pic=True, vin="", dealer=True) -> str:
    img = '<img alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="60" height="40">' if pic else ""
    return (f'<li class="card">{f"<small>{ad}</small>" if ad else ""}<a href="{url(i)}?pos=1">{img}</a><h3><a href="{url(i)}">{words or f"{year} Honda Civic LX"}</a></h3>'
            f'<p>{80 + i % 50},000 mi</p><p>{price}</p>{f"<p>VIN {vin}</p>" if vin else ""}{"<a href=/dealer/7>Smith Honda</a>" if dealer else ""}<button>Next photo</button></li>')


def pager(n, last, base, disabled_next=True) -> str:
    link = lambda k: f'<a href="{base}&page={k}" aria-label="Page {k}"{" aria-current=page" if k == n else ""}>{k}</a>'  # noqa: E731
    nxt = f'<a href="{base}&page={n + 1}" aria-label="Go to next page">&rsaquo;</a>' if n < last else '<a aria-disabled="true" href="#" aria-label="Go to next page">&rsaquo;</a>'
    return f'<nav aria-label="Pagination">{"".join(link(k) for k in range(1, last + 1))}{nxt}</nav>'


GALLERY = '<div class="photo-carousel"><button aria-label="Next">&rsaquo;</button><button>2</button></div><aside class="filters"><button>Show more</button><span>(32) results</span></aside>'


def html(body, title="Used Honda Civic", script="") -> str:
    return f'<!doctype html><html><head><title>{title}</title><style>.card{{height:130px;border:1px solid #ccc}}</style></head><body><header><a href="/next">Next</a></header>{GALLERY}<main>{body}</main><script>{script}</script></body></html>'


class Site:
    """A made-up listing site: what each page holds, and what goes wrong on it."""

    def __init__(self, cars=None, size=30):
        self.cars, self.size = cars if cars is not None else list(range(67)), size
        self.fail: dict[int, tuple] = {}   # page -> (status, body, headers), once per entry in `times`
        self.times: dict[int, int] = {}
        self.total = lambda n, lo, hi, of: f"{lo}&ndash;{hi} of {of} results"
        self.extra = lambda n: ("", "")
        self.as_page = lambda n: n         # the page a request for page n really gets
        self.asked: list[int] = []
        self.make = card
        self.raw = None

    def page(self, path: str) -> tuple:
        q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(path).query))
        n = int(q.get("page", 1))
        self.asked.append(n)
        if n in self.fail and self.times.get(n, 1) > 0:
            self.times[n] = self.times.get(n, 1) - 1
            return self.fail[n]
        if self.raw:
            return 200, self.raw(path), {}
        n = self.as_page(n)
        last = max(1, -(-len(self.cars) // self.size))
        lo = (n - 1) * self.size
        mine = self.cars[lo:lo + self.size]
        before, after = self.extra(n)
        t = self.total(n, lo + 1, lo + len(mine), len(self.cars))
        base = "/list?" + urllib.parse.urlencode({k: v for k, v in q.items() if k != "page"})
        return 200, html(f'<h2 class="results-count" id="results-count">{t}</h2><ul class="results">{before}{"".join(self.make(i) for i in mine)}{after}</ul>{pager(n, last, base)}'), {}


class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from playwright.sync_api import sync_playwright
        cls.site = None

        class H(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                if not self.path.startswith("/list"):
                    self.send_response(204)
                    self.end_headers()
                    return
                code, body, head = cls.site.page(self.path)
                if code == 0:  # never answers
                    time.sleep(3)
                    return
                data = body.encode("utf-8")
                self.send_response(code)
                for k, v in {"Content-Type": "text/html; charset=utf-8", "Content-Length": str(len(data)), **head}.items():
                    self.send_header(k, v)
                self.end_headers()
                with contextlib.suppress(OSError):
                    self.wfile.write(data)

            def log_message(self, *a):
                pass

        cls.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
        cls.srv.daemon_threads = True
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.home = f"http://127.0.0.1:{cls.srv.server_port}"
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch()

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()
        cls.srv.shutdown()
        cls.srv.server_close()

    def setUp(self):
        self.ctx = self.browser.new_context(viewport={"width": 1000, "height": 700})
        self.ctx.route(lambda u: not u.startswith((self.home, "data:", "about:")), lambda r: r.abort())
        self.addCleanup(self.ctx.close)
        self.page = self.ctx.new_page()
        self.log: list[dict] = []
        self.store: dict[str, dict] = {}   # what VinVerdict would hold, by listing
        self.alerts: list[str] = []
        self.batches: list[int] = []
        self.save_ok = lambda n: True
        self.turns = tv.Turns(Path(tempfile.mkdtemp()) / "page-turns.json")
        self.clock = time.time

    def save(self, items):
        self.batches.append(len(items))
        if not self.save_ok(len(self.batches)):
            return False
        for i in items:
            k = tv.listing_key(i["u"])
            if k not in self.store:
                self.alerts.append(k)
            self.store[k] = i
        return True

    def job(self, source="fixture", q="make=honda&max_price=20000", **asks):
        return tv.Job(key=f"1|web|{source}", source=source, url=f"{self.home}/list?{q}", lane="other", search=1, asks={"model": "Civic", "minYear": 2014, "maxYear": 2018, "maxPrice": 20000, **asks})

    def reader(self, **more):
        kw = {"wall": ac.bot_wall, "turns": self.turns, "budget": tv.Budget(pages=40, a_job=12), "retry_after": pj.retry_after, "ident": {"run": "r1", "slot": "2027-01-02T00Z"}, "now": self.clock, "patience": 3, "settle": 50, **more}
        return tv.Reader(self.page, lambda ms: self.page.wait_for_timeout(min(ms, 120)), kw.pop("script", SCRIPT), self.save, self.log.append, **kw)

    def go(self, site, job=None, reader=None, **more):
        type(self).site = site
        job = job or self.job()
        r = reader or self.reader(**more)
        self.log.clear()
        at = r.start_url(job)
        a = self.page.goto(at, wait_until="domcontentloaded", timeout=5000)
        end = r.read(job, at=at, code=a.status if a else None, retry=(a.headers or {}).get("retry-after") if a else None)
        self.assertEqual(end, self.log[-1])
        self.adds_up()
        return end

    def pages(self):
        return [r for r in self.log if r["kind"] == "page"]

    def adds_up(self):
        """No difference between the two counts goes unsaid, and no record carries an address or a word of a page."""
        for r in self.pages():
            if r["cards"] is not None and r["status"] != "blocked":
                self.assertEqual(r["cards"], r["extracted"] + sum(r["skipped"].values()) + r["parseFailed"], r)
            self.assertEqual(r["extracted"], r["distinct"] + r["dupes"], r)
            self.assertEqual(r["distinct"], len(set(r["ids"])), r)
        for r in self.log:
            self.assertIn(r["stop"], (None, *tv.STOPS))
            self.assertNotRegex(json.dumps(r), r"https?:|Honda|Civic|Smith")


class Paged(Base):
    def test_three_pages_of_30_30_and_7(self):
        end = self.go(Site())
        self.assertEqual((end["state"], end["stop"], end["distinct"], end["pages"], end["pagesExpected"], end["total"]), ("complete", "end", 67, 3, 3, {"n": 67, "kind": "exact"}))
        ps = self.pages()
        self.assertEqual([(p["page"], p["cards"], p["range"], p["filters"], p["saved"]) for p in ps], [(1, 30, [1, 30], "ok", "ok"), (2, 30, [31, 60], "ok", "ok"), (3, 7, [61, 67], "ok", "ok")])
        self.assertEqual(len({p["query"] for p in ps}), 1)
        self.assertEqual((len(self.store), len(self.alerts), self.batches), (67, 67, [30, 30, 7]))
        self.assertEqual(self.site.asked, [1, 2, 3])  # each page once, none guessed past the last
        self.assertEqual(self.turns.data["jobs"], {})

    def test_page_2_refused_then_all_67_with_none_twice(self):
        for what in ((200, html("<h1>Before we continue...</h1><p>Press &amp; Hold to confirm you are a human</p>", "Access to this page has been denied"), {}), (403, html("<p>Forbidden</p>"), {}), (429, html("<p>Slow down</p>"), {"Retry-After": "7200"})):
            with self.subTest(what[0]):
                self.store.clear(); self.alerts.clear()
                site = Site()
                site.fail[2] = what
                end = self.go(site)
                stop = {200: "blocked", 403: "http-403", 429: "http-429"}[what[0]]
                self.assertEqual((end["state"], end["stop"], end["distinct"], end["total"]["n"] - end["distinct"]), ("partial", stop, 30, 37))
                self.assertEqual([(p["page"], p["status"], p["stop"]) for p in self.pages()], [(1, "ok", None), (2, "blocked", stop)])
                self.assertEqual(bool(end["nextRetry"]), what[0] == 429)
                self.assertEqual(site.asked, [1, 2])  # refused once, not asked again
                end = self.go(site)  # a later run, from what the file kept
                self.assertEqual((end["state"], end["distinct"], len(self.store), len(self.alerts)), ("complete", 67, 67, 67))

    def test_a_restart_goes_on_from_the_page_it_was_on_with_an_overlap(self):
        site = Site(list(range(150)))
        self.go(site, self.job("cards"), budget=tv.Budget(pages=2))
        self.assertEqual((self.log[-1]["stop"], self.log[-1]["distinct"]), ("budget", 90))
        site.asked.clear()
        # What's new since goes to the front of the list: everything else moved down a little.
        site.cars = [900, 901] + site.cars
        self.turns = tv.Turns(self.turns.path)
        end = self.go(site, self.job("cards"))
        self.assertEqual(site.asked, [1, 3, 4, 5, 6])  # the new ones first, then page 3 again and on
        self.assertEqual((end["state"], len(self.store), len(self.alerts)), ("complete", 152, 152))

    def test_an_expired_place_is_begun_again_without_repeats(self):
        site = Site()
        site.fail[3] = (403, "x", {})
        self.go(site)
        t = time.time() + 40 * 3600
        self.clock = lambda: t
        self.turns = tv.Turns(self.turns.path, now=self.clock)
        site.asked.clear()
        end = self.go(site)
        self.assertEqual(self.log[0]["stop"], "cursor-expired")
        self.assertEqual((site.asked, end["state"], end["distinct"], len(self.alerts)), ([1, 2, 3], "complete", 67, 67))

    def test_a_place_the_list_moved_away_from_is_begun_again(self):
        site = Site(list(range(150)))
        self.go(site, self.job("cards"), budget=tv.Budget(pages=2))
        site.cars = list(range(500, 620))  # none of page 3's cars is there any more
        end = self.go(site, self.job("cards"))
        self.assertIn("cursor-expired", [p["stop"] for p in self.pages()])
        self.assertEqual((end["state"], end["distinct"]), ("complete", 120))

    def test_sponsored_cars_repeated_on_every_page(self):
        site = Site()
        site.extra = lambda n: (card(5, ad="Sponsored") + card(40, ad="Sponsored"), card(5, ad="Sponsored"))
        end = self.go(site)
        self.assertEqual((end["state"], end["distinct"], end["cards"], len(self.alerts)), ("complete", 67, 76, 67))
        self.assertEqual([p["dupes"] for p in self.pages()], [2, 2, 1])
        # A paid car that isn't one of the results never stands in for a result that's missing.
        site = Site()
        site.extra = lambda n: (card(900 + n, ad="Sponsored"), "")
        site.total = lambda n, lo, hi, of: f"{lo}-{hi} of 69"
        end = self.go(site)
        self.assertEqual((end["state"], end["stop"], end["distinct"]), ("partial", "end", 70))

    def test_the_list_moves_while_it_is_read(self):
        site = Site()
        asked = site.page

        def moving(path):
            out = asked(path)
            if site.asked[-1] == 1:
                site.cars = site.cars[3:]  # three sold: page 2 starts three further on
            return out
        site.page = moving
        end = self.go(site)
        self.assertEqual((end["state"], end["total"]["n"], end["distinct"]), ("complete", 64, 64))
        site = Site()
        asked2 = site.page

        def growing(path):
            out = asked2(path)
            if site.asked[-1] == 1:
                site.cars = [800, 801, *site.cars]
            return out
        site.page = growing
        self.store.clear()
        end = self.go(site)
        self.assertEqual((end["state"], end["total"]["n"], end["distinct"]), ("complete", 69, 67))  # two came after page 1: within what it grew by

    def test_a_count_that_does_not_add_up_is_not_complete(self):
        site = Site()
        site.total = lambda n, lo, hi, of: f"{lo}-{hi} of 90"
        end = self.go(site)
        self.assertEqual((end["state"], end["stop"], end["distinct"]), ("partial", "end", 67))

    def test_no_total_on_the_page(self):
        site = Site()
        site.total = lambda *a: "Used Honda Civic for sale"
        end = self.go(site)
        self.assertEqual((end["state"], end["stop"], end["total"], end["distinct"]), ("end-unknown-total", "end-no-total", {"n": None, "kind": "unknown"}, 67))

    def test_a_plus_is_never_an_exact_total(self):
        site = Site()
        site.total = lambda *a: "60+ results"
        end = self.go(site)
        self.assertEqual((end["state"], end["stop"], end["total"]["kind"]), ("partial", "cap", "capped"))
        self.assertEqual([tv.part_name(p) for p in self.turns.parts("1|web|fixture")], ["2014-2016", "2017-2018"])

    def test_a_pager_that_goes_nowhere_back_or_round(self):
        site = Site()
        site.as_page = lambda n: 1
        end = self.go(site)
        self.assertEqual((end["state"], end["stop"], end["distinct"]), ("partial", "redirected-first", 30))
        site = Site(list(range(150)))
        site.as_page = lambda n: min(n, 2)
        end = self.go(site, self.job(q="make=honda&q=2"))
        self.assertEqual((end["state"], end["stop"], end["distinct"]), ("partial", "same-page", 60))
        site = Site(list(range(150)))
        site.extra = lambda n: ("", "")
        cars = site.cars
        page0 = site.page

        def part_again(path):  # page 3 is some of page 2's cars, under a pager that says 3
            out = page0(path)
            if site.asked[-1] != 3:
                return out
            lis = re.findall(r"<li class=\"card\">.*?</li>", out[1], re.S)
            return 200, out[1].replace("".join(lis), "".join(card(i) for i in cars[30:50])), {}
        site.page = part_again
        end = self.go(site, self.job(q="make=honda&q=4"))
        self.assertEqual((end["state"], end["stop"], end["distinct"]), ("partial", "stuck-cursor", 60))
        site = Site()
        page = site.page
        site.page = lambda path: (200, page(path)[1].replace(">2<", ">2<", 1), {}) if "page=" not in path else (200, page("/list?make=honda&q=3&page=1")[1].replace("aria-current=page", "").replace('aria-label="Page 2"', 'aria-label="Page 2" aria-current=page'), {})
        end = self.go(site, self.job(q="make=honda&q=3"))
        self.assertEqual((end["state"], end["stop"], end["distinct"]), ("partial", "same-page", 30))

    def test_a_filter_dropped_on_page_2(self):
        site = Site()
        site.make = lambda i: card(i) if i < 30 else card(i, year=2023, price="$31,000")
        end = self.go(site)
        self.assertEqual((end["state"], end["stop"], self.pages()[1]["filters"]), ("partial", "filter-mismatch", "mismatch:year"))
        self.assertEqual(self.turns.data["jobs"]["1|web|fixture"]["n"], 1)  # page 2 isn't somewhere to go back to

    def test_later_pages_have_cars_when_the_first_is_empty(self):
        site = Site(list(range(60)))
        make = site.page
        site.page = lambda path: make(path) if "page=" in path else (200, re.sub(r"<li.*</li>", "", make(path)[1], flags=re.S), {})
        end = self.go(site)
        self.assertEqual((end["distinct"], end["state"], len(self.store)), (30, "partial", 30))
        self.assertEqual([(p["page"], p["status"]) for p in self.pages()], [(1, "failed"), (2, "ok")])

    def test_an_honest_empty_result(self):
        site = Site()
        site.raw = lambda path: html("<h2>0 results</h2><p>No exact matches found. Try fewer filters.</p>")
        end = self.go(site)
        self.assertEqual((end["state"], end["stop"], end["distinct"], self.pages()[0]["status"], self.pages()[0]["cards"]), ("complete", "end", 0, "empty", 0))

    def test_a_page_that_never_filled_in_is_not_empty(self):
        site = Site()
        site.raw = lambda path: html('<ul>' + '<li class="card skeleton" aria-busy="true"></li>' * 8 + "</ul>")
        end = self.go(site, self.job("cards"))
        self.assertEqual((end["state"], end["stop"], self.batches), ("failed", "incomplete-render", []))

    def test_login_and_a_check_before_anything(self):
        for code, body, stop in ((200, html('<form action="/login"><input type="password"></form>'), "login"), (200, html("<p>Just a moment...</p>", "Just a moment..."), "blocked"),
                                 (200, html("<p>Sorry about that. We'll be back on the road shortly.</p><iframe id='px-captcha-modal' style='position:fixed;inset:0;width:100%;height:100%'></iframe>"), "blocked"), (429, html("<p>Too many</p>"), "http-429")):
            with self.subTest(stop):
                site = Site()
                site.fail[1] = (code, body, {"Retry-After": "600"} if code == 429 else {})
                end = self.go(site)
                self.assertEqual((end["state"], end["stop"], self.pages()[0]["status"], site.asked), ("blocked", stop, "blocked", [1]))

    def test_a_page_that_never_answers(self):
        site = Site()
        site.fail[2] = (0, "", {})
        end = self.go(site, patience=1.2)
        self.assertEqual((end["state"], end["stop"], end["distinct"]), ("partial", "timeout", 30))

    def test_a_site_that_gives_one_page_a_turn(self):
        site = Site()
        seen = []
        for _ in range(4):
            site.asked.clear()
            end = self.go(site, self.job("slow"))
            seen.append((list(site.asked), end["state"], end["stop"], end["distinct"]))
        self.assertEqual(seen, [([1], "partial", "budget", 30), ([2], "partial", "budget", 60), ([1], "partial", "budget", 60), ([3], "end-unknown-total", "end-no-total", 67)])
        self.assertEqual(self.log[-1]["pagesExpected"], 3)

    def test_where_robots_txt_says_no_or_cannot_be_read_no_page_more_is_asked_for(self):
        site = Site()
        end = self.go(site, self.job("closed"))
        self.assertEqual((site.asked, end["state"], end["stop"], end["distinct"]), ([1], "partial", "unverified", 30))


class OnePage(Base):
    def test_a_list_that_keeps_20_of_100_cards(self):
        site = Site()
        js = """var box=document.getElementById('v'), all=%s; function draw(){ var a=Math.floor(box.scrollTop/100); document.getElementById('in').innerHTML=all.slice(a,a+20).map(function(h,i){return h.replace('class="card"','class="card" style="position:absolute;height:98px;top:'+((a+i)*100)+'px"')}).join(''); } box.onscroll=draw; draw();""" % json.dumps([card(i) for i in range(100)])
        site.raw = lambda path: html('<h2>100 results</h2><div id="v" style="height:600px;overflow-y:auto"><ul id="in" style="position:relative;height:10000px;margin:0"></ul></div>', script=js)
        end = self.go(site, self.job("cards"))
        self.assertEqual((end["state"], end["distinct"], end["cards"], len(self.alerts)), ("complete", 100, 100, 100))
        self.assertGreater(len(self.pages()), 3)
        self.assertEqual({p["method"] for p in self.pages()[1:]}, {"scroll"})

    def test_an_address_the_site_rewrites_isnt_a_lost_filter(self):
        """Autotrader, 2027-01-02: on page 2 it drops its own price filter from the address while it scrolls; the last 2 cards, too few to judge, ended the list as "the site changed the filters"."""
        site = Site()
        js = """var all=%s, at=0, ul=document.getElementById('in'); function more(n){ ul.innerHTML+=all.slice(at,at+n).join(''); at+=n; } more(6); history.replaceState(null,'','/list?page=2'); addEventListener('scroll',function(){ if(at<8&&scrollY>50) more(2); });""" % json.dumps([card(i) for i in range(30, 38)])

        def raw(path):
            if "page=2" not in path:
                return html(f'<h2>38 results</h2><ul class="results">{"".join(card(i) for i in range(30))}</ul>{pager(1, 2, "/list?make=honda&max_price=20000")}')
            return html(f'<h2>38 results</h2><ul id="in" class="results"></ul><div style="height:900px"></div>{pager(2, 2, "/list?make=honda&max_price=20000")}<script>{js}</script>')
        site.raw = raw
        end = self.go(site)
        self.assertNotEqual(end["stop"], "filter-mismatch")
        self.assertEqual(end["distinct"], 38)

    def test_more_than_400_cards(self):
        site = Site(list(range(437)), size=500)
        end = self.go(site)
        self.assertEqual((end["state"], end["distinct"], end["cards"], len(self.store)), ("complete", 437, 437, 437))

    def test_400_cards_is_the_readers_limit_and_never_the_end(self):
        """AutoTempest's market pages, each "400 cars" (2026-12): a reader that can't be asked for the rest says it stopped short."""
        end = self.go(Site(list(range(437)), size=500), script=OLD_SCRIPT, job=self.job("cards"))
        self.assertEqual((end["state"], end["stop"], end["distinct"], end["cards"]), ("partial", "cap", 400, 437))
        end = self.go(Site(list(range(400)), size=500), script=OLD_SCRIPT, job=self.job("cards"))
        self.assertEqual((end["state"], end["distinct"]), ("complete", 400))
        # The old way of reading a page goes past it too, and says so when it can't.
        type(self).site = Site(list(range(900)), size=900)
        self.page.goto(f"{self.home}/list?make=honda")
        with contextlib.redirect_stdout(io.StringIO()) as said:
            self.assertEqual(len({i["u"] for i in ac.collect_page(self.page, SCRIPT)}), 900)
            self.assertEqual(said.getvalue(), "")
            self.assertEqual(len(ac.collect_page(self.page, OLD_SCRIPT)), 400)
        self.assertIn("first 400", said.getvalue())

    def test_photos_without_prices_and_cards_that_say_nothing(self):
        site = Site(list(range(20)), size=30)
        site.extra = lambda n: ("", card(100, price="Call for price") + card(101, price="See price") + f'<li class="card"><a href="{url(102)}"><img alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="60" height="40"></a></li>'
                                + f'<li class="card"><a href="{url(103)}">$5,500</a></li>' + '<li class="card"><p>2014 Honda Civic</p><p>$7,000</p><a href="/odd/address">See it</a></li>' + '<li class="card"><small>Sponsored</small><p>Insure your car today</p></li>')
        site.total = lambda *a: "25 results"
        end = self.go(site, self.job("cards"))
        p = self.pages()[0]
        self.assertEqual((p["cards"], p["extracted"], p["skipped"], p["parseFailed"]), (26, 20, {"no-price": 2, "image-only": 1, "malformed": 1, "ad": 1}, 1))
        self.assertEqual((end["state"], end["distinct"]), ("complete", 20))
        # The two with words and no price are handed on, so their own page can say it; never counted as offers read.
        self.assertEqual({pj.price_of(v["t"]) for k, v in self.store.items() if "car-0001" in k}, {float("inf")})
        self.assertEqual(len([k for k in self.store if "car-0001" in k]), 2)
        self.assertTrue(all(self.store[k]["t"].startswith("2015 Honda Civic") for k in self.store if "car-0001" in k))

    def test_several_ads_with_one_vin_stay_several_ads(self):
        site = Site(list(range(4)), size=30)
        site.make = lambda i: card(i, vin="19XFB2F56EE072614")
        end = self.go(site)
        self.assertEqual((end["distinct"], self.pages()[0]["dupes"]), (4, 0))

    def test_other_cars_under_the_results_are_kept_but_not_counted(self):
        site = Site(list(range(12)), size=30)
        page = site.page
        site.page = lambda path: (200, page(path)[1].replace("</main>", f'<section><h2>Similar cars you may like</h2><ul>{"".join(card(i) for i in range(700, 705))}</ul></section></main>'), {})
        end = self.go(site, self.job("cards"))
        self.assertEqual((end["distinct"], end["state"], self.pages()[0]["skipped"], len(self.store)), (12, "complete", {"unrelated": 5}, 17))

    def test_lists_side_by_side_each_to_its_own_end(self):
        part = lambda name, n, show, more: f'<section class="part" id="{name}-results"><h2><span class="n">{n}</span></h2><ul>{"".join(card(i) for i in show)}</ul><button class="more" {"" if more else "hidden"}>More {name} Results</button></section>'  # noqa: E731
        js = f"""document.querySelectorAll('button.more').forEach(function(b){{ b.onclick=function(){{ setTimeout(function(){{ b.hidden=true; b.parentElement.querySelector('.n').textContent='80'; b.parentElement.querySelector('ul').insertAdjacentHTML('beforeend', {json.dumps("".join(card(i) for i in range(250, 280)))}); }}, 200); }} }})"""
        site = Site()
        site.raw = lambda path: html(part("cm", "15", range(100, 115), False) + part("ot", "50+", range(200, 250), True), script=js)
        end = self.go(site, self.job("sections"))
        self.assertEqual((end["state"], end["distinct"], end["total"], end["cards"]), ("complete", 95, {"n": 95, "kind": "exact"}, 95))
        self.assertEqual([(p["origin"], p["method"], p["cards"]) for p in self.pages()], [("cm", "first", 15), ("ot", "first", 50), ("ot", "more", 30)])

    def test_the_rest_of_a_list_is_read_in_the_run_s_small_window_too(self):
        # Window.fit draws the page at the corner window's scale; a mouse press never lands there (2027-01-02: 18 lists were cut at their first 50).
        self.ctx.new_cdp_session(self.page).send("Emulation.setDeviceMetricsOverride", {"width": 1280, "height": 1172, "deviceScaleFactor": 0, "mobile": False, "scale": 0.5})
        self.test_lists_side_by_side_each_to_its_own_end()

    def test_a_press_that_landed_isnt_made_again(self):
        self.page.set_content("<button id='b' onclick='window.n = (window.n || 0) + 1'>Load more</button>")
        b = self.page.query_selector("#b")

        class Slow:  # the press lands, then waits for an answer that doesn't come
            def click(s, timeout):
                b.click()
                raise TimeoutError("Timeout exceeded")

            def __getattr__(s, name):
                return getattr(b, name)

        tv.press(self.page, Slow())
        self.assertEqual(self.page.evaluate("window.n"), 1)

    def test_a_load_more_button_that_does_nothing(self):
        site = Site()
        site.raw = lambda path: html(f'<h2>90 results</h2><ul>{"".join(card(i) for i in range(30))}</ul><button>Load more</button>')
        end = self.go(site, patience=1.5)
        self.assertEqual((end["state"], end["stop"], end["distinct"]), ("partial", "stuck-cursor", 30))

    def test_the_page_before_never_answers_for_this_one(self):
        """A list that changes without loading a page, and is empty: the last page's cards are still in window.__vv."""
        site = Site(list(range(5)), size=30)
        for script in (SCRIPT, OLD_SCRIPT):
            with self.subTest(script is SCRIPT):
                type(self).site = site
                self.page.goto(f"{self.home}/list?make=honda")
                self.assertEqual(len(tv.extract(self.page, script, "a")[0]), 5)
                self.page.evaluate("() => { history.pushState(null, '', '/list?make=none'); document.querySelector('ul.results').innerHTML = ''; }")
                self.assertEqual(tv.extract(self.page, script, "b")[0], [])
        # The collector that's out now, which sets no id and clears nothing, gets the reader's own clearing.
        self.page.goto(f"{self.home}/list?make=honda")
        self.assertEqual(len(ac.collect_page(self.page, SCRIPT)), 5)
        self.page.evaluate("() => { document.querySelector('ul.results').innerHTML = ''; }")
        self.assertEqual(ac.collect_page(self.page, SCRIPT), [])

    def test_an_older_reader_still_works(self):
        end = self.go(Site(), script=OLD_SCRIPT, job=self.job("cards"))
        self.assertEqual((end["state"], end["distinct"]), ("complete", 67))

    def test_watching_presses_and_saves_nothing(self):
        type(self).site = site = Site()
        self.page.goto(self.job().url)
        end = self.reader().watch(self.job())
        self.assertEqual((site.asked, self.batches, end["state"], end["stop"], end["distinct"], end["pagesExpected"]), ([1], [], "partial", "budget", 30, 3))
        self.adds_up()


class AdLinks(Base):
    def test_an_advertisers_closed_link_is_an_ad_not_a_car_that_couldnt_be_read(self):
        """AutoTempest's LotLinx cards (2027-01-02): a counted ad link to a host whose robots.txt closes every page."""
        site = Site(list(range(5)))
        site.extra = lambda n: ("", card(900).replace("<a href=", "<a data-x=", 9).replace("</li>", '<a href="https://autos.lotlinx.com/?ad=5YFS4MCE9VP311418&request=AdLink">See it</a></li>'))
        self.go(site)
        p = self.pages()[0]
        self.assertEqual((p["extracted"], p["parseFailed"], p["skipped"].get("ad")), (5, 0, 1))
        self.adds_up()


class Saving(Base):
    def test_a_page_that_was_not_saved_is_read_again(self):
        site = Site()
        self.save_ok = lambda n: n != 2
        end = self.go(site)
        self.assertEqual((end["state"], end["stop"], end["distinct"], site.asked), ("partial", "save-failed", 30, [1, 2]))
        self.assertEqual([p["saved"] for p in self.pages()], ["ok", "failed"])
        self.assertEqual(self.turns.data["jobs"]["1|web|fixture"]["n"], 1)
        self.save_ok = lambda n: True
        end = self.go(site)
        self.assertEqual((end["state"], len(self.store), len(self.alerts)), ("complete", 67, 67))

    def test_stopped_between_saving_and_keeping_the_place(self):
        class Crash(BaseException):
            pass
        site, put = Site(), self.turns.put

        def crash(key, *a, **c):
            if c["n"] == 2:
                raise Crash
            put(key, *a, **c)
        self.turns.put = crash
        with self.assertRaises(Crash):
            self.go(site)
        self.assertEqual(len(self.store), 60)  # page 2 was safe already
        self.turns = tv.Turns(self.turns.path)
        end = self.go(site)
        self.assertEqual((end["state"], end["distinct"], len(self.store), len(self.alerts)), ("complete", 67, 67, 67))


class NoBrowser(unittest.TestCase):
    def test_totals_as_printed(self):
        ex = lambda n: {"n": n, "kind": "exact"}  # noqa: E731
        for texts, want in ((["31–60 of 247"], (ex(247), [31, 60])), (["145 - 153 of 1,049"], (ex(1049), [145, 153])), (["60 Matches"], (ex(60), None)), (["Showing 1 to 30 of 1,000+ results"], ({"n": 1000, "kind": "capped"}, [1, 30])),
                            (["1,000+ results"], ({"n": 1000, "kind": "capped"}, None)), (["over 500 cars"], ({"n": 500, "kind": "capped"}, None)), (["About 1,200 results"], ({"n": 1200, "kind": "estimated"}, None)), (["50+"], ({"n": 50, "kind": "capped"}, None)),
                            (["247 results", "1-30 of 247"], (ex(247), [1, 30])), (["247 results", "32 results"], (tv.UNKNOWN, None)), (["Used 2014 Honda Civic for sale"], (tv.UNKNOWN, None)), ([], (tv.UNKNOWN, None))):
            self.assertEqual(tv.read_total(texts), want, texts)

    def test_filters(self):
        asks = {"model": "Accord", "minYear": 2014, "maxYear": 2018, "maxPrice": 15000}
        ok = ["2015 Honda Accord\n$9,000\n$180/mo"] * 9
        self.assertEqual(tv.check_filters(asks, ok + ["2022 Honda Accord\n$25,000"]), "ok")
        self.assertEqual(tv.check_filters(asks, ["2015 Honda Accord\n$25,000"] * 5), "mismatch:price")
        self.assertEqual(tv.check_filters(asks, ["2015 Ford F-150\n$9,000"] * 5), "mismatch:model")
        self.assertEqual(tv.check_filters(asks, ok[:2]), "unknown")
        self.assertEqual(tv.lost_filter("https://x.com/a?price_high=5&searchRadius=1", "https://x.com/a?searchRadius=1&page=2"), "price")

    def test_a_cut_list_is_divided_without_losing_a_boundary_and_not_for_ever(self):
        t = tv.Turns()
        key, asks = "1|web|autotrader", {"model": "Camry", "minYear": 2015, "maxYear": 2017, "minPrice": 5000, "maxPrice": 15000}
        t.split(key, asks, 1000)
        todo, n = list(t.parts(key)), 0
        while todo and n < 100:
            a = todo.pop()
            n += 1
            before = {tv.part_name(x) for x in t.parts(key)}
            todo += [x for x in t.split(f"{key}#{tv.part_name(a)}", a, 900) if tv.part_name(x) not in before]
        parts = t.parts(key)
        self.assertLessEqual(len(parts), tv.SPLIT_MOST + 1)
        self.assertLess(n, 30)
        for y in (2015, 2016, 2017):
            for p in (5000, 7500, 9999, 10000, 12500, 15000):
                self.assertTrue([x for x in parts if x["minYear"] <= y <= x["maxYear"] and (x["minPrice"] or 0) <= p <= x["maxPrice"]], (y, p))
        # A part that still shows as many as the whole did was no help: not divided again.
        t = tv.Turns()
        a = t.split(key, asks, 1000)[0]
        self.assertEqual(t.split(f"{key}#{tv.part_name(a)}", a, 1000), t.parts(key))
        self.assertEqual(len(t.parts(key)), 2)
        self.assertEqual([tv.part_name(x) for x in tv.subdivide({"minYear": 2015, "maxYear": 2015, "minPrice": 5000, "maxPrice": 5400, "regions": ["east", "west"]})], ["2015 east", "2015 west"])
        self.assertEqual(tv.subdivide({"minYear": 2015, "maxYear": 2015, "minPrice": 5000, "maxPrice": 5400}), [])

    def test_the_budget_keeps_pages_for_the_ones_waiting(self):
        b = tv.Budget(pages=6, a_job=5)
        b.keep_for(["old1", "old2"])
        self.assertEqual(sum(b.take("new") for _ in range(9)), 4)
        self.assertTrue(b.take("old1") and b.take("old2"))
        self.assertFalse(b.take("old1"))
        b = tv.Budget(pages=6, seconds=10)
        b.spent = 11
        self.assertFalse(b.take("x"))

    def test_every_source_the_collector_reads_is_on_the_list(self):
        for s in {*ac.SITES, *ac.MARKET_SITES, *pj.WEB, "truecar", "facebook", "craigslist"}:
            src = tv.SOURCES[s]
            self.assertEqual(src.robots_on, "2027-01-01", s)
            self.assertTrue(src.proof.startswith(("live: ", "unverified")), s)
            if not src.robots_search:
                self.assertFalse({"next", "number"} & set(src.may()), s)
        self.assertEqual((tv.SOURCES["truecar"].robots_search, tv.SOURCES["truecar"].robots_listing, tv.SOURCES["truecar"].a_turn), (True, False, 1))
        self.assertEqual(tv.source_of("somewhere-new").may(), ("more", "scroll"))

    def test_an_offer_has_the_collectors_own_key(self):
        for u in ("https://www.facebook.com/marketplace/item/123/?ref=x", "https://www.cars.com/vehicledetail/AB-1/?a=1#b", "https://www.autolist.com/listings/1HGCR6F75EA007880", ""):
            self.assertEqual(tv.listing_key(u), ac.listing_key(u))

    def test_a_plain_craigslist_page(self):
        job = tv.Job("1|cl|sfbay", "craigslist", "https://www.craigslist.org/search/area/sfbay?query=civic", asks={"minYear": 2014, "maxYear": 2018})
        items = [{"u": f"https://sfbay.craigslist.org/cto/d/x/{7000000000 + i}.html", "t": "2015 Honda Civic\n$5,000"} for i in range(40)]
        page, end = tv.plain_record(job, 55, items, {"unrelated": 15}, {}, time.time(), "ok")
        self.assertEqual((page["method"], page["cards"], page["extracted"], page["filters"], end["state"], end["stop"]), ("feed", 55, 40, "ok", "end-unknown-total", "end-no-total"))
        page, end = tv.plain_record(job, 312, items, {"unrelated": 272}, {}, time.time(), "ok")
        self.assertEqual((page["stop"], end["state"], end["stop"]), ("cap", "partial", "cap"))


if __name__ == "__main__":
    with contextlib.redirect_stdout(io.StringIO()) if "-q" in sys.argv else contextlib.nullcontext():
        unittest.main()
