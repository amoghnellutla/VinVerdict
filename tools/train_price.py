"""VinVerdict price truth (plan step 5): trains the price model on the owner's market table, weekly.

What it does, in order:
  1. Asks VinVerdict for the training rows (op train_rows): the owner's clean-labelled Camry Hybrid and Accord Hybrid
     listings of the last 180 days, one row per car, bait cut, already encoded with the site's own features
     (src/lib/value/gbm/features.ts), so training and the site can never disagree about what a feature means.
  2. Splits the cars by a hash of their VIN (else their listing): the same car always lands in the same set, week after
     week, so a model is only ever tested on cars it never learned from: 50% learn, 10% stop early, 20% calibrate the
     range, 20% test.
  3. Trains LightGBM on the log of the asking price, with two rules it can't break: more miles never raise the price,
     a newer model year never lowers it.
  4. Range: split conformal. The 90% quantile of its errors on the calibration cars, so "9 in 10" is measured, then
     checked on the test cars (the hit rate is stored and shown).
  5. Compares on the test cars with what the site uses today: the ridge model (straight lines on log price) and the
     generation's typical price (the middle of its clean listings at similar year and miles). And with the current
     model, on test cars first seen after it was trained (so it never saw them either).
  6. Keeps the new model (op model_put) only if it beats all of them; otherwise says why and keeps the current one.

Free: everything runs on this PC; nothing is paid. The key is read from the collector's config and never printed.

Usage (from the VinVerdict folder; needs python -m pip install lightgbm numpy):
  python tools/train_price.py              train, compare, keep the new model if it's better
  python tools/train_price.py --dry-run    train and compare, keep nothing
  python tools/train_price.py --fixture    write the parity fixture for the TypeScript tests (synthetic data, no network)
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
FIXTURE = ROOT / "src" / "lib" / "value" / "gbm" / "fixtures" / "parity.json"
MIN_CARS = 150  # fewer clean cars than this: no model (the generation price stays)
SEED = 7


def bucket(car_id: str) -> float:
    """Where a car falls in [0, 1): fixed by its VIN or listing, so its set never changes between weeks."""
    return int(hashlib.sha256(car_id.encode()).hexdigest()[:12], 16) / float(16**12)


def matrix(rows: list[dict]) -> np.ndarray:
    return np.array([[np.nan if v is None else float(v) for v in r["x"]] for r in rows], dtype=np.float64)


# --- the model as plain numbers (src/lib/value/gbm/model.ts reads exactly this) ---------------------------------------

MISSING = {"None": 0, "Zero": 1, "NaN": 2}


def compact_tree(tree: dict) -> dict:
    t = {k: [] for k in ("f", "t", "l", "r", "d", "m", "c", "v", "lc")}

    def walk(node: dict) -> int:
        if "split_index" not in node:
            t["v"].append(float(node["leaf_value"]))
            t["lc"].append(int(node.get("leaf_count", 0)))
            return ~(len(t["v"]) - 1)
        if node.get("decision_type", "<=") != "<=":
            raise ValueError("only numerical splits are supported")
        i = len(t["f"])
        t["f"].append(int(node["split_feature"]))
        t["t"].append(float(node["threshold"]))
        t["d"].append(1 if node["default_left"] else 0)
        t["m"].append(MISSING[node["missing_type"]])
        t["c"].append(int(node["internal_count"]))
        t["l"].append(0)
        t["r"].append(0)
        t["l"][i] = walk(node["left_child"])
        t["r"][i] = walk(node["right_child"])
        return i

    walk(tree["tree_structure"])
    return t


def go_left(t: dict, i: int, x: float) -> bool:
    if math.isnan(x) and t["m"][i] != 2:
        x = 0.0
    if (t["m"][i] == 1 and abs(x) <= 1e-35) or (t["m"][i] == 2 and math.isnan(x)):
        return t["d"][i] == 1
    return x <= t["t"][i]


def predict_compact(model: dict, x: np.ndarray) -> float:
    s = 0.0
    for t in model["trees"]:
        if not t["f"]:
            s += t["v"][0]
            continue
        i = 0
        while True:
            n = t["l"][i] if go_left(t, i, x[t["f"][i]]) else t["r"][i]
            if n < 0:
                s += t["v"][~n]
                break
            i = n
    return s


# --- training ----------------------------------------------------------------------------------------------------------

def fit(X: np.ndarray, y: np.ndarray, Xv: np.ndarray, yv: np.ndarray, monotone: list[int]):
    import lightgbm as lgb

    params = {
        "objective": "regression", "learning_rate": 0.05, "num_leaves": 15, "max_depth": 6,
        "min_data_in_leaf": max(8, len(y) // 60), "lambda_l2": 1.0, "monotone_constraints": monotone,
        "monotone_constraints_method": "advanced", "deterministic": True, "num_threads": 1, "seed": SEED,
        "verbose": -1, "feature_pre_filter": False,
    }
    probe = lgb.train(params, lgb.Dataset(X, y), num_boost_round=1500, valid_sets=[lgb.Dataset(Xv, yv)],
                      callbacks=[lgb.early_stopping(60, verbose=False)])
    rounds = max(20, probe.best_iteration or 200)
    # The chosen number of trees, learned again from the learning and early-stop cars together.
    return lgb.train(params, lgb.Dataset(np.vstack([X, Xv]), np.concatenate([y, yv])), num_boost_round=rounds)


def conformal_q(residuals: np.ndarray, level: float = 0.9) -> float:
    r = np.sort(np.abs(residuals))
    k = math.ceil((len(r) + 1) * level)
    return float(r[min(k, len(r)) - 1])


def mdape(pred: np.ndarray, price: np.ndarray) -> float:
    return float(np.median(np.abs(pred / price - 1)) * 100)


def ridge_baseline(train: list[dict], test: list[dict], feats: list[str]) -> np.ndarray:
    """Straight lines on log price (what the site's ridge model does): unknowns as 0, the intercept unshrunk."""
    def design(rows):
        X = np.nan_to_num(matrix(rows), nan=0.0)
        X[:, feats.index("miles_k")] /= 10.0
        return np.hstack([np.ones((len(rows), 1)), X])
    A, y = design(train), np.log([r["price"] for r in train])
    reg = np.eye(A.shape[1]); reg[0, 0] = 0
    beta = np.linalg.solve(A.T @ A + reg, A.T @ y)
    return np.exp(design(test) @ beta)


def gen_baseline(train: list[dict], test: list[dict], feats: list[str]) -> np.ndarray:
    """The generation's typical asking price at similar year and miles (lib/searches/generation-price), else NaN."""
    mi = feats.index("miles_k")
    out = []
    for c in test:
        same = [r for r in train if r["gen"] == c["gen"]]
        got = math.nan
        for span in (1, 2, None):
            pool = [r for r in same if span is None or abs(r["year"] - c["year"]) <= span]
            if c["x"][mi] is None:
                near = pool
            else:
                near = []
                for w in (25, 40):
                    near = [r for r in pool if r["x"][mi] is not None and abs(r["x"][mi] - c["x"][mi]) <= w]
                    if len(near) >= 5:
                        break
            if len(near) >= 5:
                got = float(np.median([r["price"] for r in near]))
                break
        out.append(got)
    return np.array(out)


def train_model(data: dict, champion: dict | None, now: datetime) -> tuple[dict | None, str]:
    rows, feats, mono = data["rows"], data["features"], data["monotone"]
    if len(rows) < MIN_CARS:
        return None, f"Only {len(rows)} clean cars in the market table (needs {MIN_CARS}): the generation price stays."
    sets = {"learn": [], "stop": [], "cal": [], "test": []}
    for r in rows:
        b = bucket(r["id"])
        sets["learn" if b < 0.5 else "stop" if b < 0.6 else "cal" if b < 0.8 else "test"].append(r)
    y = {k: np.log([r["price"] for r in v]) for k, v in sets.items()}
    X = {k: matrix(v) for k, v in sets.items()}
    booster = fit(X["learn"], y["learn"], X["stop"], y["stop"], mono)
    q90 = conformal_q(y["cal"] - booster.predict(X["cal"]))
    pt = booster.predict(X["test"])
    price = np.exp(y["test"])
    err = mdape(np.exp(pt), price)
    hit = float(np.mean(np.abs(y["test"] - pt) <= q90))
    learnt = sets["learn"] + sets["stop"]
    ridge = ridge_baseline(learnt, sets["test"], feats)
    gen = gen_baseline(learnt, sets["test"], feats)
    ridge_pct = mdape(ridge, price)
    has_gen = ~np.isnan(gen)
    gen_pct = mdape(gen[has_gen], price[has_gen]) if has_gen.sum() >= 10 else None
    mine_on_gen = mdape(np.exp(pt[has_gen]), price[has_gen]) if has_gen.sum() >= 10 else None

    dump = booster.dump_model()
    model = {
        "v": 1, "features": feats, "featuresVersion": data["featuresVersion"], "trainedAt": now.isoformat().replace("+00:00", "Z"),
        "trees": [compact_tree(t) for t in dump["tree_info"]], "q90": round(q90, 6),
        "metrics": {"train": len(learnt), "cal": len(sets["cal"]), "test": len(sets["test"]), "errorPct": round(err, 2),
                    "ridgePct": round(ridge_pct, 2), "genPct": None if gen_pct is None else round(gen_pct, 2), "hit": round(hit, 3)},
        "coverage": coverage(learnt, feats),
    }
    # The compact copy must price every test car exactly as LightGBM did (what the site will run).
    for xi, p in zip(X["test"], pt):
        if abs(predict_compact(model, xi) - p) > 1e-6:
            return None, "The exported model doesn't match LightGBM's own predictions: not kept."

    said = f"error {err:.1f}% (ridge {ridge_pct:.1f}%" + (f", generation price {gen_pct:.1f}% on {int(has_gen.sum())} cars it could price, this model {mine_on_gen:.1f}% on those" if gen_pct is not None else "") + f"), {hit * 100:.0f}% of {len(price)} test cars inside the range"
    if err >= ridge_pct:
        return None, f"Not better than the ridge model: {said}."
    if gen_pct is not None and mine_on_gen is not None and mine_on_gen >= gen_pct:
        return None, f"Not better than the generation price: {said}."
    if hit < 0.8:
        return None, f"The range held too few test cars: {said}."
    if champion:
        since = champion["trainedAt"]
        fresh = [i for i, r in enumerate(sets["test"]) if r["seen"] > since]
        if len(fresh) >= 30:
            old = np.exp([predict_compact(champion, X["test"][i]) for i in fresh])
            old_pct, new_pct = mdape(old, price[fresh]), mdape(np.exp(pt[fresh]), price[fresh])
            if new_pct > old_pct:
                return None, f"The current model does better on {len(fresh)} new test cars ({old_pct:.2f}% vs {new_pct:.2f}% for the new one): kept it. New one: {said}."
            said += f"; on {len(fresh)} cars new since the current model, {new_pct:.2f}% vs its {old_pct:.2f}%"
    return model, said


def coverage(rows: list[dict], feats: list[str]) -> dict:
    years: dict[str, int] = {}
    for r in rows:
        k = f"{r['fam']}:{r['year']}"
        years[k] = years.get(k, 0) + 1
    mi = feats.index("miles_k")
    miles = sorted(r["x"][mi] * 1000 for r in rows if r["x"][mi] is not None)
    at = lambda q: int(round(miles[min(len(miles) - 1, max(0, round((len(miles) - 1) * q)))])) if miles else 0
    return {"years": years, "miles": [at(0.05), at(0.95)]}


# --- the parity fixture (TypeScript tests: the site's tree walk and TreeSHAP against LightGBM's own numbers) ---------

def write_fixture() -> None:
    sys.path.insert(0, str(ROOT / "tools"))
    rng = np.random.default_rng(SEED)
    feats = ["year", "miles_k", "accord", "trim_le", "trim_se", "trim_xle", "trim_xse", "trim_ex", "trim_exl", "trim_touring",
             "trim_sport", "dealer", "region_ne", "region_mw", "region_w"]
    n = 900
    X = np.full((n, len(feats)), np.nan)
    X[:, 0] = rng.integers(2013, 2025, n)
    X[:, 1] = rng.uniform(5, 220, n)
    X[rng.random(n) < 0.1, 1] = np.nan
    X[:, 2] = rng.integers(0, 2, n)
    trim = rng.integers(-1, 8, n)
    for k in range(8):
        X[:, 3 + k] = np.where(trim == -1, np.nan, (trim == k).astype(float))
    X[:, 11] = np.where(rng.random(n) < 0.2, np.nan, rng.integers(0, 2, n))
    reg = rng.integers(-1, 4, n)
    for k in range(3):
        X[:, 12 + k] = np.where(reg == -1, np.nan, (reg == k).astype(float))
    miles = np.nan_to_num(X[:, 1], nan=100)
    y = 9.6 + 0.07 * (X[:, 0] - 2018) - 0.0035 * miles + 0.05 * np.nan_to_num(X[:, 5]) + rng.normal(0, 0.06, n)
    mono = [1, -1] + [0] * (len(feats) - 2)
    booster = fit(X[:700], y[:700], X[700:800], y[700:800], mono)
    model = {"v": 1, "features": feats, "featuresVersion": 1, "trainedAt": "2026-12-13T00:00:00Z",
             "trees": [compact_tree(t) for t in booster.dump_model()["tree_info"]], "q90": 0.1,
             "metrics": {"train": 800, "cal": 50, "test": 50, "errorPct": 5.0, "ridgePct": 6.0, "genPct": None, "hit": 0.9},
             "coverage": {"years": {}, "miles": [10000, 200000]}}
    cases = X[800:830]
    raw = booster.predict(cases, raw_score=True)
    contrib = booster.predict(cases, pred_contrib=True)
    FIXTURE.parent.mkdir(parents=True, exist_ok=True)
    FIXTURE.write_text(json.dumps({
        "model": model,
        "cases": [{"x": [None if math.isnan(v) else float(v) for v in c], "raw": float(r), "contrib": [float(v) for v in k]}
                  for c, r, k in zip(cases, raw, contrib)],
    }, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {FIXTURE.relative_to(ROOT)}: {len(model['trees'])} trees, {len(cases)} cases.")


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser(description="Train VinVerdict's price model (free, on this PC).")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--fixture", action="store_true")
    a = ap.parse_args()
    if a.fixture:
        write_fixture()
        return 0
    sys.path.insert(0, str(ROOT / "tools"))
    import auto_collect as ac

    cfg = ac.load(ac.on_disk(ac.CONFIG), None) or ac.load(ac.CONFIG, None)
    if not cfg or not cfg.get("key"):
        print("No collector key on this PC: run python tools/auto_collect.py --setup first.")
        return 2
    started = time.time()
    data = ac.api(cfg, {"op": "train_rows"}, timeout=120)
    if "error" in data:
        print(f"Couldn't get the training rows: {data['error']}")
        return 3
    cur = ac.api(cfg, {"op": "model"})
    champion = cur.get("model") if "error" not in cur else None
    model, said = train_model(data, champion, datetime.now(timezone.utc))
    print(f"{len(data['rows'])} clean cars (of {data.get('read', '?')} market rows). {said}")
    if model and not a.dry_run:
        r = ac.api(cfg, {"op": "model_put", "model": model}, timeout=120)
        print("Kept: the site prices cars with it now." if "kept" in r else f"Not kept: {r.get('error')}")
        if "kept" not in r:
            return 4
    print(f"Took {time.time() - started:.0f} s.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
