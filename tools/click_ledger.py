"""Click-coverage ledger: every interactive control on VinVerdict's pages, found, tried safely, and written down.

Crawls the public pages as a demo visitor (no login) and the owner pages logged in as the TEST owner, at a desktop
(1280 px) and a phone (390 px) width. On each page it lists every button, link, disclosure (<summary>), text box,
check box and drop-down, then exercises the safe ones and records, per control: page, role, accessible name,
discovered / exercised / passed / blocked / skipped-with-reason, console errors, horizontal overflow and whether
keyboard focus is visible.

Safety (it must never spend quota or change real data):
  * A deny-list by control name: price check, nationwide / Auto search runs, price drop, deep check, delete, remove,
    sign out, notifications, save / keep (for the owner: those write to the database), collector, log in, and so on.
  * A network guard on every page: any request to /api/*, any server-action POST whose action isn't on the read-only
    allow-list below, and any non-GET request to another site is aborted and written down as
    "blocked (would write/spend)". With no build manifest to name an action (a remote --base), every action is blocked.
  * External links are never opened (their href and rel are recorded); /searches/[id] and /car/[id] are never opened.
  * Dialogs are dismissed (a confirm() answers "Cancel"); print, share, clipboard writes and window.open are faked.
The owner logs in once (tools/owner_e2e.py log_in; E2E_OWNER_* from .env.local, never printed), before the guard is on.

Output (gitignored): .tmp/click-ledger.json (one row per control per viewport) and .tmp/click-ledger.md (counts per
page and the defects found).

Usage (dev server running, e.g. `npx next dev -p 3106`):
  .venv/Scripts/python -I tools/click_ledger.py --base http://localhost:3106
  .venv/Scripts/python -I tools/click_ledger.py --base http://localhost:3106 --role guest --pages / /deal
Faster: one run per role and viewport side by side (each --out its own file; owner runs log in 30 s apart, or pass
--reuse-login within 30 minutes), then combine them; a later file replaces an earlier one's rows for the same page:
  .venv/Scripts/python -I tools/click_ledger.py --base http://localhost:3106 --role guest --viewport phone --out .tmp/l-guest-phone
  .venv/Scripts/python -I tools/click_ledger.py --base http://localhost:3106 --merge .tmp/l-*.json
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
from collections import Counter, defaultdict
from dataclasses import asdict, dataclass, field
from pathlib import Path
from urllib.parse import urljoin, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent))
from owner_e2e import ROOT, env_local, log_in  # noqa: E402

OUT_DIR = ROOT / ".tmp"
STATE = OUT_DIR / "click-ledger-owner-state.json"  # one per run: --viewport adds its name (see state_file)
VIEWPORTS = {"desktop": (1280, 900), "phone": (390, 844)}

GUEST_SEEDS = ["/", "/examples", "/deal", "/shortlist", "/login", "/mine", "/why", "/security", "/accuracy", "/scam-signs", "/cars"]
OWNER_SEEDS = ["/", "/deal", "/checked", "/searches", "/alerts", "/shortlist", "/compare", "/settings", "/mine", "/cars"]

# Pages never opened: per-search pages (owner data, and the brief forbids them), saved-car pages, owner tools that
# talk to the PC collector or outside research, the auth callback and the API.
NEVER_OPEN = re.compile(r"^/(searches/.+|car/.+|api(/.*)?|auth/.*|lab(/.*)?|collect|share|offline|mfa)$")
# Page templates where one sample is enough (the car guide has a page per make and per model).
TEMPLATES = [(re.compile(r"^/cars/[^/]+/[^/]+$"), "/cars/[make]/[model]"), (re.compile(r"^/cars/[^/]+$"), "/cars/[make]")]

# Server actions that only read (no paid API, no write). Everything else is blocked.
READ_ONLY_ACTIONS = {
    "pcStateAction", "pcCommandAction", "pushStateAction", "myRulesAction", "shareStateAction",
    "modelPriceAction", "knownCarAction", "similarFoundAction", "decodeVinAction",
}

# Control names never pressed (whatever the guard would do). Owner-only words (save/keep write to the database for
# the owner; a demo visitor's lists live in the browser) are in OWNER_DENY.
DENY = re.compile(
    r"price\s*&\s*history|check (the )?price|look it up|price drop|deep check|nationwide|search (now|again|the)|"
    r"run (it )?now|run (a |the )?search|find (cheaper|similar|low)|delete|remove|sign out|log ?out|notification|"
    r"subscribe|send (a )?test|test (it|notification)|collector|new key|new share|share key|forget|enroll|"
    r"log in|sign in|sign up|create account|verify|research|ask (the )?(pc|ai)|snooze|skip the next|retrain|"
    r"email me|send code|report (a|this) (problem|bug)|feedback|^search$",
    re.I,
)
OWNER_DENY = re.compile(r"\bsave|\bkeep|\btrack|mark (as )?read|pause|resume|create|add (a )?search|apply|import", re.I)

INVENTORY_JS = r"""
() => {
  const SEL = 'a[href], button, summary, input:not([type=hidden]), select, textarea, [role=button], [role=link], [role=tab], [role=checkbox], [role=switch], [role=menuitem], [role=radio], [role=combobox], [role=slider], [contenteditable=""], [contenteditable=true]';
  const textOf = (n) => {
    if (n.nodeType === 3) return n.textContent;
    if (n.nodeType !== 1) return '';
    if (n.getAttribute('aria-hidden') === 'true') return '';
    if (n.tagName === 'IMG') return n.getAttribute('alt') || '';
    if (n.tagName === 'svg' || n.tagName === 'SVG') { const t = n.querySelector('title'); return t ? t.textContent : ''; }
    if (['INPUT','SELECT','TEXTAREA'].includes(n.tagName)) return '';
    const cs = getComputedStyle(n); if (cs.display === 'none' || cs.visibility === 'hidden') return '';
    let s = n.getAttribute('aria-label') || ''; if (s) return ' ' + s + ' ';
    for (const c of n.childNodes) s += textOf(c);
    return ['DIV','P','LI','BR','SPAN'].includes(n.tagName) ? ' ' + s + ' ' : s;
  };
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const accName = (el) => {
    const by = el.getAttribute('aria-labelledby');
    if (by) { const t = clean(by.split(/\s+/).map(id => { const x = document.getElementById(id); return x ? textOf(x) : ''; }).join(' ')); if (t) return t; }
    const al = clean(el.getAttribute('aria-label')); if (al) return al;
    if (['INPUT','SELECT','TEXTAREA'].includes(el.tagName)) {
      if (['submit','button','reset'].includes(el.type)) return clean(el.value) || (el.type === 'submit' ? 'Submit' : '');
      if (el.type === 'image') return clean(el.alt);
      const labels = el.labels ? [...el.labels] : [];
      const lt = clean(labels.map(textOf).join(' ')); if (lt) return lt;
      const t = clean(el.title); if (t) return t;
      return clean(el.placeholder);
    }
    const t = clean(textOf(el)); if (t) return t;
    return clean(el.title);
  };
  const roleOf = (el) => {
    const r = el.getAttribute('role'); if (r) return r.split(/\s+/)[0];
    const tag = el.tagName;
    if (tag === 'A') return 'link';
    if (tag === 'BUTTON' || tag === 'SUMMARY') return 'button';
    if (tag === 'SELECT') return el.multiple || el.size > 1 ? 'listbox' : 'combobox';
    if (tag === 'TEXTAREA') return 'textbox';
    if (tag === 'INPUT') {
      const t = el.type;
      if (t === 'checkbox') return 'checkbox'; if (t === 'radio') return 'radio'; if (t === 'range') return 'slider';
      if (t === 'number') return 'spinbutton'; if (t === 'file') return 'file'; if (t === 'search') return 'searchbox';
      if (['submit','button','reset','image'].includes(t)) return 'button';
      return 'textbox';
    }
    return 'generic';
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    // checkVisibility also rules out the inside of a closed <details> (its content is skipped, not zero-sized).
    if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true })) return false;
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !el.closest('[inert]');
  };
  document.querySelectorAll('[data-lk]').forEach(e => e.removeAttribute('data-lk'));
  const seen = new Map(); const out = [];
  let i = 0;
  for (const el of document.querySelectorAll(SEL)) {
    if (el.closest('nextjs-portal, [data-nextjs-toast], [data-nextjs-dev-tools-button]')) continue;
    const file = el.tagName === 'INPUT' && el.type === 'file';
    // Hidden file inputs are reached through their label; count them. Other hidden controls aren't on screen now.
    if (!visible(el) && !file) continue;
    if (el.parentElement && el.parentElement.closest(SEL) && el.tagName !== 'INPUT' && el.tagName !== 'SELECT' && el.tagName !== 'TEXTAREA') {
      // a control nested in another (e.g. a span role=button inside a link): keep only the outer one
      const outer = el.parentElement.closest(SEL); if (outer.tagName !== 'LABEL') continue;
    }
    const role = roleOf(el), name = accName(el);
    const scope = el.closest('header.site-header, body > footer, footer.site-footer, body footer') ? 'chrome' : 'page';
    const href = el.tagName === 'A' ? el.getAttribute('href') : null;
    const base = [scope, role, name, href || '', el.tagName === 'INPUT' ? el.type : ''].join('|');
    const n = (seen.get(base) || 0) + 1; seen.set(base, n);
    el.setAttribute('data-lk', String(i));
    const form = el.form || el.closest('form');
    out.push({
      lk: String(i++), key: base + '|#' + n, scope, role, name, href,
      abs: el.tagName === 'A' ? el.href : null,
      tag: el.tagName.toLowerCase(), type: el.tagName === 'INPUT' || el.tagName === 'BUTTON' ? el.type : null,
      rel: el.getAttribute('rel'), target: el.getAttribute('target'), download: el.hasAttribute('download'),
      disabled: !!(el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true'),
      readonly: !!(el.readOnly || el.getAttribute('aria-readonly') === 'true'),
      inputmode: el.getAttribute('inputmode'),
      inForm: !!form, formMethod: form ? (form.getAttribute('method') || 'get').toLowerCase() : null,
      formHasAction: form ? form.hasAttribute('action') : false,
      expanded: el.getAttribute('aria-expanded'), visible: visible(el),
      id: el.id || null,
    });
  }
  return out;
}
"""

FINGERPRINT_JS = r"""
() => {
  const b = document.body; const t = b ? b.innerText : '';
  let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0;
  const opened = [...document.querySelectorAll('details')].map(d => d.open ? 1 : 0).join('');
  const dialogs = document.querySelectorAll('dialog[open], [role=dialog]:not([hidden]), [role=alertdialog]').length;
  const exp = [...document.querySelectorAll('[aria-expanded],[aria-pressed],[aria-selected],[aria-checked]')].map(e => (e.getAttribute('aria-expanded')||'') + (e.getAttribute('aria-pressed')||'') + (e.getAttribute('aria-selected')||'') + (e.getAttribute('aria-checked')||'')).join(',');
  const ae = document.activeElement; const focus = ae ? (ae.getAttribute('data-lk') || ae.tagName + '#' + (ae.id||'')) : '';
  const vals = [...document.querySelectorAll('input,select,textarea')].map(e => e.type === 'checkbox' || e.type === 'radio' ? (e.checked ? '1' : '0') : (e.value || '').length).join(',');
  return { url: location.href, text: h + ':' + t.length, nodes: document.getElementsByTagName('*').length, opened, dialogs, exp, focus, vals, scrollY: Math.round(scrollY) };
}
"""

OVERFLOW_JS = r"""
() => {
  const de = document.documentElement; const w = de.clientWidth;
  const over = de.scrollWidth > w + 1;
  if (!over) return { overflow: false, width: de.scrollWidth, viewport: w, culprits: [] };
  const culprits = [];
  for (const el of document.body.querySelectorAll('*')) {
    const r = el.getBoundingClientRect();
    if (r.right > w + 1 && r.width > 0) {
      // skip children of an element that scrolls sideways on purpose
      let p = el.parentElement, clipped = false;
      while (p && p !== document.body) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') { clipped = true; break; } p = p.parentElement; }
      if (clipped) continue;
      const cls = (el.getAttribute('class') || '').split(/\s+/).slice(0, 4).join('.');
      culprits.push(el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (cls ? '.' + cls : '') + ' right=' + Math.round(r.right) + ' "' + (el.innerText || '').replace(/\s+/g, ' ').slice(0, 40) + '"');
      if (culprits.length >= 5) break;
    }
  }
  return { overflow: true, width: de.scrollWidth, viewport: w, culprits };
}
"""

FOCUS_STYLE_JS = r"""
(lk) => {
  const el = lk === null ? document.activeElement : document.querySelector('[data-lk="' + lk + '"]');
  if (!el) return null;
  const cs = getComputedStyle(el);
  return { lk: el.getAttribute('data-lk'), s: [cs.outlineStyle, cs.outlineWidth, cs.outlineColor, cs.boxShadow, cs.borderColor, cs.backgroundColor, cs.textDecorationLine, cs.color].join('|'),
           outline: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0, shadow: cs.boxShadow !== 'none' };
}
"""

FAKES_JS = r"""
(() => {
  window.__ledger = { print: 0, share: 0, open: 0, clip: 0 };
  window.print = () => { window.__ledger.print++; };
  window.open = () => { window.__ledger.open++; return null; };
  try { navigator.share = async () => { window.__ledger.share++; }; } catch (e) {}
  try { if (navigator.clipboard) { navigator.clipboard.writeText = async () => { window.__ledger.clip++; }; navigator.clipboard.readText = async () => { throw new DOMException('denied', 'NotAllowedError'); }; } } catch (e) {}
  try { if (window.Notification) { Notification.requestPermission = async () => 'denied'; } } catch (e) {}
  try { if (navigator.serviceWorker) { Object.defineProperty(navigator.serviceWorker, 'register', { value: async () => { throw new Error('ledger: no service worker'); } }); } } catch (e) {}
})();
"""


@dataclass
class Row:
    role: str
    viewport: str
    page: str
    scope: str
    control_role: str
    name: str
    key: str
    tag: str
    href: str | None = None
    rel: str | None = None
    state: str = "on load"
    discovered: bool = True
    exercised: bool = False
    status: str = "untested"  # passed / failed / blocked / skipped / no-effect / untested
    reason: str = ""
    expected: str = ""
    actual: str = ""
    console_errors: list[str] = field(default_factory=list)
    overflow: bool | None = None
    focus_visible: bool | None = None
    defects: list[str] = field(default_factory=list)


@dataclass
class PageRec:
    role: str
    viewport: str
    page: str
    url: str
    status: int | None = None
    load_console_errors: list[str] = field(default_factory=list)
    overflow: dict | None = None
    blocked: list[str] = field(default_factory=list)
    note: str = ""
    seconds: float = 0.0


class Guard:
    """Aborts every request that could write or spend, and remembers what it stopped."""

    def __init__(self, base: str):
        self.base = base.rstrip("/")
        self.origin = "{0.scheme}://{0.netloc}".format(urlsplit(base))
        self.names: dict[str, str] = {}
        self.blocked: list[str] = []
        self.allowed_actions: list[str] = []
        self._load_manifest()

    def _load_manifest(self) -> None:
        for p in (ROOT / ".next" / "dev" / "server" / "server-reference-manifest.json", ROOT / ".next" / "server" / "server-reference-manifest.json"):
            try:
                data = json.loads(p.read_text(encoding="utf-8"))
            except Exception:
                continue
            for side in ("node", "edge"):
                for aid, v in (data.get(side) or {}).items():
                    if isinstance(v, dict) and v.get("exportedName"):
                        self.names[aid] = v["exportedName"]

    def action_name(self, aid: str) -> str | None:
        if aid not in self.names:
            self._load_manifest()  # the dev server adds actions as pages compile
        return self.names.get(aid)

    def handle(self, route) -> None:
        req = route.request
        url = req.url
        method = req.method
        local = url.startswith(self.origin)
        path = urlsplit(url).path
        if local and (path == "/api" or path.startswith("/api/")):
            self._block(route, f"{method} {path}")
            return
        aid = (req.headers or {}).get("next-action")
        if aid:
            name = self.action_name(aid) if local else None
            if name in READ_ONLY_ACTIONS:
                self.allowed_actions.append(name)
                route.continue_()
                return
            self._block(route, f"server action {name or 'unknown ' + aid[:10]}")
            return
        if local and (path.startswith("/__nextjs") or path.startswith("/_next/")):
            route.continue_()  # the dev server's own error-overlay and asset requests
            return
        if local and method not in ("GET", "HEAD"):
            self._block(route, f"{method} {path}")
            return
        if not local and urlsplit(url).netloc == "challenges.cloudflare.com":
            route.continue_()  # the Turnstile check itself (free; it writes nothing of ours)
            return
        if not local and method not in ("GET", "HEAD", "OPTIONS"):
            self._block(route, f"{method} {urlsplit(url).netloc}")
            return
        route.continue_()

    def _block(self, route, what: str) -> None:
        self.blocked.append(what)
        try:
            route.abort("blockedbyclient")
        except Exception:
            pass


def state_file(args) -> Path:
    """The owner's saved login for this run (runs for different viewports can go side by side)."""
    return STATE.with_name(f"{STATE.stem}-{args.viewport}.json")


