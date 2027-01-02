"""
Reading a results page to its end (2027-01-01): what each site's results look like, and the steps from one page to the
next. Used by auto_collect.py on an already opened page; nothing here imports it, opens a browser or talks to VinVerdict.

Before this, the collector scrolled a page, took its cards and called the search done: a site that shows 30 of 67 cars
and a "2" below them was read as 30. Now every step is taken, counted and saved before the next one:
- the cards are counted by their boxes on the page, never by the links the page reader (src/lib/deal/collect.ts) found,
  so a card it can't read shows up as a difference instead of as nothing;
- the batch is handed to `save`, and one "page" record to `log`, before anything is pressed;
- then one step of the site's own: its next link, page number, "Load more" button, or a scroll. Never a photo gallery's
  arrows, never an address made up from a pattern;
- a job ends "complete" only when the page itself shows the end and the count agrees. Anything else says why it stopped.

A refusal, a bot check or a login box ends the job where it is. Nothing here answers a check or gets around one.
Page text is data: it's matched and counted, never followed.
"""
from __future__ import annotations

import hashlib
import json
import re
import time
import urllib.parse
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

HOUR = 3600
# A step kept for the next run: older than this, too much of a list has moved and it's read from the start again. A site
# that gives one page a turn gets longer, or its second page would never come.
CURSOR_HOURS = 36
SLOW_HOURS = 72
# However often it was renewed, a list begun this long ago is begun again.
PASS_HOURS = 7 * 24
SPLIT_HOURS = 14 * 24
SPLIT_DEEP = 3
SPLIT_MOST = 8

STOPS = ("end", "end-no-total", "blocked", "login", "http-403", "http-429", "timeout", "filter-mismatch", "same-page", "redirected-first",
         "stuck-cursor", "cap", "budget", "save-failed", "incomplete-render", "cursor-expired", "unverified", "cooling-down")
REFUSED = ("blocked", "login", "http-403", "http-429")
CODES = {401: "login", 403: "http-403", 429: "http-429"}


# ---- What each source can do ------------------------------------------------------------------------------------------
@dataclass(frozen=True)
class Source:
    """
    One site's results pages. `card`: its cards' boxes (None: the biggest list of alike boxes is taken). `total`: where it
    prints how many results there are (None: only its headings are looked at; `no_total`: seen to print none). `ads`: the boxes among them that are paid places, which its total leaves out. `parts`: (a part's box, its count, its
    "more" button) on a page that lists several sites apart. `steps`: the steps allowed there. `a_turn`: pages of one
    search opened in a run. `ends`: with no next page and nothing left to load, its list is over (seen live). `cap`: cards
    at which its one page is cut short. `robots_*`: whether its robots.txt lets a program open its results and its
    listings' own pages (None: couldn't be read), read on `robots_on`; no new kind of visit is made unless it does.
    `proof`: what was seen on the live site, and what wasn't.
    """

    name: str
    card: str | None = None
    total: str | None = None
    no_total: bool = False
    ads: str | None = None
    parts: tuple[str, str, str] | None = None
    steps: tuple = ("next", "number", "more", "scroll")
    a_turn: int = 4
    ends: bool = False
    cap: int | None = None
    fields: tuple = ("model", "year", "price")
    robots_search: bool | None = None
    robots_listing: bool | None = None
    robots_on: str = "2027-01-01"
    proof: str = "unverified"

    def may(self) -> tuple:
        """The steps allowed: more result pages are asked for only where robots.txt allows them. Pressing "more" and scrolling is what the collector always did on a page it had open."""
        return self.steps if self.robots_search else tuple(s for s in self.steps if s in ("more", "scroll"))


SOURCES = {s.name: s for s in (
    # 30 cards a page, a numbered pager with a next link ("?page=2") under them, and no total anywhere: its "(32) results"
    # are its filters'. Page 2, asked for 90 seconds after page 1, was refused (Press & Hold), as spread_truecar measured:
    # so one of its pages a turn, the next one on the next turn.
    Source("truecar", card="[data-test=vehicleListingCard]", no_total=True, a_turn=1, robots_search=True, robots_listing=False,
           proof="live: 30 cards, pager and last page number on page 1; page 2 refused, so the step itself is unverified"),
    Source("autotrader", card="[data-cmp=inventoryListing],[data-cmp=inventorySpotlightListing],[data-cmp=inventoryAlphaListing],[data-cmp=ListingPlaceholder]", total="#results-count", ads="[data-cmp=inventorySpotlightListing],[data-cmp=inventoryAlphaListing]",
           robots_search=True, robots_listing=True, proof="live: '60 Matches' and 60 listings on one page of 100; the pager of a longer list unverified (refused)"),
    # Each site it shows is a list of its own, with its own count and "More ... Results" button.
    Source("autotempest", card="li.result-list-item", parts=(".source-results.results-loaded", ".sources-header .results-count", "button.more-results"), steps=("more", "scroll"), ends=True,
           robots_search=True, robots_listing=None, proof="live: 15 of 15, 3 of 3, and 50+ then 80 of 80 after one press, to the end of each list"),
    Source("autolist", fields=("model", "year", "price"), robots_search=None, robots_listing=None, proof="unverified: its robots.txt answered 403, so no page was opened"),
    Source("carvana", fields=("model",), robots_search=None, robots_listing=None, proof="unverified: its robots.txt answered 403, so no page was opened"),
    Source("offerup", robots_search=False, robots_listing=True, proof="unverified: its robots.txt disallows /search"),
    Source("facebook", robots_search=False, robots_listing=False, proof="unverified: its robots.txt disallows every page; logged out it shows 24 cards, then a log-in box"),
    # In the browser: one long list that keeps only the cards near the screen ("145 - 153 of 1,049").
    Source("craigslist", card=".cl-search-result", total=".visible-counts", steps=("scroll",), fields=("year", "price"), cap=200, robots_search=True, robots_listing=True,
           proof="live: the plain page held 312 of a 1,049-car search, with no total and no next page; the browser's list shows its range"),
)}


def source_of(site: str) -> Source:
    """A site's entry; one nobody has looked at yet is read as it opens and called unverified."""
    return SOURCES.get(site) or Source(site)


# ---- Small things -----------------------------------------------------------------------------------------------------
def iso(t) -> str | None:
    return f"{datetime.fromtimestamp(t, timezone.utc):%Y-%m-%dT%H:%M:%SZ}" if t else None


def fingerprint(x: str) -> str:
    return hashlib.sha256(x.encode("utf-8", "replace")).hexdigest()[:12]


def listing_key(url: str) -> str:
    """The same key as auto_collect.listing_key (a test holds the two together)."""
    m = re.search(r"facebook\.com/marketplace/item/(\d+)", url or "")
    return f"facebook:{m.group(1)}" if m else (url or "").split("?")[0].split("#")[0].rstrip("/").lower()[:300]


def offer_id(url: str) -> str:
    return fingerprint(listing_key(url))


PAGE_WORDS = re.compile(r"^(?:page|pg|p|pagenumber|firstrecord|offset|start|s|cursor|after|position|returnto)$", re.I)


def query_print(url: str) -> str:
    """One search's fingerprint: its address with the filters in order and the page left out, so every page of it has the same one."""
    u = urllib.parse.urlsplit(url or "")
    q = sorted((k, v) for part in (u.query, u.fragment) for k, v in urllib.parse.parse_qsl(part) if not PAGE_WORDS.match(k))
    return fingerprint(f"{u.netloc.lower()}{u.path.rstrip('/')}?{urllib.parse.urlencode(q)}")


NUM = r"(\d{1,3}(?:,\d{3})+|\d+)"
WHAT = r"(?:results?|matches|listings?|vehicles?|cars?|autos?|items?)"
RANGE = re.compile(rf"(?:showing|results?|viewing|cars?|listings?)?\s*{NUM}\s*(?:-|–|—|to|through)\s*{NUM}\s+(?:of|out of)\s+(about |approximately |around |over |more than |~)?\s*{NUM}(\+)?", re.I)
COUNT = re.compile(rf"^\W*(?:showing|found|we found|there are|all)?\s*(about |approximately |around |roughly |over |more than |~)?\s*{NUM}(\+)?(?:\s*(?:used|new|certified|total|exact|search))*\s*{WHAT}?(?:\s+(?:found|total|for sale|near you|match(?:ed|ing)?\b.{{0,40}}))?\W*$", re.I)
UNKNOWN = {"n": None, "kind": "unknown"}


