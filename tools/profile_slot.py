"""
A slot of the nationwide search done in the cloud, when the PC didn't (.github/workflows/profile-slot.yml, 2026-12-28).
Off without VV_COLLECTOR_KEY.

What a machine with no browser may honestly do is small, and that's all it does: it claims the slot if the PC hasn't,
asks VinVerdict which shortlisted cars are due another look (NHTSA's free VIN decode happens there), opens the ones on a
dealer's own site as plain pages, and reports which still show the car.
- It finds no new cars and claims no state: the listing sites need a browser or restrict automated reading.
- It only confirms. A page it can't read, one that isn't there, or one with any word of a sale is left for the PC, since
  a plain page isn't what a person sees and a data center may be refused in many ways. It never says a car is gone.
- It says who it is, keeps to each site's robots.txt, and asks each site for one page.
- It prints counts only: the repo is public, so its logs are.
"""
import ipaddress
import json
import os
import re
import socket
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
from html.parser import HTMLParser
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import profile_jobs as pj  # noqa: E402

AGENT = "VinVerdict-collector/1"
BASE = "https://vinverdict.vercel.app"
LOOKS = 12
MOST_BYTES = 3_000_000
# The listing sites are the PC's to open.
SITES = ("facebook.com", "craigslist.org", "offerup.com", "autotrader.com", "cars.com", "cargurus.com", "carmax.com", "carvana.com", "truecar.com", "autotempest.com",
         "autolist.com", "kbb.com", "edmunds.com", "carfax.com", "ebay.com", "vroom.com", "iseecars.com", "carsforsale.com", "capitalone.com", "marketcheck.com")
# Anything in the page's source, shown or not, that may mean a sale.
MAYBE_SOLD = re.compile(r"no longer (?:available|for sale|listed)|(?:has|was|been|already) sold|sold\s*out|out\s*of\s*stock|sale[ _-]?pending|deposit (?:taken|received)|[\"'](?:is[_-]?)?sold[\"']\s*:\s*[\"']?(?:true|yes|1)|>\s*sold\s*[!.]?\s*<", re.I)
BOT_CHECK = re.compile(r"captcha|are you (?:a )?human|verify you are|access denied|just a moment|unusual traffic", re.I)


class Refused(Exception):
    pass


def dealer_page(url: str) -> bool:
    """A plain https address on a site of its own: no listing site, no login, port or bare number in it."""
    try:
        u = urllib.parse.urlsplit(url)
        host = (u.hostname or "").lower().rstrip(".")
        if u.scheme != "https" or u.username or u.password or u.port or "." not in host:
            return False
    except (TypeError, ValueError, AttributeError):
        return False
    if any(host == s or host.endswith("." + s) for s in SITES):
        return False
    return not re.fullmatch(r"[0-9a-fx.:]+", host)


def public_host(host: str) -> bool:
    """Every address the name leads to is on the public internet: a link in an ad can't send this machine to an inside one."""
    try:
        found = {x[4][0] for x in socket.getaddrinfo(host, 443, proto=socket.IPPROTO_TCP)}
        return bool(found) and all(ipaddress.ip_address(a.split("%")[0]).is_global for a in found)
    except (OSError, ValueError):
        return False


class SameRules(urllib.request.HTTPRedirectHandler):
    """A redirect is followed only within the site (with or without www), so it can't lead to one this wouldn't open."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        bare = lambda u: (urllib.parse.urlsplit(u).hostname or "").lower().removeprefix("www.")  # noqa: E731
        if not dealer_page(newurl) or bare(newurl) != bare(req.full_url) or not public_host(urllib.parse.urlsplit(newurl).hostname or ""):
            raise Refused("sent elsewhere")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(url: str, most: int = MOST_BYTES) -> tuple[str, str]:
    """A public page's source and where it ended up. HTTPError, OSError or Refused when it can't be read."""
    if not dealer_page(url) or not public_host(urllib.parse.urlsplit(url).hostname or ""):
        raise Refused("not a public dealer page")
    req = urllib.request.Request(url, headers={"User-Agent": AGENT, "Accept": "text/html,text/plain", "Accept-Language": "en-US"})
    with urllib.request.build_opener(SameRules).open(req, timeout=20) as r:
        return r.read(most).decode("utf-8", "replace"), r.geturl()


def robots_allow(url: str, get=fetch) -> bool:
    """The site's robots.txt allows this page. None at all (404) allows it; one that can't be read doesn't."""
    p = urllib.parse.urlsplit(url)
    try:
        said, _ = get(f"https://{p.netloc}/robots.txt", 200_000)
    except urllib.error.HTTPError as e:
        return e.code in (404, 410)
    except (OSError, Refused):
        return False
    rules = urllib.robotparser.RobotFileParser()
    rules.parse(said.splitlines())
    return rules.can_fetch(AGENT, url)


