/** A long list read again asks the database for what changed, and is the very list a plain read gives. A made-up database that counts what it sends. */
import { beforeEach, describe, expect, it } from "vitest";
import { collectorFound, PAGE, readAgain, readAll, THIN } from "./read-all";

type Row = { id: number; url: string; price: number; car: object; vin: string | null; track: object | null; last_seen: string };
let table: Row[] = [];
let sent = 0;
let asks: string[] = [];
let broken = false;
/** The functions the database has, with PostgREST's `select` and `in` over what they give. */
const KEY = { good: "a" };
const db = {
  rpc(fn: string, a: Record<string, unknown>) {
    let cols: string[] | null = null, ids: number[] | null = null;
    const q = {
      select(c: string) { cols = c.split(","); return q; },
      in(_: string, of: number[]) { ids = of; return q; },
      then(ok: (x: { data: unknown; error: null | { message: string } }) => unknown) {
        asks.push(`${fn}${cols ? " thin" : ids ? " named" : ""}`);
        if (broken && cols) return Promise.resolve({ data: null, error: { message: "no" } }).then(ok);
        let rows = a.p_key_hash === KEY.good ? [...table] : [];
        rows = fn === "collector_found" ? rows.sort((x, y) => x.price - y.price).slice(0, 500) : rows.filter((r) => r.id > Number(a.p_after)).sort((x, y) => x.id - y.id).slice(0, 1_000);
        if (ids) rows = rows.filter((r) => ids!.includes(r.id));
        const data = JSON.stringify(cols ? rows.map((r) => Object.fromEntries(cols!.map((c) => [c, r[c as keyof Row]]))) : rows);
        sent += data.length;
        return Promise.resolve({ data: JSON.parse(data), error: null }).then(ok);
      },
    };
    return q as never;
  },
};
let clock = 0;
const stamp = () => new Date(1_800_000_000_000 + ++clock).toISOString();
const row = (id: number): Row => ({ id, url: `https://d.example.com/${id}`, price: 9_000 + ((id * 37) % 5_000), car: { model: "Corolla", text: "x".repeat(900) }, vin: null, track: null, last_seen: stamp() });
let search = 0;
const read = () => collectorFound<Row>(db, KEY.good, search);
const truth = () => [...table].sort((a, b) => a.id - b.id);

beforeEach(() => { search++; table = Array.from({ length: 2_300 }, (_, k) => row(k + 1)); sent = 0; asks = []; broken = false; });

describe("a long list read again", () => {
  it("sends a tenth or so of it, and is the same list", async () => {
    expect((await read()).rows).toEqual(truth());
    const whole = sent; sent = 0;
    expect(await read()).toEqual({ rows: truth(), cut: false });
    expect(sent).toBeLessThan(whole / 8);
  });

  it.each<[string, () => void]>([
    ["a price and its ad", () => { table[1_200] = { ...table[1_200], price: 5, car: { model: "Corolla", text: "salvage" }, last_seen: stamp() }; }],
    ["only his note", () => { table[1_200] = { ...table[1_200], track: { history: "problem" } }; }],
    ["a note taken off", () => { table[7] = { ...table[7], track: null }; }],
    ["only its VIN", () => { table[3] = { ...table[3], vin: "4T1B21FB5LU900600" }; }],
    ["a car added", () => { table.push(row(9_001 + table.length)); }],
    ["cars gone", () => { table = table.filter((r) => r.id % 5 !== 0); }],
    ["hundreds at once", () => { table = table.map((r) => (r.id % 2 ? { ...r, price: r.price + 1, last_seen: stamp() } : r)); }],
  ])("%s: seen at the next read", async (_, change) => {
    await read();
    change();
    expect((await read()).rows).toEqual(truth());
    change();
    expect((await read()).rows).toEqual(truth());
  });

  it("is read the plain way when the short one fails, or the list gets short", async () => {
    await read();
    broken = true;
    expect((await read()).rows).toEqual(truth());
    broken = false;
    table = table.slice(0, 400);
    expect((await read()).rows).toEqual([...table].sort((a, b) => a.price - b.price));
  });

  it("another key gets nothing, and what a caller changes stays with that caller", async () => {
    const a = (await read()).rows!;
    (a[0].car as { model: string }).model = "changed";
    expect((await read()).rows).toEqual(truth());
    expect((await collectorFound<Row>(db, "b", search)).rows).toEqual([]);
    // The same key taken away from him since: the database answers nothing, so nothing is given.
    KEY.good = "z";
    expect((await collectorFound<Row>(db, "a", search)).rows).toEqual([]);
    KEY.good = "a";
  });
});

describe("his pages' list read again", () => {
  /** What the database lets this login read, as its row rules do. */
  let mine = true;
  const see = (after: number, cols: string, ids: number[] | null) => {
    let rows = mine ? [...table].filter((r) => r.id > after).sort((x, y) => x.id - y.id) : [];
    if (ids) rows = rows.filter((r) => ids.includes(r.id));
    const data = JSON.stringify(rows.slice(0, PAGE).map((r) => (cols === "*" ? r : Object.fromEntries(cols.split(",").map((c) => [c, r[c as keyof Row]])))));
    sent += data.length;
    return Promise.resolve({ data: JSON.parse(data), error: broken && cols !== "*" ? { message: "no" } : null });
  };
  const list = () => readAgain<Row>(`login|${search}`, { thin: (a) => see(a, THIN, null), full: (a, ids) => see(a, "*", ids) }, () => readAll<Row>((a) => see(a ?? 0, "*", null)));

  it("is the list as it is now, after each kind of change, and sends little", async () => {
    expect((await list()).rows).toEqual(truth());
    const whole = sent;
    table[1_200] = { ...table[1_200], price: 5, last_seen: stamp() };
    table[1_300] = { ...table[1_300], track: { history: "problem" } };
    table = table.filter((r) => r.id % 7 !== 0);
    table.push(row(9_001));
    sent = 0;
    expect((await list()).rows).toEqual(truth());
    expect(sent).toBeLessThan(whole / 8);
    broken = true;
    expect((await list()).rows).toEqual(truth());
  });

  it("a login that may read none of it gets none of it", async () => {
    await list();
    mine = false;
    expect((await list()).rows).toEqual([]);
    mine = true;
  });
});
