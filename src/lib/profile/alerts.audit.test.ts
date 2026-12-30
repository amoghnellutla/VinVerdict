/**
 * The nationwide notes from queue to phone and back: one per offer and state, revalidated when due, one correction.
 * A simulation: the database's functions are played in memory by the rules of 20261228b_outbox.sql (the SQL itself has
 * been run nowhere), and web-push is faked. No network.
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_TZ, type DueRow } from "@/lib/push/policy";

const wire = vi.hoisted(() => ({ out: [] as { to: string; title: string; body: string; tag: string }[], down: false, on: true }));
vi.mock("web-push", () => ({ default: { setVapidDetails: () => {}, sendNotification: async (s: { endpoint: string }, body: string) => { if (wire.down) throw Object.assign(new Error("x"), { statusCode: 500 }); const b = JSON.parse(body); wire.out.push({ to: s.endpoint, title: b.title, body: b.body, tag: b.tag }); } } }));
process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "p";
process.env.VAPID_PRIVATE_KEY = "k";

const { cars, money, NOW } = await import("./fixture");
type Spec = import("./fixture").Spec;
const { materialState, noteKind, notesFor, sortNotes, standings } = await import("./alerts");
type Standing = import("./alerts").Standing;
const { pushProfile, toldNotes, withdrawNotes } = await import("./alert-run");

/** Two owners' tables, played by the migration's rules. */
type Out = { offer: string; state: string; kind: string; price: number; url: string | null; inbox: number | null; told: string | null };
type In = DueRow & { due: string; sent: boolean };
const make = () => ({ devices: 1, table: true, crash: false, markFails: false, out: [] as Out[], inbox: [] as In[], next: 1 });
const db = { a: make(), b: make() };
/** Midday in New York; the fixtures' own clock is in his quiet hours. */
const DAY = new Date("2026-12-17T17:00:00Z");
let clock = DAY;
const rpcOf = (d: ReturnType<typeof make>, name: string) => async (fn: string, args: Record<string, unknown>) => {
  const ok = (data: unknown) => ({ data, error: null });
  if (fn.startsWith("collector_outbox") && !d.table) return { data: null, error: { code: "PGRST202" } };
  if (fn === "collector_push_devices") return ok(Array.from({ length: d.devices }, (_, k) => ({ id: `${name}${k}`, endpoint: `https://fcm.googleapis.com/fcm/send/${name}${k}`, p256dh: "p", auth: "a", tz: DEFAULT_TZ })));
  if (fn === "collector_push_due") return ok(d.inbox.filter((r) => !r.sent && r.due <= clock.toISOString()));
  if (fn === "collector_push_unread") return ok(0);
  if (fn === "collector_push_done") {
    if (d.crash) { d.crash = false; throw new Error("crashed before recording"); }
    for (const r of d.inbox) if ((args.p_sent as number[]).includes(r.id)) r.sent = true;
    return ok(null);
  }
  if (fn === "collector_outbox_told") return ok(d.out.filter((o) => o.told).sort((x, y) => (x.told! < y.told! ? 1 : -1)).map((o) => ({ ...o, told_at: o.told })));
  if (fn === "collector_outbox_mark") {
    if (d.markFails) return { data: null, error: { code: "57014" } };
    for (const o of d.out) if (o.inbox != null && (args.p_ids as number[]).includes(o.inbox) && (args.p_sending || d.inbox.some((r) => r.id === o.inbox && !r.sent))) o.told = args.p_sending ? o.told ?? stamp() : null;
    return ok(true);
  }
  if (fn === "collector_outbox_add") {
    let n = 0;
    for (const i of args.p_items as { offer: string; state: string; kind: string; price: number; url: string | null; title: string; lines: string[]; due_at: string; quiet?: boolean }[]) {
      const was = d.out.find((o) => o.offer === i.offer && o.state === i.state);
      if (was && (i.quiet || was.told || d.inbox.some((r) => r.id === was.inbox && !r.sent))) continue;
      const o: Out = was ?? { offer: i.offer, state: i.state, kind: i.kind, price: i.price, url: i.url, inbox: null, told: i.quiet ? stamp() : null };
      if (!was) d.out.push(o);
      if (i.quiet) continue;
      o.inbox = d.next++;
      d.inbox.push({ id: o.inbox, kind: "urgent", title: i.title, lines: i.lines, url: i.url, created_at: clock.toISOString(), due: i.due_at, sent: false });
      n++;
    }
    return ok(n);
  }
  throw new Error(fn);
};
let tick = 0;
const stamp = () => new Date(clock.getTime() + ++tick).toISOString();

