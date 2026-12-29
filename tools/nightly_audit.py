"""
The PC's side of the nationwide search's night check (src/lib/profile/audit-run.ts does the checking). Once a day, at the
end of a search run, VinVerdict is asked to go over its own earlier answers; this file carries what one request leaves for
the next, and one night for the next, and says nothing by itself about any car. It asks VinVerdict only: no site is
opened from here, nothing is bought, and no note is sent.

Two files beside the collector's state. guard.json is the pause: small, and read for every request, so a pause still holds
after the request, the run and the day that found it. nightly.json is the night's memory (what was recommended, what was
bad news, where an unfinished night got to, pages kept for the next one). A pause that can't be read is sent as one that
can't be read, and VinVerdict takes that as paused. Neither file exists until the nationwide search has had its first night.
"""
from __future__ import annotations

import json
import time
from pathlib import Path

EVERY = 20 * 3600
# Requests a run at most. Each goes over as many cars as fit in VinVerdict's minute; the rest waits for the next run.
ASKS = 8
STEP_HOURS = 36
PAGES_KEPT = 24
PAGE_HOURS = 47
OPENS_A_RUN = 3
UNREADABLE = "unreadable"
NO_ID = "0" * 16  # the id VinVerdict gives a pause it can't read (src/lib/profile/guard.ts `cleanGuard`)


def iso(at: float) -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(at))