def template_of(path: str) -> str:
    for rx, name in TEMPLATES:
        if rx.match(path):
            return name
    return path


def path_of(url: str) -> str:
    p = urlsplit(url).path or "/"
    return p.rstrip("/") or "/"


def target_of(url: str) -> str:
    """Path plus query: /?example=camry and /?example=lexus are different targets."""
    q = urlsplit(url).query
    return path_of(url) + (f"?{q}" if q else "")


def classify(c: dict, role: str, guard: Guard, page_path: str) -> str | None:
    """A reason to skip this control, or None when it's safe to exercise."""
    name = c["name"] or ""
    if c["role"] == "file" or (c["tag"] == "input" and c["type"] == "file"):
        return "file input: not uploaded (needs a synthetic fixture)"
    if c["disabled"]:
        return "disabled"
    if c.get("readonly") and c["tag"] in ("input", "textarea"):
        return "read-only field"
    if c["tag"] == "a" or c["role"] == "link":
        href = c["href"] or ""
        if href.startswith(("mailto:", "tel:", "sms:", "javascript:")):
            return f"{href.split(':', 1)[0]} link: not opened"
        if c["download"]:
            return "download link: not opened"
        absu = c["abs"] or urljoin(guard.base + page_path, href)
        if not absu.startswith(guard.origin):
            return "external link: not opened (href and rel recorded)"
        p = path_of(absu)
        if p.startswith("/searches/"):
            return "never opens /searches/[id]"
        if NEVER_OPEN.match(p):
            return f"not opened: {p} is outside the safe crawl set"
    if DENY.search(name):
        return "deny-list: would spend quota or change data"
    if role == "owner" and OWNER_DENY.search(name):
        return "deny-list (owner): writes to the database"
    return None