const board = (specs: Spec[]) => { const x = cars(specs); return standings(x.decided, x.facts); };
const lead = (o: Partial<Spec> = {}): Spec => ({ serial: 901, trim: "Lead", price: 12_000, gates: { accidents: "pending", service: "pending" }, ...o });
const best = (o: Partial<Spec> = {}): Spec => lead({ gates: {}, ...o });
const HIT = { accidents: { state: "fail" as const, text: "AutoCheck reports 1 accident" }, service: "pending" as const };
/** One search's end: what it found is judged, queued and sent, all by the same standings. */
async function run(specs: Spec[] | Standing[], who: "a" | "b" = "a") {
  const all = specs.length && "offer" in specs[0] ? (specs as Standing[]) : board(specs as Spec[]);
  const rpc = rpcOf(db[who], who);
  return pushProfile(rpc, who, all, await toldNotes(rpc, who), async (due) => withdrawNotes(rpc, who, due, all, clock), clock);
}
const titles = () => wire.out.map((x) => x.title);

beforeEach(() => { db.a = make(); db.b = make(); wire.out = []; wire.down = false; clock = DAY; tick = 0; });

describe("a promising car", () => {
  it("is said as promising with every missing proof by name, and no travel or buying words", async () => {
    await run([lead({ gates: Object.fromEntries((["transmission", "title", "accidents", "owners", "use", "auction", "service", "battery", "recalls", "mechanical", "value"] as const).map((g) => [g, "pending"])) })]);
    expect(titles()).toEqual(["Promising, still checking: 2020 Toyota Camry Hybrid Lead, $12,000, 90k mi"]);
    const { body, title } = wire.out[0];
    for (const x of ["the gearbox", "a dated title record", "a dated accident and damage report", "the previous owner count", "how it was used", "its auction history", "complete service records", "a hybrid battery test", "its open recalls", "its mechanical condition", "enough similar cars to compare"]) expect(body.toLowerCase()).toContain(x);
    expect(`${title} ${body}`).not.toMatch(/\b(?:buy|deal|travel|trip|visit|drive|fly|deposit|pay|hurry|recommend\w*|see it)\b/i);
    expect(body.split("\n").every((l) => l.length <= 160)).toBe(true);
  });
  it("thin comparisons, or a basic check still open, queue nothing", async () => {
    await run([lead({ money: null }), lead({ serial: 902, trim: "Thin", money: money(12_000, { comps: { ...money(1).comps, n: 3, strong: false } }) }), lead({ serial: 903, trim: "Mpg", gates: { mpg: "pending" } })]);
    expect([db.a.out.length, wire.out.length]).toEqual([0, 0]);
  });
});