class Night:
    """`save(path, data)`: the collector's own way of writing a file whole or not at all."""

    def __init__(self, home: Path, save):
        self.guard_file, self.file, self._save = home / "guard.json", home / "nightly.json", save

    def _read(self, path: Path):
        """What's in a file; None when there isn't one; UNREADABLE when there is and it says nothing."""
        try:
            got = json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return None
        except (OSError, ValueError):
            return UNREADABLE
        return got if isinstance(got, dict) else UNREADABLE

    def _memory(self) -> dict:
        got = self._read(self.file)
        return got if isinstance(got, dict) else {}

    # ---- what goes with the collector's other requests ----

    def carry(self) -> dict:
        """The pause, and the readers not to be trusted, for every request. Nothing before the first night."""
        g = self._read(self.guard_file)
        if isinstance(g, dict) and "guard" in g:
            return {"guard": g["guard"], **{k: g[k] for k in ("lifted", "quarantine") if g.get(k)}}
        # There was a night, and its answer about the pause is lost: that isn't "no pause".
        return {"guard": UNREADABLE} if g is not None or self.file.exists() else {}

    def for_report(self) -> dict:
        """The last night's check and the pause, for the run report VinVerdict stores (its board reads them there)."""
        c = self.carry()
        if not c:
            return {}
        audit = self._memory().get("audit")
        return {"guard": c["guard"], **({"audit": audit} if isinstance(audit, dict) else {})}

    # ---- pages opened for it ----

    def wanted(self, taken: set, site_ok, key, n: int = OPENS_A_RUN) -> list[dict]:
        """The next listings the check wants opened again. `site_ok`: not a site that refused the browser; `taken`: `key`s already on this run's list."""
        out = []
        for x in self._memory().get("open") or []:
            if len(out) >= n:
                break
            if isinstance(x, dict) and isinstance(x.get("url"), str) and x["url"].startswith("https://") and key(x["url"]) not in taken and site_ok(x["url"]):
                out.append({"url": x["url"], "expect": x.get("expect") if isinstance(x.get("expect"), dict) else {}})
        return out

    def keep_pages(self, checks: list[dict], key, now: float) -> None:
        """Keeps what listings opened again really showed until the next night. Never raises."""
        try:
            m = self._memory()
            if not m:
                return
            read = [{**c, "at": iso(now)} for c in checks if isinstance(c, dict) and isinstance(c.get("url"), str)]
            asked = {key(c["url"]) for c in read}
            old = [p for p in m.get("pages") or [] if isinstance(p, dict) and str(p.get("at")) >= iso(now - PAGE_HOURS * 3600) and key(str(p.get("url"))) not in asked]
            # One the site refused shows nothing: it isn't asked for again tonight, and isn't kept.
            m["pages"] = ([p for p in read if not p.get("error")] + old)[:PAGES_KEPT]
            m["open"] = [x for x in m.get("open") or [] if isinstance(x, dict) and key(str(x.get("url"))) not in asked]
            self._save(self.file, m)
        except Exception as e:
            print("Night check: the pages opened for it weren't kept:", str(e)[:120])

    # ---- the night itself ----

    def due(self, now: float) -> bool:
        m = self._memory()
        return bool(m.get("step")) or now - float(m.get("at") or 0) >= EVERY

    def run(self, ask, now: float) -> bool:
        """
        Asks VinVerdict for the night's check, once a day, going on from where an earlier run stopped. `ask(body)`: the
        request and its answer. True when the check ended or the pause changed, so the run report should say so now.
        Never raises: a night that can't be done is done at the next run, and nothing is called checked.
        """
        try:
            if not self.due(now):
                return False
            return self._night(ask, now)
        except Exception as e:
            print("Night check: not done this run:", str(e)[:120])
            return False

    def _night(self, ask, now: float) -> bool:
        m = self._memory()
        step = m.get("step") if now - float(m.get("begun") or 0) < STEP_HOURS * 3600 else None
        if not step:
            m["begun"] = now
        changed = False
        for _ in range(ASKS):
            held = self._read(self.guard_file)
            settled = held.get("settled") if isinstance(held, dict) else []
            got = ask({"op": "audit", **self.carry(), "settled": settled or [], "memo": m.get("memo"), "days": m.get("days"), "pages": m.get("pages") or [], **({"step": step} if step else {})})
            if not isinstance(got, dict) or got.get("error"):
                why = str((got or {}).get("error") if isinstance(got, dict) else "its answer wasn't understood")
                if why != "Unknown request.":  # an older VinVerdict has no night check
                    print("Night check: not finished:", why[:160])
                break
            if got.get("off"):
                return changed
            if "guard" not in got:
                print("Night check: not finished: its answer wasn't understood")
                break
            changed = self._keep_guard(held, got) or changed
            if got.get("done") is True and isinstance(got.get("audit"), dict):
                self._save(self.file, {"at": now, "memo": got.get("memo"), "days": got.get("days"), "audit": got["audit"], "open": got.get("open") or [], "pages": m.get("pages") or []})
                self._say(got["audit"], got["guard"])
                return True
            if got.get("more") is not True or not isinstance(got.get("step"), dict):
                print("Night check: not finished: its answer wasn't understood")
                break
            step = m["step"] = got["step"]
            self._save(self.file, m)
        else:
            print("Night check: not finished yet: it goes on at the next run")
        return changed

    def _keep_guard(self, held, got: dict) -> bool:
        """The pause as VinVerdict now has it, on disk before anything else. True when it isn't the one from before."""
        before = held if isinstance(held, dict) else {"guard": UNREADABLE} if held or self.file.exists() else {}
        id_of = lambda g: g.get("id") if isinstance(g, dict) else NO_ID if g else None  # noqa: E731
        was, now = before.get("guard"), got["guard"]
        # The site still has the old pause in its stored reports until the next one: which one ended is said with each request.
        lifted = None if now else id_of(was) or before.get("lifted")
        self._save(self.guard_file, {"guard": now, "settled": got.get("settled") or [], "lifted": lifted, "quarantine": got.get("quarantine", before.get("quarantine")) or []})
        if id_of(was) == id_of(now):
            return False
        print("Night check: " + ("the nationwide search is PAUSED: " + "; ".join(str(t.get("text"))[:160] for t in now.get("trips") or [] if isinstance(t, dict)) if isinstance(now, dict) else "the pause is over"))
        return True

    @staticmethod
    def _say(audit: dict, guard) -> None:
        t = (audit.get("counts") or {}).get("tallies") or {}
        n = lambda k: sum(int(x.get(k) or 0) for x in t.values() if isinstance(x, dict))  # noqa: E731
        print(f"Night check: {n('planned')} looked at, {n('checked')} checked, {n('unaudited')} unaudited, {n('wrong')} wrong{', PAUSED' if guard else ''}. It's on your Auto search page.")