def _kind(words: str | None, plus: str | None) -> str:
    w = (words or "").strip().lower()
    return "capped" if plus or w in ("over", "more than") else "estimated" if w else "exact"


def read_total(texts: list[str]) -> tuple[dict, list[int] | None]:
    """
    How many results the page says there are, and which of them it shows. "31-60 of 247" and "60 Matches" are exact;
    "1,000+" and "over 500" only say it's at least that (capped); "about 1,200" is the site's guess (estimated). Two exact
    numbers that disagree are no answer.
    """
    found, rng = [], None
    num = lambda x: int(x.replace(",", ""))  # noqa: E731
    for t in texts:
        t = re.sub(r"\s+", " ", t or "").strip()
        m = RANGE.search(t)
        if m and num(m[1]) <= num(m[2]):
            found.append({"n": num(m[4]), "kind": _kind(m[3], m[5])})
            rng = rng or [num(m[1]), num(m[2])]
            continue
        m = COUNT.match(t)
        if m and len(t) < 90:
            found.append({"n": num(m[2]), "kind": _kind(m[1], m[3])})
    if not found:
        return dict(UNKNOWN), rng
    if len({(f["n"], f["kind"]) for f in found}) > 1:
        return dict(UNKNOWN), rng
    return found[0], rng


def _prices(t: str) -> list[int]:
    return [n for m in re.finditer(r"\$\s?(\d{1,3}(?:,\d{3})+|\d{3,6})(?!\d)(?!\s*/?\s*(?:mo|month|down)\b)|^\s*(\d{1,3},\d{3})\s*$", t or "", re.M) if (n := int((m[1] or m[2]).replace(",", ""))) >= 500]


def check_filters(asks: dict, texts: list[str], fields: tuple = ("model", "year", "price")) -> str:
    """
    Whether the cards are what was asked for: "ok", "unknown" (too few say), or "mismatch:<field>" when most of them are
    something else, which is a site that dropped the filter. An ad or two off the filter isn't one.
    """
    said = False
    for f in fields:
        off = on = 0
        for t in texts:
            if f == "model":
                words = [w for w in re.split(r"[\s-]+", str(asks.get("model") or "").lower()) if w and w != "hybrid"]
                if not words or not re.search(r"[A-Za-z]{3}", t):
                    continue
                hit = all(w in t.lower() for w in words)
            elif f == "year":
                m = re.search(r"\b(19[89]\d|20[0-4]\d)\b", t)
                lo, hi = asks.get("minYear"), asks.get("maxYear")
                if not m or not (lo or hi):
                    continue
                hit = (lo or 0) <= int(m[1]) <= (hi or 9999)
            else:
                ps, lo, hi = _prices(t), asks.get("minPrice"), asks.get("maxPrice")
                if not ps or not (lo or hi):
                    continue
                hit = any((lo or 0) * 0.98 <= p <= (hi or 10**9) * 1.02 for p in ps)
            on, off = on + hit, off + (not hit)
        if on + off >= 4:
            if off >= 0.6 * (on + off):
                return f"mismatch:{f}"
            said = True
    return "ok" if said else "unknown"


def lost_filter(first: str, now: str) -> str | None:
    """A filter the search's address had and the next page's hasn't (the site started a search of its own)."""
    def args(u: str) -> dict:
        p = urllib.parse.urlsplit(u or "")
        return {k.lower(): v for part in (p.query, p.fragment) for k, v in urllib.parse.parse_qsl(part)}
    a, b = args(first), args(now)
    for k in a:
        m = re.search(r"price|year|make|model|^q$|query|radius", k)
        if m and k not in b:
            return {"q": "query"}.get(m[0], m[0])
    return None


# ---- What's on the page -----------------------------------------------------------------------------------------------
# The cards' boxes, each with its links, its words' length and what it seems to be. Never looks for listing links: a card
# with none is the one worth knowing about.
BOXES = r"""(q) => {
  const root = q.scope ? document.querySelectorAll(q.scope)[q.nth || 0] : document.body;
  if (!root) return { how: "none", boxes: [] };
  const flat = (e) => (e.textContent || "").replace(/\s+/g, " ").trim();
  const PRICE = /\$\s?\d|(?:^|\D)\d{1,3},\d{3}(?!\d)/, YEAR = /\b(?:19[89]|20[0-4])\d\b/;
  let how = "known", cards = q.card ? [...root.querySelectorAll(q.card)].filter((c) => !(c.parentElement && c.parentElement.closest(q.card))) : [];
  if (!cards.length) {
    how = "guess";
    const groups = new Map();
    for (const e of root.querySelectorAll("li,article,section,div,tr,a[href]")) {
      if (e.closest("nav,header,footer,form,select,[role=dialog],[role=navigation]")) continue;
      const t = e.textContent || "", pic = e.querySelector("img,picture,video");
      if (!(t.length < 6000 && (pic || (PRICE.test(t) && YEAR.test(t))))) continue;
      const k = groups.get(e.parentElement) || {}; (k[e.tagName] = k[e.tagName] || []).push(e); groups.set(e.parentElement, k);
    }
    const lists = [];
    for (const k of groups.values()) for (const l of Object.values(k)) {
      const cars = l.filter((e) => { const t = e.textContent || ""; return PRICE.test(t) || YEAR.test(t); }).length;
      if (l.length >= 3 && cars >= Math.max(1, l.length * 0.3)) lists.push(l);
    }
    lists.sort((a, b) => b.length - a.length);
    const took = [];
    for (const l of lists) if (!took.some((o) => o.some((x) => x.contains(l[0]) || l.some((y) => y.contains(x))))) took.push(l);
    cards = took.flat().sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1));
  }
  const OTHER = /similar|recommended|you (?:may|might) (?:also )?like|related|more from this|outside your search|recently viewed/i;
  const other = (c) => {
    for (let e = c.parentElement, i = 0; e && e !== document.body && i < 5; i++, e = e.parentElement) {
      const h = [...e.children].find((x) => /^H[1-5]$/.test(x.tagName) || x.getAttribute("role") === "heading");
      if (h) return OTHER.test(flat(h)) && flat(h).length < 90;
      if (OTHER.test(e.getAttribute("aria-label") || "")) return true;
    }
    return false;
  };
  const boxes = cards.map((c) => {
    const t = (c.innerText || "").trim(), links = [...c.querySelectorAll("a[href]")]; if (c.matches("a[href]")) links.push(c);
    const pic = !!c.querySelector("img,picture,video,[style*='background-image']"), cls = (c.getAttribute("class") || "") + " " + (c.getAttribute("data-cmp") || "") + " " + (c.getAttribute("data-test") || "");
    return { h: [...new Set(links.map((a) => a.href))].slice(0, 12), t: t.length, pic, price: PRICE.test(t), words: /[A-Za-z]{2}/.test(t), other: other(c),
      shut: links.some((a) => /(^|\.)lotlinx\.com$/i.test(a.hostname)),
      paid: (!!q.ads && c.matches(q.ads)) || /^\s*(?:sponsored|promoted)\s*$/im.test(t),
      ad: /^\s*(?:sponsored|advertisement|ad|promoted)\s*$/im.test(t) || !!c.querySelector("iframe,ins.adsbygoogle"),
      wait: /placeholder|skeleton|shimmer/i.test(cls) || c.getAttribute("aria-busy") === "true" || (!t && !pic && !links.length), s: flat(c).slice(0, 160) };
  });
  return { how, boxes };
}"""