describe("each state of an offer once", () => {
  it("repeated scans, retries, another order and other words tell nothing again", async () => {
    const two = [lead(), lead({ serial: 904, trim: "Other", price: 13_000 })];
    await run(two);
    expect(wire.out).toHaveLength(2);
    await run(two);
    expect(titles()).toHaveLength(2);
    await run([...two].reverse());
    expect(titles()).toHaveLength(2);
    await run([lead({ gates: { accidents: { state: "pending", text: "Worded another way by an AI" }, service: "pending" }, money: money(12_000, { comps: { ...money(1).comps, text: "Other words" } }) }), two[1]]);
    expect(wire.out).toHaveLength(2);
  });
  it("a real drop is told, and the price going up and back isn't", async () => {
    await run([lead()]);
    await run([lead({ price: 11_500 })]);
    await run([lead({ price: 12_000 })]);
    // Up to a price he was never told, then back: neither is an improvement.
    await run([lead({ price: 12_300 })]);
    await run([lead({ price: 11_500 })]);
    expect(titles().map((t) => /\$\d+,\d+/.exec(t)![0])).toEqual(["$12,000", "$11,500"]);
  });
  it("its history coming in is told once, then passing every check once; slipping back isn't news", async () => {
    await run([lead()]);
    await run([lead({ gates: { service: "pending" } })]);
    await run([lead()]);
    await run([best()]);
    await run([lead({ gates: { service: "pending" } })]);
    await run([best()]);
    expect(titles().map((t) => noteKind(t))).toEqual(["lead", "lead", "best"]);
  });
  it("a fee moved out of the price isn't a drop; the same drop with no fee behind it is", async () => {
    const down = (fee: object | undefined) => { const b = board([lead({ price: 12_000 })]); b[0].x.r.car = { ...b[0].x.r.car, feesIncluded: null, seller: "dealer", fee } as (typeof b)[0]["x"]["r"]["car"]; return b; };
    await run([lead({ price: 12_999 })]);
    await run(down({ amount: 999, source: "ad" }));
    expect(wire.out).toHaveLength(1);
    await run(down(undefined));
    expect(wire.out).toHaveLength(2);
  });
  it("a price a few dollars lower isn't news; $100 lower is", async () => {
    await run([lead()]);
    await run([lead({ price: 11_999 })]);
    await run([lead({ price: 11_901 })]);
    expect(wire.out).toHaveLength(1);
    await run([lead({ price: 11_900 })]);
    expect(titles().map((t) => noteKind(t))).toEqual(["lead", "lead"]);
  });
  it("taken back, then its bad record just isn't shown any more: not promising again, even with another proof in", async () => {
    await run([lead()]);
    await run([lead({ gates: HIT })]);
    await run([lead({ gates: { service: "pending" }, price: 11_000 })]);
    expect(titles().map((t) => noteKind(t))).toEqual(["lead", "fix"]);
  });
  it("one seller's copies are one offer; another seller of the same VIN is its own", () => {
    const x = cars([lead(), lead({ serial: 901, trim: "Lead", obs: { url: "https://www.cars.com/vehicledetail/other/", car: { dealer: "Another Motors" } } as never })]);
    const r = x.decided[0].r;
    const as = (dealer: string | null, url: string, price: number) => ({ ...x.decided[0], r: { ...r, url, price, alsoOn: [], car: { ...r.car, dealer, seller: "dealer" as const } } });
    const rows = [as("Smith Toyota LLC", "https://a.example/1", 12_000), as(null, "https://b.example/1", 11_900), as("Smith Toyota", "https://c.example/1", 11_900), as("Another Motors", "https://d.example/1", 12_400)];
    const f = () => x.facts(x.decided[0]);
    const s = standings(rows, f);
    expect(s.map((y) => [y.seller, y.price, y.urls.length])).toEqual([["another motors", 12_400, 1], ["smith toyota", 11_900, 3]]);
    // The only seller's copy joins it at whatever price it shows.
    expect(standings([rows[0], as(null, "https://e.example/1", 11_700)], f).map((y) => [y.seller, y.price])).toEqual([["smith toyota", 11_700]]);
    // An unnamed copy at a third price can't be put on either seller.
    expect(standings([as(null, "https://e.example/1", 9_000), ...rows], f).map((y) => y.price)).toEqual([12_400, 11_900]);
    expect(standings([...rows].reverse(), f).map((y) => y.offer)).toEqual(s.map((y) => y.offer));
    expect(notesFor(s, [], clock, DEFAULT_TZ)).toHaveLength(2);
    // Told while no listing said who sells it: the seller's name turning up later isn't a new offer.
    const unnamed = standings([rows[1]], f)[0];
    const told = [{ offer: unnamed.offer, state: materialState(unnamed.x.decision, "lead", 12_000), kind: "lead" as const, price: 12_000, url: null, at: "" }];
    expect(notesFor(standings([rows[0]], f), told, clock, DEFAULT_TZ)).toEqual([]);
  });
});