class Words(HTMLParser):
    """A page's title, first heading and text."""

    SKIP = {"script", "style", "template", "noscript", "svg"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.skip, self.on, self.title, self.h1, self.text = 0, None, "", None, []

    def handle_starttag(self, tag, attrs):
        self.skip += tag in self.SKIP
        if tag == "title" or (tag == "h1" and self.h1 is None):
            self.on = tag
            self.h1 = "" if tag == "h1" else self.h1

    def handle_endtag(self, tag):
        self.skip = max(0, self.skip - (tag in self.SKIP))
        self.on = None if tag == self.on else self.on

    def handle_data(self, data):
        if self.skip:
            return
        if self.on == "title":
            self.title += data
        else:
            if self.on == "h1":
                self.h1 += data
            self.text.append(data)


def look(url: str, expect: dict, get=fetch) -> dict | None:
    """What the page showed, for VinVerdict to judge (op "listed"). None: nothing to go by, so it's left for the PC."""
    vin = expect.get("vin") if isinstance(expect.get("vin"), str) else None
    if not vin or not robots_allow(url, get):
        return None
    source, final = get(url)
    if MAYBE_SOLD.search(source) or BOT_CHECK.search(source[:20_000]):
        return None
    w = Words()
    w.feed(source)
    text = re.sub(r"\s+", " ", " ".join(w.text)).strip()
    if vin.upper() not in text.upper():
        return None
    return {"url": url, "status": 200, "final": final, "title": w.title.strip()[:300], "h1": (w.h1 or "").strip()[:300], "main": text[:5000], "n": len(text), "expect": expect}


def ask_with(key: str, base: str):
    """Asks VinVerdict (op by op). An answer that's an error comes back as one; no answer raises OSError."""
    def ask(body: dict) -> dict:
        req = urllib.request.Request(base.rstrip("/") + "/api/collector", data=json.dumps({"key": key, **body}).encode(), headers={"Content-Type": "application/json", "User-Agent": AGENT}, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                got = json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return {"error": f"HTTP {e.code}"}
        except ValueError:
            return {"error": "an answer that couldn't be read"}
        return got if isinstance(got, dict) else {"error": "an answer that couldn't be read"}
    return ask


def main(key: str | None, ask=None, get=fetch, clock=time.time, say=print, base: str = BASE) -> int:
    if not key:
        say("Off: this repo has no VV_COLLECTOR_KEY secret, so nothing was done.")
        return 0
    ask = ask or ask_with(key, base)
    try:
        got = ask({"op": "searches", "profile": 1})
        if got.get("error"):
            say(f"VinVerdict couldn't be asked ({got['error']}). Nothing was done.")
            return 1
        if not any(isinstance(s, dict) and isinstance(s.get("profile"), dict) for s in got.get("searches") or []):
            say("The nationwide search is off, or the key was replaced. Nothing was done.")
            return 0
        slot = pj.Slot(ask, {}, "cloud", clock)
        if not slot.claim():
            say({"not-set-up": "The slots aren't set up in the database yet, so the PC works alone. Nothing was done.", "unreachable": "VinVerdict didn't answer about the slot. Nothing was done."}.get(slot.why, f"The {slot.id} slot is taken care of ({slot.why}). Nothing was done."))
            return 0
        tried = shown = 0
        left, checks, sites = 0, [], set()
        plan = ask({"op": "listed_plan", "max": LOOKS})
        items = [x for x in plan.get("items") or [] if isinstance(x, dict) and isinstance(x.get("url"), str)]
        for x in items:
            host = (urllib.parse.urlsplit(x["url"]).hostname or "").lower() if dealer_page(x["url"]) else None
            if not host or host in sites:
                left += 1
                continue
            if not slot.tick():
                say("The PC took the slot back, so this stopped. Nothing was reported.")
                return 0
            sites.add(host)
            tried += 1
            try:
                e = look(x["url"], x["expect"] if isinstance(x.get("expect"), dict) else {}, get)
            except (OSError, Refused, ValueError):
                e = None
            if e:
                checks.append(e)
            else:
                left += 1
        listed = []
        if checks:
            judged = ask({"op": "listed", "checks": checks}).get("entries") or []
            # Only what's confirmed is kept: anything else waits for the PC's browser.
            listed = [e for e in judged if isinstance(e, dict) and e.get("state") == "listed"]
            shown = len(listed)
        left += len(checks) - shown
        now = pj.iso(clock())
        if shown:
            report = {"pages": [{"search": "Nationwide search", "searchId": None, "where": "Cloud: shortlisted cars at dealers' own sites", "url": None, "read": shown, "fit": 0, "new": 0}], "listed": listed,
                      "coverage": {"rev": 1, "by": "cloud", "slot": slot.id, "state": "partial", "states": {}, "round": {}, "jobs": {}, "cars": {},
                                   "sources": [{"id": "dealers", "tried": tried, "read": shown, "listings": shown, "lastAttempt": now, "lastSuccess": now, "nextRetry": None}]}}
            saved = ask({"op": "cloud_report", "token": slot.token, "report": report})
            if saved.get("error"):
                say(f"The report wasn't saved ({saved['error']}).")
                return 0 if saved["error"] == "HTTP 409" else 1
        # Nothing confirmed: no report, so the slot isn't shown as worked on. Either way it's open to the PC.
        slot.finish(False, {"at": now, "cloud": {"tried": tried, "shown": shown, "left": left}})
        say(f"{slot.id}: {len(items)} shortlisted cars due a look, {tried} opened, {shown} still listed, {left} left for the PC. No state was searched.")
        return 0
    except OSError as e:
        say(f"VinVerdict didn't answer ({type(e).__name__}). Nothing more was done.")
        return 1


if __name__ == "__main__":
    sys.exit(main(os.environ.get("VV_COLLECTOR_KEY", "").strip() or None))
