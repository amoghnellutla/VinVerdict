"""Probe nationwide used-car search for the Deal finder: ONE call per run (uses quota).

Without --confirm it prints the request (key redacted) and spends nothing. The raw answer is saved to .tmp/ so
the Deal finder can be built and tested on it offline.

Usage (from the repo root):
  .venv\\Scripts\\python -I tools/probe_deal.py mc --confirm                 # MarketCheck, used, nationwide (no ZIP)
  .venv\\Scripts\\python -I tools/probe_deal.py ad --confirm                 # Auto.dev listings, nationwide (no ZIP)
  ... --param fuel_type=Hybrid --param start=50                            # extra filters / next page
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _probe_common import ROOT, get_json, redact, save_raw  # noqa: E402
from dotenv import load_dotenv  # noqa: E402


def key(name: str) -> str:
    load_dotenv(ROOT / ".env")
    load_dotenv(ROOT / ".env.local", override=True)
    v = os.getenv(name, "").strip()
    if not v:
        raise SystemExit(f"{name} is not set in .env / .env.local")
    return v


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("source", choices=["mc", "ad"])
    ap.add_argument("--make", default="toyota")
    ap.add_argument("--model", default="camry")
    ap.add_argument("--years", default="2022,2023,2024")
    ap.add_argument("--param", action="append", default=[], metavar="KEY=VALUE")
    ap.add_argument("--confirm", action="store_true")
    a = ap.parse_args()

    if a.source == "mc":
        k = key("MARKETCHECK_API_KEY")
        url = "https://api.marketcheck.com/v2/search/car/active"
        params = {"api_key": k, "make": a.make, "model": a.model, "year": a.years, "car_type": "used", "rows": "50"}
        headers = {}
    else:
        k = key("AUTODEV_API_KEY")
        url = "https://api.auto.dev/listings"
        params = {"vehicle.make": a.make.title(), "vehicle.model": a.model.title(), "vehicle.year": a.years.split(",")[1] if "," in a.years else a.years}
        headers = {"Authorization": f"Bearer {k}"}
    for kv in a.param:
        kk, _, vv = kv.partition("=")
        params[kk] = vv
    shown = {kk: ("***" if vv == k else vv) for kk, vv in params.items()}
    print(f"GET {url} {shown}")
    if not a.confirm:
        print("Dry run: nothing sent. Add --confirm to spend 1 call.")
        return 0
    status, body = get_json(url, params=params, headers=headers)
    path = save_raw(f"deal_{a.source}", body)
    print(f"HTTP {status}; saved {path.name}")
    if not isinstance(body, dict):
        print(redact(str(body)[:500], k))
        return 0
    if a.source == "mc":
        rows = body.get("listings") or []
        print("num_found:", body.get("num_found"), "| returned:", len(rows))
        for x in rows[:4]:
            b = x.get("build") or {}
            dealer = x.get("dealer") or {}
            print(" ", x.get("heading"), "|", x.get("price"), "|", x.get("miles"), "mi |", x.get("exterior_color"), "|", dealer.get("city"), dealer.get("state"),
                  "| fuel:", b.get("fuel_type"), "| powertrain:", b.get("powertrain_type"), "| clean title:", x.get("carfax_clean_title"), "| url:", (x.get("vdp_url") or "")[:70])
        if body.get("message") or body.get("error"):
            print("message:", redact(str(body.get("message") or body.get("error"))[:300], k))
    else:
        rows = body.get("data") or body.get("records") or body.get("listings") or []
        print("keys:", list(body.keys())[:10], "| returned:", len(rows))
        for x in rows[:4]:
            v = x.get("vehicle") or {}
            r = x.get("retailListing") or {}
            loc = x.get("location") or {}
            print(" ", v.get("year"), v.get("make"), v.get("model"), v.get("trim"), "|", r.get("price"), "|", r.get("miles"), "|", v.get("exteriorColor"), "|", r.get("city"), r.get("state"), "| fuel:", v.get("fuel"), "| url:", str(r.get("vdp") or "")[:70])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