describe("bad news after a note", () => {
  it("promoted, then a late accident report: exactly one correction, however often it's seen", async () => {
    await run([lead()]);
    await run([best()]);
    const said = await run([lead({ gates: HIT })]);
    expect(said).toMatchObject({ added: 1, sent: 1 });
    await run([lead({ gates: HIT })]);
    await run([lead({ gates: HIT, price: 11_000 })]);
    expect(titles().map((t) => noteKind(t))).toEqual(["lead", "best", "fix"]);
    expect(wire.out[2].body).toBe("An earlier note said it passed every check. That no longer holds.\nAutoCheck reports 1 accident.");
  });
  it("a car taken back that passes every check again is said again, with its own correction, and not for ever", async () => {
    await run([best()]);
    await run([lead({ gates: HIT })]);
    // Only the bad news gone, or the rest still open: nothing.
    await run([lead()]);
    expect(titles().map((t) => noteKind(t))).toEqual(["best", "fix"]);
    await run([best()]);
    await run([best()]);
    expect(titles().map((t) => noteKind(t))).toEqual(["best", "fix", "best"]);
    expect(wire.out[2].body).toContain("An earlier note took this car back.");
    for (let k = 0; k < 4; k++) { await run([lead({ gates: HIT })]); await run([best()]); }
    expect(titles().map((t) => noteKind(t))).toEqual(["best", "fix", "best", "fix", "best", "fix"]);
  });
  it("records that now disagree, or a car taken down, are corrected too; a stale read isn't bad news", async () => {
    await run([lead()]);
    await run([lead({ gates: { offer: "pending", accidents: "pending" } })]);
    expect(wire.out).toHaveLength(1);
    await run([lead({ gates: { title: { state: "conflict", text: "Two records disagree about its title" } } })]);
    expect(noteKind(titles()[1])).toBe("fix");
  });
  it("one VIN told for two sellers gets one correction", async () => {
    const x = cars([lead()]);
    const at = (dealer: string, url: string, gates: Spec["gates"]) => { const y = cars([lead({ gates })]); const z = y.decided[0]; return { x: { ...z, r: { ...z.r, url, car: { ...z.r.car, dealer } } }, f: y.facts(z) }; };
    void x;
    const both = (gates: Spec["gates"]) => { const p = [at("One", "https://a.example/1", gates), at("Two", "https://b.example/1", gates)]; return standings(p.map((q) => q.x), () => p[0].f); };
    await run(both({ accidents: "pending" }));
    expect(wire.out).toHaveLength(2);
    await run(both(HIT));
    await run(both(HIT));
    expect(titles().map((t) => noteKind(t))).toEqual(["lead", "lead", "fix"]);
    expect(db.a.out.filter((o) => o.kind === "fix")).toHaveLength(2);
  });
  it("a listing that now shows another VIN: one correction, under whichever seller names it was told, and also when it's a copy of the new car's listing", () => {
    const [was] = board([lead()]);
    const other = { ...board([lead({ serial: 902 })])[0], urls: ["https://elsewhere.example/9", was.x.r.url] };
    const now = { ...other, x: { ...other.x, r: { ...other.x.r, url: "https://elsewhere.example/9" } } } as Standing;
    const told = (seller: string) => ({ offer: `${was.vin}|${seller}`, state: `lead|${seller}`, kind: "lead" as const, price: 12_000, url: was.x.r.url, at: DAY.toISOString() });
    const fixes = notesFor([now], [told("joe s cars"), told("?")], DAY, DEFAULT_TZ).filter((n) => n.kind === "fix");
    expect(fixes.map((n) => !!n.quiet)).toEqual([false, true]);
  });
  it("a note still waiting for 7 AM is closed instead, and there's nothing to correct", async () => {
    clock = new Date("2026-12-17T07:30:00Z");
    await run([lead()]);
    expect(wire.out).toHaveLength(0);
    clock = new Date("2026-12-17T12:30:00Z");
    await run([lead({ gates: HIT })]);
    await run([lead({ gates: HIT })]);
    expect(wire.out).toHaveLength(0);
    expect(db.a.inbox.every((r) => r.sent)).toBe(true);
    // The accident report was another car's: its first note can go after all.
    await run([lead()]);
    expect(titles().map((t) => noteKind(t))).toEqual(["lead"]);
  });
  it("a crash between sending and recording still counts as told", async () => {
    db.a.crash = true;
    await run([lead()]);
    expect([wire.out.length, db.a.inbox[0].sent]).toEqual([1, false]);
    await run([lead({ gates: HIT })]);
    expect(titles().map((t) => noteKind(t))).toEqual(["lead", "fix"]);
  });
  it("sent again after a crash, it's the same notification to the phone", async () => {
    db.a.crash = true;
    await run([lead()]);
    await run([lead()]);
    expect(new Set(wire.out.map((x) => x.tag)).size).toBe(1);
  });
});

describe("channels and accounts", () => {
  it("no phone turned on: nothing is kept or sent", async () => {
    db.a.devices = 0;
    expect(await run([lead(), best({ serial: 905, trim: "B" })])).toBeNull();
    expect([db.a.out.length, db.a.inbox.length, wire.out.length]).toEqual([0, 0, 0]);
  });
  it("one owner's notes and phone are never another's", async () => {
    await run([lead()], "a");
    await run([lead({ serial: 906, trim: "Theirs" })], "b");
    expect(wire.out.map((x) => [x.to.slice(-2), /Lead|Theirs/.exec(x.title)![0]])).toEqual([["a0", "Lead"], ["b0", "Theirs"]]);
    expect(db.b.out.some((o) => db.a.out.some((p) => p.offer === o.offer))).toBe(false);
  });
  it("without the outbox table nothing is sent, and it says which file is missing", async () => {
    db.a.table = false;
    const r = await run([best()]);
    expect(r).toMatchObject({ added: 0, sent: 0, note: expect.stringContaining("20261228b_outbox.sql") });
    expect(wire.out).toHaveLength(0);
  });
  it("a telling that can't be recorded isn't made; one no phone took isn't counted", async () => {
    db.a.markFails = true;
    await run([lead()]);
    expect(wire.out).toHaveLength(0);
    db.a.markFails = false;
    wire.down = true;
    await run([lead()]);
    expect(db.a.out[0].told).toBeNull();
    wire.down = false;
    await run([lead()]);
    expect(wire.out).toHaveLength(1);
  });
});