# The rest: the printed total, a check, a log-in box, whether it says there's nothing.
LOOK = r"""(q) => {
  const root = q.scope ? document.querySelectorAll(q.scope)[q.nth || 0] : document.body, body = document.body, flat = (e) => (e.textContent || "").replace(/\s+/g, " ").trim();
  const seen = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && s.opacity !== "0"; };
  const big = (e) => { const r = e.getBoundingClientRect(); return seen(e) && r.width >= 250 && r.height >= 90; };
  let totals = [];
  if (q.total && root) totals = [...root.querySelectorAll(q.total)].map(flat);
  else if (root && !q.known) for (const e of root.querySelectorAll("h1,h2,h3,[role=status],[aria-live],[class*=total i],[class*=count i],[id*=count i],[class*=showing i],[class*=range i]")) {
    if (totals.length > 30) break;
    if (!seen(e) || e.closest("nav,header,footer,aside,form,label,li,button,select,[class*=filter i],[class*=facet i],[class*=carousel i],[role=dialog]")) continue;
    const t = flat(e); if (/\d/.test(t) && t.length < 90 && /result|match|listing|vehicle|car|\bof\b|item/i.test(t)) totals.push(t);
  }
  const text = (root || body).innerText || "";
  const gate = [...document.querySelectorAll("input[type=password]")].some(seen);
  return { url: location.href, title: document.title, totals, size: (body.innerText || "").length, head: (body.innerText || "").slice(0, 1500),
    check: [...document.querySelectorAll("#px-captcha,#px-captcha-modal,iframe[src*='challenges.cloudflare'],iframe[title*='challenge' i],iframe[src*='captcha-delivery'],[class*=captcha i] iframe")].some(big),
    gate, none: /\b(?:no|0|zero) (?:exact )?(?:results?|matches|listings?|vehicles?|cars?)\b(?: (?:were |was )?(?:found|match|available|for))?|didn.t find any|couldn.t find any|nothing (?:matches|found)/i.test(text.slice(0, 6000)),
    busy: [...document.querySelectorAll("[aria-busy=true],[class*=skeleton i],[class*=spinner i],[class*=loading i]")].some((e) => seen(e) && (!root || root.contains(e)) && !e.closest("button")) };
}"""

# The one step the results offer next, kept in window.__vvGo for a real click.
STEP = r"""(q) => {
  const root = q.scope ? document.querySelectorAll(q.scope)[q.nth || 0] : document.body;
  window.__vvGo = null;
  const out = { pager: false, active: null, last: null, off: false, go: null };
  if (!root) return out;
  const first = q.card ? root.querySelector(q.card) : null, flat = (e) => (e.innerText || e.textContent || "").replace(/\s+/g, " ").trim(), name = (e) => (e.getAttribute("aria-label") || e.getAttribute("title") || "").trim();
  const seen = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  const off = (e) => e.disabled === true || e.getAttribute("aria-disabled") === "true" || /(?:^|\s|-)disabled(?:\s|$)/i.test(String(e.className)) || !!e.closest("[aria-disabled=true],li.disabled");
  // A photo gallery, a slider, a menu, a filter or a card's own buttons are never the results' pager.
  const PICTURES = "[class*=carousel i],[class*=slider i],[class*=swip i],[class*=slick i],[class*=photo i],[aria-roledescription=carousel],[aria-roledescription=slide],[data-cmp*=carousel i],[class*=lightbox i]";
  const wrong = (e) => !!e.closest(PICTURES) || !!e.closest("header,form,select,[role=dialog],[class*=filter i],[class*=facet i]") || (!!q.card && !!e.closest(q.card)) || e.getAttribute("target") === "_blank"
    || /photo|image|picture|slide|video|month|review|tip|article/i.test(name(e)) || (!q.card && !!e.closest("li,article") && !!e.closest("li,article").querySelector("img"));
  const all = [...root.querySelectorAll("a[href],button,[role=button],[role=link]")].filter((e) => !wrong(e));
  const GROUP = "nav,[role=navigation],[class*=paginat i],[class*=pager i],[data-test*=paginat i],[data-cmp*=paginat i],[data-testid*=paginat i],[aria-label*=paginat i],[id*=paginat i]";
  const numOf = (e) => { const t = flat(e); const m = /^(\d{1,4})$/.exec(t) || /^(?:go to )?page (\d{1,4})(?:,? current page)?$/i.exec(name(e)) || /^page (\d{1,4})$/i.exec(t); return m ? Number(m[1]) : null; };
  const isNext = (e) => /^(?:next|next page|next results|go to next page|next ?[›»>→]?|[›»→])$/i.test(flat(e)) || /^(?:go to (?:the )?next page|next page|next results|next)$/i.test(name(e)) || (e.getAttribute("rel") || "").split(/\s+/).includes("next");
  const inPager = (e) => { const g = e.closest(GROUP); if (g && !/breadcrumb/i.test(g.className + name(g))) return g; let p = e.parentElement; for (let i = 0; p && i < 4; i++, p = p.parentElement) if (all.filter((x) => p.contains(x) && numOf(x) !== null).length >= 2) return p; return null; };
  const nums = [];
  for (const e of all) { const n = numOf(e); if (n !== null && inPager(e) && (seen(e) || off(e))) nums.push([n, e]); }
  const isOn = (e) => { const c = e.getAttribute("aria-current"); return (c && c !== "false") || e.getAttribute("aria-selected") === "true" || /(?:^|\s|-|_)(?:active|current|selected)(?:\s|$)/i.test(String(e.className)) || /current page/i.test(name(e)) || !!e.closest("li.active,li.current,li.selected"); };
  // The page that's on may be plain text, not a link.
  const on = nums.find((x) => isOn(x[1]));
  if (on) out.active = on[0];
  else for (const e of root.querySelectorAll("[aria-current=page],[aria-current=true],li.active,span.current,.pagination .active")) { if (!wrong(e) && /^\d{1,4}$/.test(flat(e)) && inPager(e)) { out.active = Number(flat(e)); break; } }
  const nexts = all.filter((e) => isNext(e) && (inPager(e) || (e.getAttribute("rel") || "").includes("next") || /page|results/i.test(name(e) + flat(e)) || (!!first && (first.compareDocumentPosition(e) & 4) && /^next/i.test(flat(e)))));
  const lastLink = all.find((e) => /^(?:go to (?:the )?last page|last page|last)$/i.test(name(e) || flat(e)) && inPager(e));
  const inHref = lastLink && /[?&#;](?:page|pg|p)=(\d{1,4})/i.exec(lastLink.getAttribute("href") || "");
  const top = Math.max(0, out.active || 0, ...nums.map((x) => x[0]), inHref ? Number(inHref[1]) : 0);
  out.pager = nums.length > 0 || nexts.length > 0;
  out.last = top && (nums.length > 0 || inHref) ? top : null;
  const open = nexts.filter((e) => seen(e) && !off(e));
  out.off = nexts.length > 0 && !open.length && nexts.some((e) => seen(e));
  const tell = (e, how) => { window.__vvGo = e; const h = e.tagName === "A" ? e.href : null; out.go = { how, href: h && /^https?:|^file:/.test(h) && e.getAttribute("href") !== "#" ? h : null }; return out; };
  const done = out.active !== null && out.last !== null && out.active >= out.last;
  if (q.steps.includes("next") && open.length && !done) return tell(open[open.length - 1], "next");
  if (q.steps.includes("number") && out.active !== null) { const two = nums.find((x) => x[0] === out.active + 1 && seen(x[1]) && !off(x[1])); if (two) return tell(two[1], "number"); }
  if (q.steps.includes("more")) {
    const M = new RegExp(q.more, "i");
    const m = [...root.querySelectorAll(q.button || "button,a[href],[role=button]")].filter((e) => M.test(flat(e)) && seen(e) && !off(e) && !wrong(e) && (!first || (first.compareDocumentPosition(e) & 4)))[0];
    if (m) return tell(m, "more");
  }
  return out;
}"""

# One screen down, in the list's own scroll box when it has one. A quarter of the screen overlaps. `jump`: to the bottom.
DOWN = r"""(q) => {
  const root = q.scope ? document.querySelectorAll(q.scope)[q.nth || 0] : document.body, c = root && q.card ? root.querySelector(q.card) : null;
  let box = null;
  for (let e = c ? c.parentElement : null; e && e !== document.body && e !== document.documentElement; e = e.parentElement) { const o = getComputedStyle(e).overflowY; if ((o === "auto" || o === "scroll") && e.scrollHeight > e.clientHeight + 20) { box = e; break; } }
  if (!box && !c && document.documentElement.scrollHeight <= window.innerHeight + 50) box = [...document.querySelectorAll("div,ul,ol,section,main")].filter((e) => { const o = getComputedStyle(e).overflowY; return (o === "auto" || o === "scroll") && e.clientHeight > 250 && e.clientWidth > 300 && e.scrollHeight > e.clientHeight * 1.5; }).sort((a, b) => b.scrollHeight - a.scrollHeight)[0] || null;
  const e = box || document.scrollingElement || document.documentElement, was = e.scrollTop, h = box ? e.clientHeight : window.innerHeight;
  e.scrollTop = q.jump ? e.scrollHeight : was + Math.round(h * 0.75);
  return { moved: e.scrollTop > was + 1, end: e.scrollTop + h >= e.scrollHeight - 2, tall: e.scrollHeight };
}"""
KEYS = "(hs) => hs.map((h) => { try { const u = new URL(h); return window.__vvKey ? window.__vvKey(u) : u.origin + u.pathname; } catch (e) { return h; } })"
# "More results", "Load more", AutoTempest's "More Other Results" (never "Read More" on a card's description).
MORE = r"^\s*(?:(?:show |view |see |load )?more(?: [\w.]+)? (?:results|listings|cars|vehicles)|load more|show more)\s*$"