class Crawler:
    def __init__(self, browser, base: str, args):
        self.browser = browser
        self.base = base.rstrip("/")
        self.args = args
        self.rows: list[Row] = []
        self.pages: list[PageRec] = []
        self.verified_targets: dict[tuple[str, str], str] = {}
        self.chrome_done: set[tuple[str, str, str]] = set()
        # Header/footer controls a page ran out of time for: tried again on the next page, listed as untested if none got to them.
        self.chrome_pending: dict[tuple[str, str, str], Row] = {}
        self.state = state_file(args)

    # ---- setup -------------------------------------------------------------------------------------------------
    def new_page(self, role: str, vp: str):
        w, h = VIEWPORTS[vp]
        opts = dict(viewport={"width": w, "height": h}, service_workers="block", accept_downloads=False)
        if role == "owner":
            opts["storage_state"] = str(self.state)
        ctx = self.browser.new_context(**opts)
        ctx.add_init_script(FAKES_JS)
        guard = Guard(self.base)
        ctx.route("**/*", guard.handle)
        page = ctx.new_page()
        page.set_default_timeout(8000)
        log: list[str] = []

        def on_console(m):
            if m.type == "error" or (m.type == "warning" and "hydrat" in m.text.lower()):
                t = m.text
                if "ERR_BLOCKED_BY_CLIENT" in t:
                    return
                src = (m.location or {}).get("url") or ""
                if src and not src.startswith(guard.origin):
                    return  # a third-party frame's own logging (the Turnstile widget logs "%c%d" lines), not the app
                log.append(f"{m.type}: {t[:300]}")

        page.on("console", on_console)
        page.on("pageerror", lambda e: log.append(f"pageerror: {str(e)[:300]}"))
        page.on("dialog", lambda d: d.dismiss())
        return ctx, page, guard, log

    def goto(self, page, path: str):
        # Start each pass from the same state: a result the app kept in the browser would otherwise come back.
        if page.url.startswith(self.base):
            try:
                page.evaluate("() => { try { localStorage.clear(); sessionStorage.clear(); } catch (e) {} }")
            except Exception:
                pass
        resp = page.goto(self.base + path, wait_until="load", timeout=60000)
        try:
            page.wait_for_load_state("networkidle", timeout=6000)
        except Exception:
            pass
        page.wait_for_timeout(400)
        return resp

    # ---- one page ------------------------------------------------------------------------------------------------
    def crawl(self, role: str, vp: str, path: str) -> list[str]:
        started = time.time()
        ctx, page, guard, log = self.new_page(role, vp)
        rec = PageRec(role, vp, path, self.base + path)
        found_links: list[str] = []
        try:
            resp = self.goto(page, path)
            rec.status = resp.status if resp else None
            landed = path_of(page.url)
            if landed != path_of(self.base + path):
                rec.note = f"redirected to {landed}"
                if role == "owner" and landed.startswith("/login"):
                    rec.note += " (owner login lost)"
            rec.load_console_errors = list(log)
            rec.overflow = page.evaluate(OVERFLOW_JS)
            controls = page.evaluate(INVENTORY_JS)
            for c in controls:
                if c["tag"] == "a" and c["abs"] and c["abs"].startswith(self.base):
                    found_links.append(path_of(c["abs"]))
            focus = self.focus_walk(page, controls)
            self.unnamed_check(page, controls)
            self.exercise_all(page, role, vp, path, controls, focus, guard, log, started)
        except Exception as e:  # a page that won't load is a finding, not a crash
            rec.note = (rec.note + "; " if rec.note else "") + f"crawl error: {str(e).splitlines()[0][:200]}"
        finally:
            rec.blocked = sorted(set(guard.blocked))
            rec.seconds = round(time.time() - started, 1)
            self.pages.append(rec)
            if role == "owner":
                # Keep the newest login cookies: the session's refresh token changes as pages renew it, and a later
                # page that offered the old one would be logged out.
                try:
                    ctx.storage_state(path=str(self.state))
                except Exception:
                    pass
            ctx.close()
        return found_links

    def unnamed_check(self, page, controls: list[dict]) -> None:
        """Ask Chromium's accessibility tree for the controls the script found no name for (no false alarms)."""
        missing = [c for c in controls if not c["name"] and c["role"] != "file"]
        if not missing:
            return
        try:
            cdp = page.context.new_cdp_session(page)
            doc = cdp.send("DOM.getDocument", {"depth": 0})
            for c in missing:
                q = cdp.send("DOM.querySelector", {"nodeId": doc["root"]["nodeId"], "selector": f'[data-lk="{c["lk"]}"]'})
                if not q.get("nodeId"):
                    continue
                ax = cdp.send("Accessibility.getPartialAXTree", {"nodeId": q["nodeId"], "fetchRelatives": False})
                nodes = ax.get("nodes") or []
                nm = ((nodes[0].get("name") or {}).get("value") or "").strip() if nodes else ""
                if nm:
                    c["name"] = nm
            cdp.detach()
        except Exception:
            pass

    def focus_walk(self, page, controls: list[dict]) -> dict[str, bool]:
        """Tab through the page; for each control reached, whether focus changes how it looks."""
        before: dict[str, str] = {}
        for c in controls:
            s = page.evaluate(FOCUS_STYLE_JS, c["lk"])
            if s:
                before[c["lk"]] = s["s"]
        result: dict[str, bool] = {}
        page.evaluate("() => { document.activeElement && document.activeElement.blur && document.activeElement.blur(); window.scrollTo(0, 0); }")
        first = None
        for _ in range(min(len(controls) + 25, 260)):
            page.keyboard.press("Tab")
            s = page.evaluate(FOCUS_STYLE_JS, None)
            if not s or not s.get("lk"):
                continue
            lk = s["lk"]
            if lk == first:
                break
            first = first or lk
            if lk in result:
                continue
            result[lk] = bool(s["outline"] or s["shadow"] or (lk in before and before[lk] != s["s"]))
        page.evaluate("() => { document.activeElement && document.activeElement.blur && document.activeElement.blur(); window.scrollTo(0, 0); }")
        return result

    def exercise_all(self, page, role, vp, path, controls, focus, guard, log, started) -> None:
        page_overflow = page.evaluate(OVERFLOW_JS)["overflow"]
        queue: list[tuple[dict, str, list[str]]] = [(c, "on load", []) for c in controls]
        done_keys: set[str] = set()
        focus_by_key = {c["key"]: focus.get(c["lk"]) for c in controls}
        dirty = False
        while queue:
            c, state, via = queue.pop(0)
            if c["key"] in done_keys:
                continue
            if len(done_keys) >= self.args.max_controls:
                break
            done_keys.add(c["key"])
            if c["scope"] == "chrome":
                ck = (role, vp, c["key"])
                if ck in self.chrome_done:
                    continue  # header/footer controls are the same on every page: counted once, under (site chrome)
            row = Row(role, vp, "(site chrome)" if c["scope"] == "chrome" else path, c["scope"], c["role"], c["name"], c["key"], c["tag"],
                      href=c.get("href"), rel=c.get("rel"), state=state, focus_visible=focus_by_key.get(c["key"]))
            if c["scope"] == "chrome" and time.time() - started > self.args.page_budget:
                row.reason = "page time budget used up"
                self.chrome_pending[(role, vp, c["key"])] = row
                continue
            if c["scope"] == "chrome":
                self.chrome_done.add((role, vp, c["key"]))
                self.chrome_pending.pop((role, vp, c["key"]), None)
            self.rows.append(row)
            if not c["name"] and c["role"] != "file":
                row.defects.append("no accessible name")
            if row.focus_visible is False:
                row.defects.append("focus not visible")
            if c["tag"] == "a" and c.get("target") == "_blank":
                rel = (c.get("rel") or "").split()
                if "noopener" not in rel or "noreferrer" not in rel:
                    row.defects.append("target=_blank without rel=noopener noreferrer")
            if time.time() - started > self.args.page_budget:
                row.reason = "page time budget used up"
                continue
            why = classify(c, role, guard, path)
            if why:
                row.status, row.reason = "skipped", why
                continue
            # Link to a page already verified in this role and viewport: don't navigate again.
            if c["tag"] == "a":
                absu = c["abs"] or ""
                tgt = target_of(absu)
                same_page = path_of(absu) == path_of(page.url) and "#" in absu
                if not same_page and (role, vp, tgt) in self.verified_targets:
                    row.status, row.reason = "skipped", f"same target {tgt} already verified ({self.verified_targets[(role, vp, tgt)]})"
                    continue
                # One more page of a template already clicked through (a make or model in the car guide): load it
                # with a plain GET instead of a click, so a long list of such links fits the time budget.
                tpl = template_of(path_of(absu))
                if not same_page and tpl != path_of(absu) and (role, vp, "tpl:" + tpl) in self.verified_targets:
                    row.exercised = True
                    try:
                        r = page.context.request.get(absu, timeout=30000)
                        # Only what the page shows: every page's script payload carries the not-found text.
                        body = re.sub(r"<script\b.*?</script>", "", r.text(), flags=re.S | re.I)
                        bad = re.search(r"This page could not be found|Application error|Unhandled Runtime Error", body)
                        row.status = "passed" if r.ok and not bad else "failed"
                        row.actual = f"GET {r.status}" + (f" ({bad.group(0)})" if bad else "") + f" (template {tpl} clicked through earlier)"
                    except Exception as e:
                        row.status, row.actual = "failed", f"GET error: {str(e).splitlines()[0][:120]}"
                    self.verified_targets[(role, vp, tgt)] = path
                    continue
            if dirty:
                self.goto(page, path)
                dirty = False
            # Find it again (the page may have changed since the scan); if it's gone, start the page over and redo
            # the clicks that revealed it.
            fresh = page.evaluate(INVENTORY_JS)
            match = next((x for x in fresh if x["key"] == c["key"]), None)
            if not match:
                self.goto(page, path)
                for k in via:
                    step = next((x for x in page.evaluate(INVENTORY_JS) if x["key"] == k), None)
                    if step:
                        self.activate(page, step["lk"])
                        page.wait_for_timeout(600)
                fresh = page.evaluate(INVENTORY_JS)
                match = next((x for x in fresh if x["key"] == c["key"]), None)
            if not match:
                row.status, row.reason = "untested", f"not found again ({state})"
                continue
            n_log, n_block = len(log), len(guard.blocked)
            try:
                result = self.exercise(page, match, row)
            except Exception as e:
                result = ("failed", f"error: {str(e).splitlines()[0][:160]}", True)
            status, actual, navigated = result
            row.exercised = True
            row.status, row.actual = status, actual
            new_blocks = guard.blocked[n_block:]
            if new_blocks:
                row.status = "blocked"
                row.reason = "blocked (would write/spend): " + ", ".join(sorted(set(new_blocks)))
                navigated = True  # reload: the page is waiting on a request that never came back
            row.console_errors = [x for x in log[n_log:]]
            if row.console_errors and not new_blocks:
                row.defects.append("console error")
                if row.status == "passed":
                    row.status = "failed"
            try:
                ov = page.evaluate(OVERFLOW_JS)
                row.overflow = ov["overflow"]
                if ov["overflow"] and not page_overflow and not navigated:
                    row.defects.append("horizontal overflow after action: " + "; ".join(ov["culprits"][:2]))
                    if row.status == "passed":
                        row.status = "failed"
            except Exception:
                pass
            if c["tag"] == "a" and row.status == "passed" and navigated:
                self.verified_targets[(role, vp, target_of(c["abs"] or ""))] = path
                self.verified_targets[(role, vp, "tpl:" + template_of(path_of(c["abs"] or "")))] = path
            if navigated:
                dirty = True
                continue
            # New controls this action revealed (opened disclosures, menus): queue them.
            try:
                after = page.evaluate(INVENTORY_JS)
            except Exception:
                after = []
            known = done_keys | {q[0]["key"] for q in queue}
            fresh_ones = [x for x in after if x["key"] not in known]
            for x in fresh_ones[self.args.reveal_cap:]:
                if x["scope"] == "chrome":
                    continue
                skipped = Row(role, vp, path, x["scope"], x["role"], x["name"], x["key"], x["tag"], href=x.get("href"), rel=x.get("rel"),
                              state=f"revealed by '{c['name'][:40]}'", status="untested", reason=f"more than {self.args.reveal_cap} controls revealed at once")
                self.rows.append(skipped)
                done_keys.add(x["key"])
                known.add(x["key"])
            for x in fresh_ones[: self.args.reveal_cap]:
                if x["key"] not in known:
                    queue.insert(0, (x, f"revealed by '{c['name'][:40]}'", via + [c["key"]]))
                    known.add(x["key"])

    # ---- one control -------------------------------------------------------------------------------------------------
    def activate(self, page, lk: str, timeout: int = 5000) -> None:
        """Click it; if a mouse can't reach it (a skip link that shows only on focus), focus it and press Enter."""
        loc = page.locator(f'[data-lk="{lk}"]')
        try:
            loc.click(timeout=timeout)
        except Exception:
            loc.focus(timeout=2000)
            page.keyboard.press("Enter")

    def exercise(self, page, c: dict, row: Row) -> tuple[str, str, bool]:
        loc = page.locator(f'[data-lk="{c["lk"]}"]')
        before = page.evaluate(FINGERPRINT_JS)
        tag, typ, role = c["tag"], c.get("type"), c["role"]
        if tag in ("input", "textarea") and typ not in ("checkbox", "radio", "range", "submit", "button", "reset", "image", "file"):
            row.expected = "accepts typed text"
            old = loc.input_value()
            sample = {"email": "test@example.com", "number": "12", "tel": "5555550100", "url": "https://example.com/",
                      "date": "2026-12-01", "month": "2026-12", "time": "12:00", "password": "not-a-password", "search": "camry"}.get(typ or "", "camry 2016")
            if c.get("inputmode") in ("numeric", "decimal"):
                sample = "12"
            if (c["name"] or "").lower().find("vin") >= 0:
                sample = "test"
            if (c["name"] or "").lower().find("zip") >= 0:
                sample = "08540"
            loc.fill(sample, timeout=4000)
            page.wait_for_timeout(250)
            got = loc.input_value()
            loc.fill(old, timeout=4000)
            page.wait_for_timeout(250)
            ok = got.lower() == sample.lower() or ((typ == "number" or c.get("inputmode") in ("numeric", "decimal")) and got != old)
            return ("passed" if ok else "failed", f"value became {got[:30]!r}", path_of(page.url) != path_of(before["url"]))
        if tag == "select":
            row.expected = "choosing another option changes the value"
            opts = loc.evaluate("s => [...s.options].filter(o => !o.disabled).map(o => o.value)")
            old = loc.input_value()
            other = next((o for o in opts if o != old), None)
            if other is None:
                return ("passed", "only one option", False)
            loc.select_option(other)
            page.wait_for_timeout(300)
            got = loc.input_value()
            try:
                loc.select_option(old)
            except Exception:
                pass
            page.wait_for_timeout(200)
            return ("passed" if got == other else "failed", f"value {old!r} -> {got!r} -> restored", path_of(page.url) != path_of(before["url"]))
        if role in ("checkbox", "radio", "switch") and tag == "input":
            row.expected = "toggles"
            was = loc.is_checked()

            def press() -> None:
                # Styled radios and check boxes often hide the input under their label: use the keyboard then.
                try:
                    loc.click(timeout=3000)
                except Exception:
                    loc.focus(timeout=2000)
                    page.keyboard.press("Space")

            press()
            page.wait_for_timeout(250)
            now = loc.is_checked()
            if role == "checkbox" and now != was:
                press()
                page.wait_for_timeout(200)
            ok = now != was or (role == "radio" and now)
            return ("passed" if ok else "failed", f"checked {was} -> {now}", path_of(page.url) != path_of(before["url"]))
        if role == "slider" and tag == "input":
            row.expected = "arrow keys move the value"
            old = loc.input_value()
            loc.focus()
            page.keyboard.press("ArrowRight")
            page.wait_for_timeout(200)
            got = loc.input_value()
            if got == old:
                page.keyboard.press("ArrowLeft")
                got = loc.input_value()
            return ("passed" if got != old else "failed", f"value {old} -> {got}", False)
        if tag == "summary":
            row.expected = "opens / closes its section"
            is_open = "s => !!(s.parentElement && s.parentElement.open)"
            was = loc.evaluate(is_open)
            self.activate(page, c["lk"], 4000)
            page.wait_for_timeout(300)
            now = loc.evaluate(is_open)
            if was and now != was:
                # It started open: open it again, so the controls inside stay reachable (and test it reopens).
                self.activate(page, c["lk"], 4000)
                page.wait_for_timeout(300)
                again = loc.evaluate(is_open)
                return ("passed" if again else "failed", f"open {was} -> {now} -> {again}", False)
            return ("passed" if now != was else "failed", f"open {was} -> {now}", False)
        if tag == "a" or role == "link":
            absu = c.get("abs") or ""
            tgt = path_of(absu)
            if "#" in absu and tgt == path_of(page.url):
                row.expected = "jumps to its section"
                frag = absu.split("#", 1)[1]
                self.activate(page, c["lk"], 4000)
                page.wait_for_timeout(1200)  # smooth scrolling
                ok = page.evaluate("(f) => { const t = f ? document.getElementById(decodeURIComponent(f)) : document.body; if (!t) return 'missing'; const r = t.getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0 ? 'ok' : 'off-screen top=' + Math.round(r.top) + ' bottom=' + Math.round(r.bottom); }", frag)
                return ("passed" if ok == "ok" else "failed", f"#{frag}: {ok}", False)
            row.expected = f"opens {tgt}"
            self.activate(page, c["lk"])
            end = time.time() + 20
            while time.time() < end and path_of(page.url) != tgt:
                page.wait_for_timeout(250)
            try:
                page.wait_for_load_state("load", timeout=10000)
            except Exception:
                pass
            page.wait_for_timeout(400)
            landed = path_of(page.url)
            err = page.evaluate("() => { const t = document.body ? document.body.innerText : ''; return /Application error|Unhandled Runtime Error|This page could not be found|^404$/m.test(t.slice(0, 3000)) ? t.slice(0, 120) : ''; }")
            if landed != tgt:
                return ("failed", f"landed on {landed}", True)
            if err:
                return ("failed", f"error page: {err[:80]!r}", True)
            return ("passed", f"opened {landed}", True)
        # Buttons and custom controls.
        row.expected = "visible change (content, state, focus or navigation)"
        try:
            loc.scroll_into_view_if_needed(timeout=3000)
        except Exception:
            pass
        self.activate(page, c["lk"])
        page.wait_for_timeout(900)
        try:
            page.wait_for_load_state("networkidle", timeout=3000)
        except Exception:
            pass
        after = page.evaluate(FINGERPRINT_JS)
        fakes = page.evaluate("() => window.__ledger || {}")
        navigated = path_of(after["url"]) != path_of(before["url"])
        changes = [k for k in ("url", "text", "nodes", "opened", "dialogs", "exp", "focus", "vals") if before[k] != after[k]]
        if any(fakes.get(k) for k in ("print", "share", "open", "clip")):
            changes.append("faked " + ",".join(k for k in ("print", "share", "open", "clip") if fakes.get(k)))
        if changes:
            return ("passed", "changed: " + ", ".join(changes), navigated)
        invalid = loc.evaluate("b => { const f = b.form || b.closest('form'); return f ? !f.checkValidity() : false; }") if c["inForm"] else False
        if invalid:
            return ("passed", "form's own validation stopped an empty submit", False)
        return ("no-effect", "no visible change after the click", False)