describe("judged again when due", () => {
  const due = (title: string, url: string, o: Partial<DueRow> = {}): DueRow => ({ id: 1, kind: "urgent", title, lines: [], url, created_at: NOW.toISOString(), ...o });
  const of = (specs: Spec[]) => { const s = board(specs); return { s, url: s[0].urls[0] }; };
  it("goes only while it's still so", () => {
    const T = "Promising, still checking: 2020 Toyota Camry Hybrid Lead, $12,000, 90k mi";
    const P = "Passed every check: 2020 Toyota Camry Hybrid Lead, $12,000, 90k mi";
    const sort = (specs: Spec[], title: string, o: Partial<DueRow> = {}, now = NOW) => { const x = of(specs); return sortNotes([due(title, x.url, o)], x.s, now); };
    expect(sort([lead()], T)).toEqual({ close: [], hold: [] });
    expect(sort([best()], P)).toEqual({ close: [], hold: [] });
    expect(sort([best()], T).close).toEqual([1]);
    expect(sort([lead({ price: 12_600 })], T).close).toEqual([1]);
    expect(sort([lead({ gates: HIT })], P).close).toEqual([1]);
    expect(sort([lead()], P).hold).toEqual([1]);
    expect(sort([lead()], P, {}, new Date(NOW.getTime() + 49 * 3_600_000)).close).toEqual([1]);
    expect(sort([lead()], "Correction: 2020 Toyota Camry Hybrid Lead, $12,000").close).toEqual([1]);
    expect(sort([lead({ gates: HIT })], "Correction: 2020 Toyota Camry Hybrid Lead, $12,000")).toEqual({ close: [], hold: [] });
    // Not among his cars any more, and cars that couldn't be judged.
    expect(sortNotes([due(T, "https://gone.example/1")], of([lead()]).s, NOW).close).toEqual([1]);
    expect(sortNotes([due(T, "https://gone.example/1")], null, NOW).hold).toEqual([1]);
  });
  it("of two waiting for one offer only the newest goes", () => {
    const x = of([lead({ price: 11_500 })]);
    expect(sortNotes([due("Promising, still checking: Camry, $12,000", x.url), due("Promising, still checking: Camry, $11,500", x.url, { id: 2 })], x.s, NOW).close).toEqual([1]);
  });
});

it("the migration keeps to its rules (read as text: it hasn't been run)", () => {
  const sql = readFileSync("supabase/migrations/20261228b_outbox.sql", "utf8");
  expect(sql).toMatch(/enable row level security/);
  expect(sql).not.toMatch(/drop (?:table|column|function)|truncate|alter table public\.push_inbox/i);
  const fns = [...sql.matchAll(/create or replace function public\.(\w+)[\s\S]*?as \$\$/g)];
  expect(fns.map((f) => f[1])).toEqual(["collector_outbox_add", "collector_outbox_mark", "collector_outbox_told", "collector_rules", "collector_found_twins"]);
  for (const f of fns) {
    expect(f[0]).toMatch(/security definer\nset search_path = ''|security definer\r\nset search_path = ''/);
    expect(sql).toMatch(new RegExp(`revoke all on function public\\.${f[1]}\\([^)]*\\) from public, anon, authenticated;`));
    expect(sql).toMatch(new RegExp(`grant execute on function public\\.${f[1]}\\([^)]*\\) to anon;`));
  }
  // Row rules don't cover every table right: his own login keeps reading only.
  expect(sql).toMatch(/revoke all on public\.push_outbox from anon, authenticated;\s+grant select on public\.push_outbox to authenticated;/);
  // A note another run has sent stays told, and his savings never leave the account record.
  expect(sql).toMatch(/and \(p_sending or exists \(select 1 from public\.push_inbox i where i\.id = inbox_id and i\.user_id = owner and i\.sent_at is null\)\)/);
  expect(sql).toMatch(/- 'maxHome' - 'reserve'/);
});