READER_MOST = 400  # cards the page reader hands over at a time


def extract(page, script: str, pid: str) -> tuple[list[dict], list[dict], bool]:
    """
    The page reader's answer for this page only: (cards, cards left out with why, whether it may have stopped at its own
    limit with more on the page). What an earlier page left is cleared first and the answer carries the id it was asked
    under. Past READER_MOST it's asked again for the rest. A reader from an older VinVerdict doesn't know the id and can't
    be asked again: its answer is taken the old way, from the address it would have opened.
    """
    over: list = []
    items, left, have = [], [], {}
    for _ in range(12):
        page.evaluate("(q) => { window.open = (x) => { window.__vv = x; }; window.alert = () => {}; window.__vv = null; window.__vvOut = null; window.__vvId = q.id; window.__vvHave = q.have; window.__vvMax = q.most; window.__vvPhotos = true; }", {"id": pid, "have": have, "most": READER_MOST})
        page.evaluate(script)
        out = page.evaluate("() => window.__vvOut || null")
        if not out:
            sent = page.evaluate("() => window.__vv || null")
            got = json.loads(urllib.parse.unquote(sent.split("#collect=", 1)[1])).get("items", []) if isinstance(sent, str) and "#collect=" in sent else []
            return [i for i in got if isinstance(i, dict) and isinstance(i.get("u"), str)], [], len(got) >= READER_MOST
        if out.get("id") != pid:
            return [], [], False
        new = [i for i in out.get("items") or [] if isinstance(i, dict) and isinstance(i.get("u"), str)]
        items += new
        over = [x for x in out.get("left") or [] if x.get("why") == "over"]
        left = [x for x in out.get("left") or [] if x.get("why") != "over"]
        if not over or not new:
            break
        have.update({i["u"]: 1 for i in new})
    return items, [{**x, "t": year_first(x.get("t") or "")} for x in left], bool(over)


def year_first(t: str) -> str:
    """A card's words with the line that names the car first (Turns.unpriced looks there for its year)."""
    lines = t.split("\n")
    at = next((i for i, x in enumerate(lines) if re.search(r"\b(?:19|20)\d\d\b", x) and re.search(r"[A-Za-z]{3}", x)), 0)
    return "\n".join([lines[at], *lines[:at], *lines[at + 1:]])


def press(page, el, timeout: int = 2500) -> None:
    """Presses a button as a person would: with the mouse, or from the keyboard where the mouse can't reach it. Never twice:
    a press that landed on a page slow to answer also ends in a timeout, and a second one would skip a page."""
    el.evaluate("(e) => { window.__vvPressed = false; e.addEventListener('click', () => { window.__vvPressed = true; }, { once: true, capture: true }); }")
    try:
        el.click(timeout=timeout)
    except Exception:
        try:
            landed = page.evaluate("() => window.__vvPressed !== false")
        except Exception:
            landed = True  # the page is on its way to the next one
        if landed:
            return
        el.focus()
        if not el.evaluate("(e) => document.activeElement === e"):
            raise
        page.keyboard.press("Enter")


# ---- Where each search got to, kept between runs ------------------------------------------------------------------------
class Turns:
    """
    The searches not read to their end: the last page confirmed saved, its cars, and every car of this pass. One small file,
    written whole after each page, so a run that stops loses at most the page it was on (read again, same cars).
    """

    def __init__(self, path: Path | None = None, write=None, now=time.time):
        self.path, self.write, self.now = path, write, now
        self.data: dict = {"v": 1, "jobs": {}, "splits": {}}
        if path is not None:
            try:
                d = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(d, dict) and d.get("v") == 1:
                    self.data = {"v": 1, "jobs": d.get("jobs") if isinstance(d.get("jobs"), dict) else {}, "splits": d.get("splits") if isinstance(d.get("splits"), dict) else {}}
            except (OSError, ValueError):
                pass
        t = now()
        # A search that was deleted or changed never asks for its place again.
        self.data["jobs"] = {k: v for k, v in self.data["jobs"].items() if isinstance(v, dict) and t - float(v.get("expires") or 0) < 7 * 24 * HOUR}
        self.data["splits"] = {k: v for k, v in self.data["splits"].items() if isinstance(v, dict) and t - float(v.get("at") or 0) < SPLIT_HOURS * HOUR}

    def _save(self) -> None:
        if self.path is None:
            return
        if self.write:
            self.write(self.path, self.data)
            return
        tmp = self.path.with_name(self.path.name + ".tmp")
        tmp.write_bytes(json.dumps(self.data).encode("utf-8"))
        tmp.replace(self.path)

    def get(self, key: str, query: str, drop: bool = True) -> tuple[dict | None, bool]:
        """Where the search got to, and whether there was a place that's too old to go back to (or was another query's)."""
        c = self.data["jobs"].get(key)
        if not isinstance(c, dict):
            return None, False
        t = self.now()
        if c.get("query") != query or float(c.get("expires") or 0) <= t or t - float(c.get("started") or 0) > PASS_HOURS * HOUR:
            if drop:
                self.drop(key)
            return None, c.get("query") == query
        return c, False

    def put(self, key: str, hours: float = CURSOR_HOURS, **c) -> None:
        t = self.now()
        old = self.data["jobs"].get(key) or {}
        self.data["jobs"][key] = {**c, "at": t, "started": c.get("started") or old.get("started") or t, "expires": t + hours * HOUR}
        self._save()

    def note(self, key: str, **c) -> None:
        """Something about a kept place that doesn't renew it."""
        if key in self.data["jobs"]:
            self.data["jobs"][key].update(c)
            self._save()

    def drop(self, key: str) -> None:
        if self.data["jobs"].pop(key, None) is not None:
            self._save()

    def oldest_first(self, keys: list[str]) -> list[str]:
        """The searches with pages still to read, the one left waiting longest first."""
        return sorted((k for k in keys if k in self.data["jobs"]), key=lambda k: self.data["jobs"][k].get("started") or 0)

    # -- a list the site cuts short, asked for in parts
    def parts(self, key: str) -> list[dict]:
        return list((self.data["splits"].get(key) or {}).get("parts") or [])

    def split(self, key: str, asks: dict, seen: int = 0) -> list[dict]:
        """Divides a search the site showed only part of. None left to divide, or a division that didn't help: it stays as it is."""
        base, _, part = key.partition("#")
        old = self.data["splits"].get(base) or {"parts": [], "depth": {}}
        parts, depth = old["parts"], dict(old.get("depth") or {})
        d = int(depth.get(part, 0)) if part else 0
        if d >= SPLIT_DEEP or len(parts) >= SPLIT_MOST or (part and seen and seen >= int((old.get("seen") or {}).get(part, 10**9))):
            return parts
        new = subdivide(asks)
        if not new:
            return parts
        if part:
            parts = [x for x in parts if part_name(x) != part]
        parts = parts + [x for x in new if part_name(x) not in {part_name(y) for y in parts}]
        depth.update({part_name(x): d + 1 for x in new})
        self.data["splits"][base] = {"at": old.get("at") or self.now(), "parts": parts, "depth": depth, "seen": {**(old.get("seen") or {}), **({part_name(x): seen for x in new} if seen else {})}}
        self._save()
        return parts


def part_name(a: dict) -> str:
    """"2015-2017", "2016 $5000-$7500": a part's own name, the same each run."""
    y = f"{a['minYear']}-{a['maxYear']}" if a.get("minYear") != a.get("maxYear") else str(a.get("minYear"))
    p = f" ${a.get('minPrice') or 0}-{'$' + str(a['maxPrice']) if a.get('maxPrice') else 'up'}" if a.get("part") == "price" else ""
    return y + p + (f" {a['region']}" if a.get("region") else "")