# ---- report ------------------------------------------------------------------------------------------------------------
def summarize(rows: list[Row], pages: list[PageRec], base: str, elapsed: float) -> str:
    lines = ["# Click-coverage ledger", "", f"Base: {base} · run {time.strftime('%Y-%m-%d %H:%M UTC', time.gmtime())} · {elapsed / 60:.1f} min · Chromium (simulated viewports, not physical devices)", ""]
    lines += ["Statuses: **passed** (exercised and the expected change happened), **failed**, **blocked** (the guard stopped a write/spend request it made), "
              "**no-effect** (clicked, nothing visible changed), **skipped** (with reason), **untested** (not reached). "
              "Header and footer controls are counted once per role and viewport under *(site chrome)*.", ""]
    for role in ("guest", "owner"):
        rr = [r for r in rows if r.role == role]
        if not rr:
            continue
        lines += [f"## {role.capitalize()}", "", "| Page | Viewport | Discovered | Exercised | Passed | Failed | Blocked | No effect | Skipped | Untested | Defects |", "|---|---|---|---|---|---|---|---|---|---|---|"]
        groups: dict[tuple[str, str], list[Row]] = defaultdict(list)
        for r in rr:
            groups[(r.page, r.viewport)].append(r)
        tot = Counter()
        for (pg, vp), g in sorted(groups.items()):
            st = Counter(r.status for r in g)
            d = sum(1 for r in g if r.defects)
            ex = sum(1 for r in g if r.exercised)
            tot.update({"disc": len(g), "ex": ex, "def": d, **st})
            lines.append(f"| {pg} | {vp} | {len(g)} | {ex} | {st['passed']} | {st['failed']} | {st['blocked']} | {st['no-effect']} | {st['skipped']} | {st['untested']} | {d} |")
        lines.append(f"| **Total** | | **{tot['disc']}** | **{tot['ex']}** | **{tot['passed']}** | **{tot['failed']}** | **{tot['blocked']}** | **{tot['no-effect']}** | **{tot['skipped']}** | **{tot['untested']}** | **{tot['def']}** |")
        lines.append("")
    lines += ["## Pages", "", "| Role | Viewport | Page | HTTP | Load console errors | Overflow at load | Blocked requests | Note | s |", "|---|---|---|---|---|---|---|---|---|"]
    for p in pages:
        ov = p.overflow or {}
        ovs = f"yes ({ov.get('width')}>{ov.get('viewport')}): {'; '.join(ov.get('culprits', [])[:2])}" if ov.get("overflow") else "no"
        lines.append(f"| {p.role} | {p.viewport} | {p.page} | {p.status} | {len(p.load_console_errors)} | {ovs} | {', '.join(p.blocked) or '-'} | {p.note or '-'} | {p.seconds} |")
    lines.append("")
    defects = [r for r in rows if r.defects or r.status == "failed"]
    lines += ["## Defects and failures", ""]
    if not defects:
        lines.append("None.")
    for r in defects:
        lines.append(f"- [{r.role}/{r.viewport}] {r.page} · {r.control_role} **{r.name or '(no name)'}** ({r.state}): {r.status}; {'; '.join(r.defects) or r.actual}"
                     + (f" · console: {r.console_errors[0][:160]}" if r.console_errors else ""))
    load_errs = [p for p in pages if p.load_console_errors]
    if load_errs:
        lines += ["", "### Console errors on load", ""]
        for p in load_errs:
            for e in sorted(set(p.load_console_errors))[:4]:
                lines.append(f"- [{p.role}/{p.viewport}] {p.page}: {e[:220]}")
    lines += ["", "## Skip reasons", ""]
    for why, n in Counter(re.sub(r"\(.*?\)|/[\w\-/\[\]]+", "", r.reason).strip() for r in rows if r.status == "skipped").most_common():
        lines.append(f"- {n} × {why}")
    noeff = [r for r in rows if r.status == "no-effect"]
    if noeff:
        lines += ["", "## No visible effect (review by hand)", ""]
        for r in noeff:
            lines.append(f"- [{r.role}/{r.viewport}] {r.page} · {r.control_role} **{r.name or '(no name)'}** ({r.state})")
    return "\n".join(lines) + "\n"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base", required=True, help="the running app, e.g. http://localhost:3106")
    ap.add_argument("--role", choices=["guest", "owner", "both"], default="both")
    ap.add_argument("--viewport", choices=["desktop", "phone", "both"], default="both")
    ap.add_argument("--pages", nargs="*", help="only these paths (default: the seed pages plus pages their links reach)")
    ap.add_argument("--page-budget", type=float, default=240, help="seconds per page and viewport")
    ap.add_argument("--max-pages", type=int, default=24)
    ap.add_argument("--max-controls", type=int, default=400, help="per page and viewport, revealed ones included")
    ap.add_argument("--reveal-cap", type=int, default=60, help="controls exercised from one reveal (the rest are listed as untested)")
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--reuse-login", action="store_true", help="reuse the owner login saved by a run in the last 30 minutes")
    ap.add_argument("--out", default=str(OUT_DIR / "click-ledger"))
    ap.add_argument("--merge", nargs="+", metavar="JSON", help="combine ledgers from separate runs (e.g. one per role and viewport) into --out")
    args = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    base = args.base.rstrip("/")
    OUT_DIR.mkdir(exist_ok=True)
    out = Path(args.out)
    if args.merge:
        rows: list[Row] = []
        pages: list[PageRec] = []
        secs = 0
        # A later file replaces an earlier one's rows for the same role, viewport and page (a re-run of one page).
        by_row: dict[tuple, Row] = {}
        by_page: dict[tuple, PageRec] = {}
        for f in args.merge:
            d = json.loads(Path(f).read_text(encoding="utf-8"))
            redone = {(x["role"], x["viewport"], x["page"]) for x in d["pages"]}
            for k in [k for k in by_row if k[:3] in redone]:
                del by_row[k]
            for x in d["pages"]:
                by_page[(x["role"], x["viewport"], x["page"])] = PageRec(**x)
            for r in d["controls"]:
                k = (r["role"], r["viewport"], r["page"], r["key"], r["state"])
                if r["page"] == "(site chrome)" and k in by_row and (by_row[k].status != "untested" or r["status"] == "untested"):
                    continue  # header and footer: keep the first run's, unless only a later run reached them
                by_row[k] = Row(**r)
            secs += d.get("seconds", 0)
        rows, pages = list(by_row.values()), list(by_page.values())
        data = {"base": base, "generated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "seconds": secs, "merged": args.merge,
                "pages": [asdict(x) for x in pages], "controls": [asdict(r) for r in rows]}
        out.with_suffix(".json").write_text(json.dumps(data, indent=1), encoding="utf-8")
        out.with_suffix(".md").write_text(summarize(rows, pages, base, secs), encoding="utf-8")
        print(f"Wrote {out.with_suffix('.json')} and {out.with_suffix('.md')}")
        return 0

    from playwright.sync_api import sync_playwright

    roles = ["guest", "owner"] if args.role == "both" else [args.role]
    vps = ["desktop", "phone"] if args.viewport == "both" else [args.viewport]
    t0 = time.time()
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=not args.headed)
        crawler = Crawler(browser, base, args)
        for role in roles:
            if role == "owner" and args.reuse_login and state_file(args).exists() and time.time() - state_file(args).stat().st_mtime < 1800:
                print("Reusing the test owner's login from the last 30 minutes.")
            elif role == "owner":
                env = env_local()
                email, password, secret = env.get("E2E_OWNER_EMAIL"), env.get("E2E_OWNER_PASSWORD"), env.get("E2E_OWNER_TOTP_SECRET")
                if not (email and password and secret):
                    print("Owner pages skipped: E2E_OWNER_EMAIL / E2E_OWNER_PASSWORD / E2E_OWNER_TOTP_SECRET missing in .env.local")
                    continue
                # Log in before the guard exists (the login itself is two server actions), then keep the cookies.
                ctx = browser.new_context(viewport={"width": 1280, "height": 900})
                page = ctx.new_page()
                try:
                    log_in(page, base, email, password, secret)
                except SystemExit as e:
                    print(f"Owner login failed: {e}. Owner pages skipped.")
                    ctx.close()
                    continue
                ctx.storage_state(path=str(state_file(args)))
                ctx.close()
                print("Logged in as the test owner.")
            seeds = args.pages or (OWNER_SEEDS if role == "owner" else GUEST_SEEDS)
            for vp in vps:
                queue = list(dict.fromkeys(seeds))
                seen_templates: set[str] = set()
                done = 0
                while queue and done < args.max_pages:
                    path = queue.pop(0)
                    tpl = template_of(path)
                    if tpl in seen_templates or NEVER_OPEN.match(path):
                        continue
                    seen_templates.add(tpl)
                    print(f"[{role}/{vp}] {path} ...", flush=True)
                    links = crawler.crawl(role, vp, path)
                    done += 1
                    if not args.pages:
                        for l in links:
                            if template_of(l) not in seen_templates and l not in queue and not NEVER_OPEN.match(l):
                                queue.append(l)
                    r = [x for x in crawler.rows if x.role == role and x.viewport == vp and x.page == path]
                    st = Counter(x.status for x in r)
                    print(f"    {len(r)} controls: " + ", ".join(f"{k} {v}" for k, v in st.most_common()), flush=True)
        browser.close()
    crawler.rows += list(crawler.chrome_pending.values())
    elapsed = time.time() - t0
    data = {"base": base, "generated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "seconds": round(elapsed),
            "pages": [asdict(p) for p in crawler.pages], "controls": [asdict(r) for r in crawler.rows]}
    out.with_suffix(".json").write_text(json.dumps(data, indent=1), encoding="utf-8")
    out.with_suffix(".md").write_text(summarize(crawler.rows, crawler.pages, base, elapsed), encoding="utf-8")
    print(f"\nWrote {out.with_suffix('.json')} and {out.with_suffix('.md')}")
    bad = sum(1 for r in crawler.rows if r.status == "failed")
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