def subdivide(asks: dict) -> list[dict]:
    """
    One search as two: by model year, then (one year) by price, then by region. Together they ask for everything the one
    did: years meet without a gap, a price on the line is in both (the same car twice is one car), and the search itself
    stays in the queue beside them (auto_collect), so a car with no price or year, which a filter would drop, is still found
    there. Empty when there's nothing left to divide by.
    """
    y0, y1 = asks.get("minYear"), asks.get("maxYear")
    if isinstance(y0, int) and isinstance(y1, int) and y1 > y0:
        mid = (y0 + y1) // 2
        return [{**asks, "minYear": y0, "maxYear": mid}, {**asks, "minYear": mid + 1, "maxYear": y1}]
    lo, hi = asks.get("minPrice") or 0, asks.get("maxPrice")
    if hi is None or hi - lo >= 1000:
        mid = (lo + hi) // 2 if hi else max(lo * 2, 10000)
        return [{**asks, "part": "price", "minPrice": lo or None, "maxPrice": mid}, {**asks, "part": "price", "minPrice": mid, "maxPrice": hi}]
    rs = asks.get("regions") or []
    return [{**{k: v for k, v in asks.items() if k != "regions"}, "region": r} for r in rs] if len(rs) > 1 else []


class Budget:
    """
    The result pages a run may open beyond each search's first. 16 pages or 4 minutes, whichever comes first: about 15
    seconds each with the same 5 to 11 second pause as between searches, so a 25 to 35 minute run stays about that. At most
    3 more a search, and one is kept for each search waiting since an earlier run, so a long list can't use them all.
    """

    def __init__(self, pages: int = 16, seconds: float = 240, a_job: int = 3, clock=time.monotonic):
        self.pages, self.seconds, self.a_job, self.clock = pages, seconds, a_job, clock
        self.used, self.spent, self.by = 0, 0.0, {}
        self.waiting: set[str] = set()

    def keep_for(self, keys) -> None:
        self.waiting = set(keys)

    def take(self, key: str) -> bool:
        mine = self.by.get(key, 0)
        kept = len(self.waiting - {key}) if key not in self.waiting or mine else 0
        if mine >= self.a_job or self.spent >= self.seconds or self.used + min(kept, self.pages // 2) >= self.pages:
            return False
        self.by[key] = mine + 1
        self.used += 1
        return True

    def done(self, key: str) -> None:
        self.waiting.discard(key)


# ---- The reader ---------------------------------------------------------------------------------------------------------
@dataclass
class Job:
    key: str
    source: str
    url: str
    lane: str = "other"
    search: object = None
    asks: dict | None = None
    divides: bool = True  # a list its site cuts short may be asked for in parts (Turns.split)


class Walk:
    """One list's reading so far (a page's only list, or one of AutoTempest's)."""

    def __init__(self, scope: str | None = None, nth: int = 0, origin: str | None = None):
        self.scope, self.nth, self.origin = scope, nth, origin
        self.ids: set[str] = set()      # every offer of this pass
        self.paid: set[str] = set()     # those of them seen only in a paid place: a site's total doesn't count them
        self.keys: set[str] = set()     # the cards of the page that's on
        self.first: set[str] = set()    # the first page's
        self.here: set[str] = set()     # the offers of the page that's on
        self.n, self.last_no = 1, 0
        self.pages: set[int] = set()
        self.cards = self.others = self.waiting = 0
        self.total, self.exact, self.range = dict(UNKNOWN), [], None
        self.expected: int | None = None
        self.pager = self.none = self.guess = False
        self.off = None                 # a filter the cards don't keep
        self.fine = None                # the last address whose cards were what was asked for
        self.cut = False                # the page reader stopped at its own limit, with cars left on the page
        self.saved_at = None
        self.cursor: str | None = None


class Reader:
    """
    Reads opened pages for one run. `page()` gives the page that's on, `wait(ms)` waits on it, `save(items)` keeps a batch
    (True once it's safe; a car whose card shows no price is in it too), `log(record)` takes the records, `wall(page)` says whether it's a bot check, `rest()` is the
    pause between two pages.
    """

    def __init__(self, page, wait, script: str, save=None, log=None, *, wall=None, rest=None, turns: Turns | None = None, budget: Budget | None = None,
                 retry_after=None, ident: dict | None = None, now=time.time, patience: float = 15, settle: int = 600, rounds: int = 25):
        self._page, self.wait, self.script, self.save, self.log = page, wait, script, save, log or (lambda r: None)
        self.wall, self.rest = wall or (lambda p: False), rest or (lambda: None)
        self.turns, self.budget = turns or Turns(now=now), budget or Budget()
        self.retry_after, self.ident, self.now = retry_after, ident or {}, now
        self.patience, self.settle, self.rounds = patience, settle, rounds
        self.n = 0
        self.job: Job | None = None
        self.src = Source("?")
        self._code = self._retry = None
        self._heard = None
        self._asked = False  # a page was asked for; with no code for it yet, it hasn't answered
        self.still = 2  # looks at the bottom with nothing new before a list is taken to be all there
        self.behind_login = False  # the site shows a list's start only, to whoever isn't logged in (Facebook)

    @property
    def page(self):
        return self._page() if callable(self._page) else self._page

    # -- records
    def _same(self, w: Walk | None = None) -> dict:
        j = self.job
        return {"run": None, "slot": None, "worker": "pc", "version": "unknown", **self.ident, "lane": j.lane, "search": j.search, "job": j.key, "source": j.source,
                "origin": w.origin if w else None, "query": query_print(j.url)}

    def _record(self, w: Walk, method: str, status: str, stop: str | None = None, **more) -> dict:
        r = {"kind": "page", **self._same(w), "page": w.n, "method": method, "cursor": fingerprint(w.cursor) if w.cursor else None, "at": iso(self.now()), "status": status, "stop": stop,
             "total": dict(w.total), "range": w.range, "filters": "unknown", "cards": None, "extracted": 0, "skipped": {}, "parseFailed": 0, "distinct": 0, "dupes": 0, "ids": [], "saved": None, **more}
        self.log(r)
        return r

    def not_run(self, job: Job, stop: str, until: float | None = None, state: str | None = None) -> dict:
        """A search that got nowhere: its site refused it or is being left alone."""
        self.job, self.src = job, source_of(job.source)
        if stop != "cooling-down":
            self._record(Walk(), "first", "blocked" if stop in REFUSED else "failed", stop)
        return self._job_end([], state or ("not-run" if stop == "cooling-down" else "blocked" if stop in REFUSED else "failed"), stop, until)

    def _job_end(self, walks: list[Walk], state: str, stop: str, until: float | None = None) -> dict:
        ids = set().union(*(w.ids for w in walks)) if walks else set()
        totals = [w.total for w in walks]
        total = totals[0] if len(totals) == 1 else {"n": sum(t["n"] for t in totals), "kind": "exact" if all(t["kind"] == "exact" for t in totals) else "capped"} if totals and all(t["n"] is not None for t in totals) else dict(UNKNOWN)
        counted = [w for w in walks if not w.guess or w.cards]
        r = {"kind": "job", **self._same(), "state": state, "stop": stop, "pages": sum(len(w.pages) for w in walks), "pagesExpected": walks[0].expected if len(walks) == 1 else None,
             "cards": sum(w.cards for w in counted) if counted else None, "distinct": len(ids), "total": total, "attemptedAt": iso(self.now()),
             "savedAt": iso(max((w.saved_at for w in walks if w.saved_at), default=None)), "nextRetry": iso(until)}
        self.log(r)
        return r

    # -- looking
    def _q(self, w: Walk, **more) -> dict:
        s = self.src
        total = s.parts[1] if s.parts else s.total
        return {"scope": w.scope, "nth": w.nth, "card": s.card, "total": total, "known": bool(total) or s.no_total, "ads": s.ads, **more}

    def _look(self, w: Walk) -> dict:
        return self.page.evaluate(LOOK, self._q(w))

    def _here(self, w: Walk) -> tuple[list[dict], str]:
        got = self.page.evaluate(BOXES, self._q(w))
        boxes = got["boxes"]
        flat = [h for b in boxes for h in b["h"]]
        keys = iter(self.page.evaluate(KEYS, flat) if flat else [])
        for b in boxes:
            b["k"] = list(dict.fromkeys(next(keys) for _ in b["h"]))
        # A card is known by the link that's its own (a dealer's page or "Log in" is on many), one with a number in it first.
        many: dict[str, int] = {}
        for b in boxes:
            for k in b["k"]:
                many[k] = many.get(k, 0) + 1
        for b in boxes:
            b["id"] = min(b["k"], key=lambda k: (not re.search(r"\d{5}|[A-HJ-NPR-Z0-9]{17}", k), many[k])) if b["k"] else "~" + b["s"]
        return boxes, got["how"]

    @staticmethod
    def _sign(boxes: list[dict]) -> tuple:
        return tuple(b["id"] for b in boxes if not b["wait"])

    def _refusal(self, look: dict, cards: int) -> str | None:
        """What turned the reader away, or None. A results page that merely mentions one of these words isn't a refusal."""
        if self._code in CODES:
            return CODES[self._code]
        if re.search(r"/(?:login|signin|sign-in|checkpoint)\b", urllib.parse.urlsplit(look["url"]).path, re.I) or (look["gate"] and not cards):
            return "login"
        if (look["check"] and not cards) or self.wall(self.page):
            return "blocked"
        return None

    def _listen(self, on: bool) -> None:
        """The answers' codes: the page's own, and the site's for a list it fetches without loading a page."""
        if on:
            def heard(r):
                try:
                    main = r.request.is_navigation_request() and r.frame == r.frame.page.main_frame
                    if main and not 300 <= r.status < 400 or (r.status in (403, 429) and r.request.resource_type in ("xhr", "fetch") and urllib.parse.urlsplit(r.url).netloc == urllib.parse.urlsplit(self.page.url).netloc):
                        self._code, self._retry = r.status, (r.headers or {}).get("retry-after")
                except Exception:
                    pass
            def asked(r):
                try:
                    if r.is_navigation_request() and r.frame == r.frame.page.main_frame:
                        self._asked = True
                except Exception:
                    pass
            self._heard = (self.page, heard, asked)
            self.page.on("response", heard)
            self.page.on("request", asked)
        elif self._heard:
            try:
                self._heard[0].remove_listener("response", self._heard[1])
                self._heard[0].remove_listener("request", self._heard[2])
            except Exception:
                pass
            self._heard = None

    # -- one batch: count, read, save, record
    def _take(self, w: Walk, method: str, more: bool = False) -> tuple[str | None, int]:
        """
        What the page shows now, saved and recorded. `more`: the same page a little further down, so the cards already taken
        from it are left out. Returns (why to stop, how many new cards).
        """
        self.n += 1
        pid = f"{self.n}-{fingerprint(self.page.url)}"
        for _ in range(3):
            boxes, how = self._here(w)
            items, left, cut = extract(self.page, self.script, pid)
            again, _ = self._here(w)
            if self._sign(again) == self._sign(boxes):
                break
            self.wait(400)  # the list changed while it was being read
        boxes = again
        look = self._look(w)
        total, rng = read_total(look["totals"])
        if total["kind"] != "unknown" or not more:
            w.total, w.range = total, rng
        if total["kind"] == "exact" and total["n"] is not None:
            w.exact.append(total["n"])
        w.none, w.guess = look["none"] and not boxes, how != "known"
        by, why = {i["u"]: i for i in items}, {x["u"]: x["why"] for x in left}
        bare = {x["u"]: {k: x[k] for k in ("u", "t", "i") if x.get(k)} for x in left if x["why"] == "no-price" and x.get("t")}
        mine: dict[str, dict] = {}
        skipped: dict[str, int] = {}
        cards = bad = hits = 0
        paid: set[str] = set()
        plain: set[str] = set()
        skip = lambda k: skipped.__setitem__(k, skipped.get(k, 0) + 1)  # noqa: E731
        extras: list[dict] = []
        for b in boxes:
            if more and b["id"] in w.keys:
                continue
            got = [k for k in b["k"] if k in by]
            if b["wait"] and not got:
                if not more:
                    cards += 1
                    skip("placeholder")
                continue
            cards += 1
            if b["other"]:  # another search's cars under these: kept, but not counted as this one's
                skip("unrelated")
                extras += [by[k] for k in got]
                continue
            if got:
                hits += len(got)
                (paid if b["paid"] else plain).update(offer_id(k) for k in got)
                mine.update({k: by[k] for k in got})
                continue
            reason = next((why[k] for k in b["k"] if k in why), None)
            if reason in ("no-price", "image-only", "malformed"):
                skip(reason)
                extras += [bare[k] for k in b["k"] if k in bare]  # a car all the same: its own page may say the price
            elif b["ad"] or b.get("shut"):  # LotLinx: an advertiser's counted link whose robots.txt closes every page. Never opened, and its address changes daily
                skip("ad")
            elif b["pic"] and not b["words"]:
                skip("image-only")
            elif b["words"] and not b["price"]:
                skip("no-price")
            else:
                bad += 1
        # A listing read outside every box is still a listing: kept, and left as a difference between the two counts.
        boxed = {k for b in boxes for k in b["k"]}
        loose = [] if w.scope else [i for u, i in by.items() if u not in boxed and not i.get("p") and u not in w.keys]
        for i in loose:
            mine[i["u"]] = i
            hits += 1
        w.keys |= {b["id"] for b in boxes if not b["wait"]} | {i["u"] for i in loose}
        ids = list(dict.fromkeys(offer_id(u) for u in mine))
        new = [i for i in ids if i not in w.ids]
        if more and not ids and not cards:
            return None, 0
        filters = check_filters(self.job.asks or {}, [i.get("t") or "" for i in mine.values()], self.src.fields)
        # Too few new cards to tell, at an address whose cards were just judged right (Autotrader rewrites its own while it scrolls).
        gone = lost_filter(self.job.url, look["url"]) if w.n > 1 and filters != "ok" and look["url"] != w.fine else None
        if gone:
            filters = f"mismatch:{gone}"
        w.fine = look["url"] if filters == "ok" else w.fine
        status, stop, saved = "ok" if ids else "empty" if w.none else "partial" if cards else "failed", None, None
        if not ids and not cards:
            stop = None if w.none else "incomplete-render"
        batch = [*mine.values(), *extras]
        if batch and self.save:
            try:
                saved = "ok" if self.save(batch) is not False else "failed"
            except Exception as e:
                print(f"  couldn't save a page: {type(e).__name__}")
                saved = "failed"
        w.cut = w.cut or (cut and bad > 0)
        if saved == "failed":
            status, stop = "partial", "save-failed"
        elif filters.startswith("mismatch"):
            status, stop, w.off = "partial", "filter-mismatch", filters
        self._record(w, method, status, stop, filters=filters, cards=cards if boxes or how == "known" or w.none else None, extracted=hits, skipped=skipped, parseFailed=bad,
                     distinct=len(ids), dupes=hits - len(ids), ids=ids, saved=saved)
        if saved != "failed":
            w.paid = (w.paid | (paid - w.ids)) - plain
            w.ids |= set(ids)
            w.here |= set(ids)
            w.cards += cards
            w.others += sum(v for k, v in skipped.items() if k in ("no-price", "image-only", "malformed")) + bad
            w.waiting = skipped.get("placeholder", 0)
            if batch:
                w.saved_at = self.now()
            if ids or cards:
                w.pages.add(w.n)
        return stop, len(new)

    def _page_through(self, w: Walk, method: str) -> str | None:
        """Everything on the page that's on: what shows first, then what shows on the way down. Returns why to stop, or None."""
        if method != "more":
            w.keys, w.here = set(), set()
        started = time.monotonic()
        boxes, _ = self._here(w)
        stop = None
        nothing = not [b for b in boxes if not b["wait"]]
        if not nothing:
            stop, _ = self._take(w, method, more=method == "more")
            if stop:
                return stop
        still, quiet, gone, scroll = 0, 0, False, "scroll" in self.src.may()
        for _ in range(self.rounds if scroll else 0):
            down = self.page.evaluate(DOWN, self._q(w, jump=quiet >= 2 and not gone))  # two screens with nothing new and every card still there: on to the bottom
            self.wait(self.settle)
            boxes, _ = self._here(w)
            fresh = [b for b in boxes if not b["wait"] and b["id"] not in w.keys]
            quiet += 1
            gone = gone or bool(w.keys - {b["id"] for b in boxes})  # a list that lets go of the cards above is read screen by screen
            if fresh:
                still = quiet = 0
                stop, _ = self._take(w, method if nothing else "scroll", more=not nothing)
                nothing = False
                if stop:
                    return stop
            elif down["end"] or not down["moved"]:
                still += 1
                if still >= self.still:
                    break
            if time.monotonic() - started > 90:
                return "budget"
        else:
            if scroll:
                return "budget"  # a list longer than one sitting
        if nothing:
            stop, _ = self._take(w, method)  # nothing came: recorded as the page says (none, or not loaded)
        return None if stop == "incomplete-render" else stop

    # -- one step
    def _click(self, go: dict) -> str | None:
        """Presses the step found. Covered by something (a cookie notice): its own link is opened instead, or a button with
        none is pressed from the keyboard. In the run's corner window the page is drawn smaller than it is laid out, and there
        no mouse press ever lands (2027-01-02: all 18 "more" buttons of AutoTempest and Autotrader failed that way)."""
        el = self.page.evaluate_handle("() => window.__vvGo").as_element()
        try:
            if el is None:
                raise ValueError("gone")
            press(self.page, el)
        except Exception:
            if not go.get("href"):
                return "stuck-cursor"
            return self._open(go["href"])
        return None

    def _open(self, url: str) -> str | None:
        """Opens an address this site gave. The same page with another fragment would only scroll, so it's left first."""
        if urllib.parse.urlsplit(url).netloc != urllib.parse.urlsplit(self.job.url).netloc:
            return "stuck-cursor"
        try:
            if "#" in url and self.page.url.split("#")[0] == url.split("#")[0]:
                self.page.goto("about:blank")
            self.page.goto(url, wait_until="domcontentloaded", timeout=45000)
        except Exception as e:
            return "timeout" if "imeout" in str(e) else "incomplete-render"
        return None

    def _arrive(self, w: Walk, was: tuple, was_url: str, expect: int | None, how: str) -> str | None:
        """Waits for the next cards to be there and to stop changing. Returns what went wrong, or None."""
        end, last, same = time.monotonic() + self.patience, None, 0
        seen_before = {k for k in was}
        look, boxes, sign = None, [], ()
        while time.monotonic() < end:
            self.wait(350)
            try:
                look, (boxes, _) = self._look(w), self._here(w)
            except Exception:
                last, same = None, 0  # between two pages
                continue
            refused = self._refusal(look, len([b for b in boxes if b["k"]]))
            if refused:
                return refused
            sign = self._sign(boxes)
            changed = sign != was and (sign or look["none"])
            same = same + 1 if changed and sign == last else 0
            last = sign
            if same >= (10 if look["busy"] else 2):  # some pages keep a spinner turning for good
                break
        if look is None:
            return "timeout"
        if (sign == was or not boxes) and self._asked and self._code is None:
            return "timeout"  # asked for, and no answer came
        if not boxes and not look["none"]:
            return "incomplete-render"
        at = self._step(w)["active"]
        if sign == was and look["check"]:
            return "blocked"  # a check laid over the page that was on
        if sign == was:
            return "redirected-first" if how != "more" and at == 1 and look["url"] != was_url else "same-page" if look["url"] != was_url or (at is not None and at == expect) else "stuck-cursor"
        if how in ("next", "number"):
            now = {k for k in sign}
            if expect and expect > 2 and (at == 1 or (at is None and now == w.first)):
                return "redirected-first"
            if at is not None and expect and at != expect:
                return "redirected-first" if at == 1 else "stuck-cursor"
            if now and now <= seen_before:
                return "stuck-cursor"  # a part of the page before, again
        return None

    def _step(self, w: Walk) -> dict:
        s = self.src
        return self.page.evaluate(STEP, self._q(w, steps=list(s.may()), more=MORE, button=s.parts[2] if s.parts else None))

    def _next(self, w: Walk, go: dict, first: bool = False) -> str | None:
        """One step: pressed, waited for, and checked that it went where it said."""
        was, was_url, t = self._sign(self._here(w)[0]), self.page.url, time.monotonic()
        self._code = self._retry = None
        self._asked = False
        if go["how"] != "more":
            self.rest()
        expect = w.n + 1
        w.cursor = go.get("href") or w.cursor
        # Found again after the pause: the page may have changed under it.
        now = self._step(w)["go"]
        bad = self._click(now or go) or self._arrive(w, was, was_url, expect if go["how"] != "more" else None, go["how"])
        self.budget.spent += time.monotonic() - t if go["how"] != "more" else 0
        if not bad:
            w.n += 1
            if go["how"] != "more" and not go.get("href") and self.page.url != was_url:
                w.cursor = self.page.url
        return bad

    # -- the end
    def _ended(self, w: Walk, step: dict) -> tuple[str, str]:
        """How a list with nothing left to press ended. Cars the reader's own limit left on a page are never an end."""
        state, why = self._end_shown(w, step)
        return ("partial", "cap") if w.cut and state in ("complete", "end-unknown-total") else (state, why)

    def _end_shown(self, w: Walk, step: dict) -> tuple[str, str]:
        """Nothing left to press: whether that is the end, from what the page shows."""
        have, t = len(w.ids - w.paid) + w.others, w.total
        last = step["pager"] and (step["off"] or (step["active"] is not None and step["last"] is not None and step["active"] >= step["last"]))
        if w.pager and not step["pager"]:
            last = False  # the pager went away: not an end anybody saw
        if not w.ids and not w.others:
            return ("complete", "end") if w.none else ("failed", "incomplete-render")
        if t["kind"] == "exact":
            # A list that grew or shrank while it was read may be off by as much.
            moved = max(w.exact) - min(w.exact) if w.exact else 0
            if have >= t["n"] - moved:
                return "complete", "end"
            if w.waiting:
                return "partial", "incomplete-render"
            return "partial", "end" if last or (w.range and w.range[1] >= t["n"]) else "unverified"
        if last:
            return ("partial", "cap") if t["kind"] == "capped" else ("end-unknown-total", "end-no-total")
        if step["pager"]:
            return "partial", "unverified"  # a pager with nothing in it that could be pressed
        if self.behind_login:
            return "partial", "login"
        if self.src.ends:
            return ("partial", "cap") if t["kind"] == "capped" else ("end-unknown-total", "end-no-total")
        return "partial", "unverified"

    def _keep_place(self, w: Walk, step: dict) -> None:
        """This page is saved: the next run starts here if this one stops."""
        if self.turns is None or w.scope or w.off:
            return
        go = step.get("go") or {}
        if go.get("how") not in ("next", "number") and not (w.n > 1 and w.pager):
            return  # nothing to come back to: read from the top each time
        here = self.page.url if w.n > 1 and self.page.url != self.job.url else None
        last = sorted(w.here)[:400]
        old = self.turns.data["jobs"].get(self.job.key) or {}
        self.turns.put(self.job.key, SLOW_HOURS if self.src.a_turn == 1 else CURSOR_HOURS, query=query_print(self.job.url), source=self.job.source, n=w.n, url=here, next=go.get("href") if go.get("how") in ("next", "number") else None,
                       last=last, seen=sorted(w.ids), paid=sorted(w.paid), pages=sorted(w.pages), total=w.total, expected=w.expected, turn=old.get("turn", 0), started=old.get("started"))

    # -- one search
    def start_url(self, job: Job) -> str:
        """
        The address to open for this search now. Its first page; but a site that allows one page a turn gives its next page
        every other turn, and its first, where the new cars come, in between.
        """
        c, _ = self.turns.get(job.key, query_print(job.url), drop=False)
        if not c or source_of(job.source).a_turn != 1 or not c.get("next") or not source_of(job.source).robots_search:
            return job.url
        n = int(c.get("turn") or 0)
        self.turns.note(job.key, turn=n + 1)
        return job.url if n % 2 else c["next"]

    def read(self, job: Job, at: str | None = None, code: int | None = None, retry: str | None = None) -> dict:
        """
        Reads the search that's open on the page: `at` the address that was opened (start_url), `code` and `retry` what the
        site answered. Never raises for what a page does: the end says what happened. Returns the "job" record.
        """
        self.job, self.src = job, source_of(job.source)
        self._code, self._retry = code, retry
        walks: list[Walk] = []
        ends: list[tuple[str, str]] = []
        self._listen(True)
        try:
            refused = CODES.get(code) or self._refusal(self._look(Walk()), len(self._here(Walk())[0]))
            if refused:
                return self.not_run(job, refused, self.until())
            for w in self._lists():
                walks.append(w)
                ends.append(self._walk(w, at if at != job.url else None))
                if ends[-1][1] in REFUSED:
                    break
        except Exception as e:
            print(f"  stopped reading a search: {type(e).__name__}: {str(e)[:80]}")
            walks = walks or [Walk()]
            ends.append(("partial" if any(w.ids for w in walks) else "failed", "timeout" if "imeout" in str(e) else "incomplete-render"))
        finally:
            self._listen(False)
            self.budget.done(job.key)
        order = ("blocked", "failed", "partial", "end-unknown-total", "complete")
        state, stop = min(ends, key=lambda e: order.index(e[0]))
        if state in ("blocked", "failed") and any(w.ids for w in walks):
            state = "partial"
        return self._job_end(walks, state, stop, self.until() if stop in REFUSED else None)

    def until(self) -> float | None:
        """When the site said it may be asked again, if it did."""
        return self.retry_after(self._retry, self.now()) if self.retry_after and self._retry else None

    def _lists(self) -> list[Walk]:
        """The page's lists: one, or one for each site it shows apart (each with its own count and button)."""
        if not self.src.parts:
            return [Walk()]
        css = self.src.parts[0]
        names = self.page.evaluate("(q) => [...document.querySelectorAll(q.css)].map((e, i) => [i, (e.id || '').replace(/-results$/, '') || null, e.querySelectorAll(q.card).length, !!e.querySelector(q.count)])", {"css": css, "card": self.src.card, "count": self.src.parts[1]})
        return [Walk(css, i, name) for i, name, n, counted in names if n or counted] or [Walk()]

    def _walk(self, w: Walk, at: str | None) -> tuple[str, str]:
        job, key = self.job, self.job.key
        kept, old = self.turns.get(key, query_print(job.url)) if not w.scope else (None, False)
        method = "first"
        if old:
            self._record(w, "first", "partial", "cursor-expired")  # begun again from the start; the same cars are known by their address
        if at and kept:  # opened at the page where it was left (a site that gives one page a turn)
            w.n, w.cursor, method = int(kept["n"]) + 1, at, "next"
            w.ids, w.paid, w.pages, w.expected = set(kept["seen"]), set(kept.get("paid") or []), set(kept["pages"]), kept.get("expected")
            on = self._step(w)["active"]
            if on is not None and on != w.n:
                self.turns.drop(key)
                w.n, w.ids, w.pages = on, set(), set()
                self._record(w, "next", "partial", "redirected-first" if on == 1 else "cursor-expired")
        here_first = w.n == 1
        while True:
            stop = self._page_through(w, method)
            if here_first and w.n == 1:
                w.first = {k for k in w.keys}
            step = self._step(w)
            w.pager = w.pager or step["pager"]
            w.expected = max(w.expected or 0, step["last"] or 0) or None
            if stop:
                return ("partial" if w.ids else "failed"), stop
            if kept and not at and here_first and self.src.a_turn == 1:
                w.ids |= set(kept["seen"])  # its first page again, for what's new; its next page comes next turn
                w.expected = kept.get("expected") or w.expected
                self.turns.note(key, seen=sorted(w.ids))
                return "partial", "budget"
            if kept and not at and here_first and w.n == 1:
                # The first page is read for what's new; now on to the page where it was left.
                if int(kept["n"]) > 1 and kept.get("url") and step["go"] and step["go"]["how"] != "more":
                    went = self._resume(w, kept)
                    if went == "ok":
                        method, kept = "next", None
                        continue
                    if went:
                        return ("partial", went)
                    step = self._step(w)
                kept = None
            if w.ids or w.others:
                self._keep_place(w, step)
            go = step["go"]
            if not go:
                state, why = self._ended(w, step)
                self._finished(w, state, why)
                return state, why
            if w.total["kind"] == "exact" and len(w.ids - w.paid) + w.others >= w.total["n"] and go["how"] == "more" and not w.cut:
                self._finished(w, "complete", "end")
                return "complete", "end"
            if go["how"] != "more" and (self._opened() >= self.src.a_turn or not self.budget.take(key)):
                return "partial", "budget"
            bad = self._next(w, go)
            if bad:
                n = w.n
                w.n = n + 1
                self._record(w, go["how"], "blocked" if bad in REFUSED else "failed", bad)
                w.n = n
                return "partial", bad
            method = go["how"]
            if method == "more":
                w.last_no += 1
                if w.last_no > self.rounds:
                    return "partial", "budget"

    def _opened(self) -> int:
        """Pages of this search opened in this run."""
        return 1 + self.budget.by.get(self.job.key, 0)

    def _resume(self, w: Walk, kept: dict) -> str | None:
        """
        Back to the last page confirmed, by the address the site gave it. It must still hold some of the cars it had (the
        overlap: a list that moved by less than a page loses nothing). "ok", None when it has to go on from the first page
        instead, or why it stopped.
        """
        if not self.budget.take(self.job.key):
            return "budget"
        first, n = self.page.url, int(kept["n"])
        was = self._sign(self._here(w)[0])
        self._code = self._retry = None
        t = time.monotonic()
        self.rest()
        w.n, w.cursor = n, kept["url"]
        bad = self._open(kept["url"]) or self._arrive(w, was, first, None, "number")
        self.budget.spent += time.monotonic() - t
        if bad in REFUSED or bad == "timeout":
            self._record(w, "number", "blocked" if bad in REFUSED else "failed", bad)
            return bad
        on = self._step(w)["active"] if not bad else None
        here = {offer_id(k) for b in self._here(w)[0] for k in b["k"]} if not bad else set()
        if bad or (on is not None and on != n) or not here & set(kept.get("last") or []):
            self._record(w, "number", "partial", "cursor-expired")
            self.turns.drop(self.job.key)
            w.n, w.cursor = 1, None
            back = self._open(self.job.url)
            if back:
                return back
            self.wait(1500)
            self._arrive(w, (), self.job.url, None, "number")
            return None
        w.paid = (w.paid & set(kept.get("paid") or [])) | (w.paid - set(kept["seen"])) | (set(kept.get("paid") or []) - w.ids)
        w.ids |= set(kept["seen"])
        w.pages |= set(kept["pages"])
        w.expected = kept.get("expected")
        return "ok"

    def _finished(self, w: Walk, state: str, why: str) -> None:
        if w.scope:
            return
        self.turns.drop(self.job.key)  # nothing further on: the next pass starts from the first page
        if why == "cap" and self.job.divides and self.job.asks and self.src.robots_search:
            self.turns.split(self.job.key, self.job.asks, len(w.ids))

    # -- the old way, watched
    def watch(self, job: Job) -> dict:
        """
        Counts the page that's open without pressing anything or saving: for a run that still reads the old way, so its record
        says how much of each search it saw. One page, so a list with more of them is "partial".
        """
        self.job, self.src = job, source_of(job.source)
        save, self.save, turns, self.turns = self.save, None, self.turns, None
        walks, ends = [], []
        try:
            for w in self._lists():
                walks.append(w)
                self._take(w, "first")
                step = self._step(w)
                w.expected = step["last"]
                ends.append(("partial", "filter-mismatch") if w.off else ("partial", "budget") if step["go"] else self._ended(w, step))
        except Exception as e:
            walks, ends = walks or [Walk()], [("failed", "timeout" if "imeout" in str(e) else "incomplete-render")]
        finally:
            self.save, self.turns = save, turns
        order = ("blocked", "failed", "partial", "end-unknown-total", "complete")
        state, stop = min(ends, key=lambda e: order.index(e[0]))
        return self._job_end(walks, state, stop)


def plain_record(job: Job, cards: int, items: list[dict], skipped: dict, ident: dict, now: float, saved: str | None, bad: int = 0, twice: int = 0) -> list[dict]:
    """
    The page and job records of a list read as plain HTML (Craigslist's). It prints no total and has no next page: under
    `cap` cards the list is over, its size not said by the page; at it, the page was cut short. `twice`: the same post again.
    """
    r = Reader(None, None, "", ident=ident, now=lambda: now)
    r.job, r.src = job, source_of(job.source)
    out: list[dict] = []
    r.log = out.append
    w = Walk()
    ids = list(dict.fromkeys(offer_id(i["u"]) for i in items))
    cut = r.src.cap is not None and cards >= r.src.cap
    stop = "save-failed" if saved == "failed" else "cap" if cut else None
    r._record(w, "feed", "partial" if stop else "ok" if ids else "empty", stop, filters=check_filters(job.asks or {}, [i.get("t") or "" for i in items], r.src.fields), cards=cards, extracted=len(items) + twice,
              skipped=skipped, parseFailed=bad, distinct=len(ids), dupes=len(items) + twice - len(ids), ids=ids, saved=saved)
    w.ids, w.cards, w.saved_at = set(ids), cards, now if saved == "ok" else None
    w.pages = {1}
    r._job_end([w], "partial" if stop else "end-unknown-total", stop or "end-no-total")
    return out
