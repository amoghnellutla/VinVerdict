import { describe, expect, it } from "vitest";
import { evidence, input, money, type Spec } from "./fixture";
import { gatesOf, leadOf, outcomeOf } from "./facts";
import { NATIONWIDE_SEDAN } from "./policy";
import type { SourceState } from "./types";
import { noteNow } from "./alerts";
import { offerReport } from "./report";
import { conflictRows, GROUP_ROWS, LEAD_ROWS, LEAD_STATUS, profileBoard, rowFor, wholeWords } from "./view";
import { lastSlot, nextSlot, policyReadings, policyRequires, scheduleWords } from "./words";

const best = (serial: number, trim: string, o: Partial<Spec> = {}): Spec => ({ serial, trim, ...o });
const group = (b: ReturnType<typeof profileBoard>, id: string) => b.groups.find((g) => g.id === id)!;

describe("the nationwide board", () => {
  it("one best offer, five others at most, the rest counted, in the ranking's own order", () => {
    const i = input(Array.from({ length: 8 }, (_, k) => best(200 + k, `T${k}`, { price: 11_000 + k * 100 })));
    const b = profileBoard(i);
    expect(b.best?.name).toContain("T0");
    expect(b.others.map((r) => r.name.split(" ").at(-1))).toEqual(["T1", "T2", "T3", "T4", "T5"]);
    expect(b.moreBest).toBe(2);
    expect(b.empty).toBeNull();
    // Turn the ranking round and the board follows it: it has no order of its own.
    expect(profileBoard({ ...i, ranked: [...i.ranked].reverse() }).best?.name).toContain("T7");
  });

  it("a best without the policy's gates, or with one missing or open, is never shown as a pick", () => {
    const i = input([best(210, "Alpha")]);
    const x = i.decided[0];
    const without = { ...x, decision: { ...x.decision, gates: undefined } };
    const short = { ...x, decision: { ...x.decision, gates: gatesOf(x.decision)!.filter((g) => g.id !== "auction") } };
    for (const y of [without, short]) {
      expect(outcomeOf(y.decision)).toBe("checking");
      const b = profileBoard({ ...i, decided: [y], ranked: [y], facts: () => i.facts(x) });
      expect([b.best, b.others.length, group(b, "checking").total + group(b, "promising").total]).toEqual([null, 0, 1]);
    }
    expect(profileBoard({ ...i, decided: [without], ranked: [without], facts: () => i.facts(x) }).empty).toBe("1 car is waiting for the nationwide rules to be applied.");
  });

  it("the groups hold every other car once, with why, and the counts add up", () => {
    const b = profileBoard(input([
      best(220, "Lead", { gates: { service: "pending", accidents: "pending" } }),
      best(221, "Thin", { gates: { title: "pending" }, money: money(12_000, { comps: { ...money(1).comps, n: 3, strong: false, text: "Only 3 cars like it were found" } }) }),
      best(222, "Clash", { gates: { title: "conflict" } }),
      best(223, "Hurt", { gates: { accidents: { state: "fail", text: "AutoCheck reports 1 accident" } } }),
    ]));
    expect(b.groups.map((g) => [g.id, g.total])).toEqual([["promising", 2], ["checking", 1], ["excluded", 1]]);
    expect(b.total).toBe(4);
    expect(group(b, "promising").rows[0]).toMatchObject({ status: "Promising, still checking" });
    expect(group(b, "promising").rows[0].reason).toBe("Delivered, it costs less than the lowest quarter of 8 cars like it. Still missing: a dated accident and damage report and complete service records.");
    expect(group(b, "checking").note).toBe("1 needs review");
    // Too few cars like it to judge its price: listed after the one whose price is compared.
    expect(group(b, "promising").rows.map((r) => r.name.split(" ").at(-1))).toEqual(["Lead", "Thin"]);
    expect(group(b, "excluded").rows[0].reason).toBe("AutoCheck reports 1 accident.");
    expect(b.empty).toMatch(/^What's missing most often is .*: 2 of the 3 cars still being checked lack it\.$/);
  });

  it("huge groups are cut with the rest counted, and zero cars says so", () => {
    const b = profileBoard(input(Array.from({ length: GROUP_ROWS + 9 }, (_, k) => best(300 + k, `N${k}`, { gates: { owners: "pending", identity: "pending" }, money: null }))));
    expect(group(b, "checking")).toMatchObject({ total: GROUP_ROWS + 9, more: 9 });
    expect(group(b, "checking").rows).toHaveLength(GROUP_ROWS);
    const near = profileBoard(input(Array.from({ length: LEAD_ROWS + 4 }, (_, k) => best(300 + k, `N${k}`, { gates: { owners: "pending" }, money: null }))));
    expect(group(near, "promising")).toMatchObject({ total: LEAD_ROWS + 4, more: 4 });
    expect(profileBoard(input([])).empty).toBe("No car has been found yet.");
    expect(profileBoard(input([], { coverage: ["1 of your 1 active search couldn't be read, so its cars aren't counted here."] })).empty).toBe("Nothing could be read, so nothing is known about what's for sale.");
  });

  it("money, MPG and five years are said as not known until something works them out", () => {
    const [r] = group(profileBoard(input([best(230, "Bare", { gates: { value: "pending", mpg: { state: "pending", evidence: [] }, ...Object.fromEntries(["accidents", "title", "service", "battery", "owners", "use"].map((g) => [g, { state: "pass", evidence: [] }])) }, money: null, evidence: [] })])), "checking").rows;
    expect([r.cash, r.delivered, r.mpg]).toEqual(["$12,000 asking", "Delivered cost not worked out yet", "MPG not confirmed"]);
    expect(r.fiveYear).toEqual({ rows: [], note: "Five years of ownership hasn't been worked out for this car yet." });
    expect(r.summary).toEqual([{ text: "Nothing about its history is confirmed by a record yet.", tone: "plain" }]);
    const known = profileBoard(input([best(231, "Known")])).best!;
    expect([known.cash, known.delivered, known.mpg]).toEqual(["$12,000 cash", "$13,200 to $13,900 delivered (estimate)", "36 MPG combined"]);
    expect(known.fiveYear.rows[2].amount).toBe("$17,000 or more");
  });

  it("green needs a record naming this VIN: a seller's word, another VIN's record or a failed read is plain", () => {
    const tone = (e: ReturnType<typeof evidence>) => profileBoard(input([best(240, "Tone", { evidence: [e] })])).best!.checks.find((c) => c.id === "title")!.tone;
    const vin = input([best(240, "Tone")]).decided[0].r.car.vin!;
    expect(tone(evidence(vin, "title"))).toBe("good");
    expect(tone(evidence(vin, "title", { vin: null, origin: "the ad" }))).toBe("plain");
    expect(tone(evidence(vin, "title", { vin: "1HGCM82633A004352" }))).toBe("plain");
    expect(tone(evidence(vin, "title", { retrieval: "failed" }))).toBe("plain");
  });
});

describe("the three questions, answered from evidence", () => {
  const two = (a: Partial<Spec> = {}, b: Partial<Spec> = {}) => profileBoard(input([best(250, "First", a), best(251, "Second", b)])).best!.answers;
  it("why this one: the first ranking point that sets it apart, and nothing when the points say the opposite", () => {
    const vin = input([best(250, "First")]).decided[0].r.car.vin!;
    const more = [evidence(vin, "mpg", { value: 47 })];
    expect(two({ evidence: more })[0].a).toContain("Ahead of the 2020 Toyota Camry Hybrid Second on combined MPG: 47 against 36. Not compared, because one of them lacks proof: reliability.");
    expect(two({ evidence: [evidence(vin, "mpg", { value: 31 })] })[0].a).toContain("What sets it apart from the next car isn't known.");
    expect(two()[0].evidence.length).toBeGreaterThan(0);
  });
  it("two costs that overlap are level, as in the ranking: the next point is the reason, and none is claimed without one", () => {
    const wide = (low: number, high: number) => money(low, { cash: { low, high } });
    const say = (o: Partial<Spec>) => two({ money: wide(12_000, 13_000) }, o)[0].a;
    // Lower only at its low end: not cheaper for certain.
    expect(say({ money: wide(12_400, 12_900) })).toContain("What sets it apart from the next car isn't known.");
    expect(say({ money: wide(12_400, 12_900), obs: { car: { miles: 99_000 } } as never })).toContain("on miles: 90,000 mi against 99,000 mi.");
    expect(say({ money: wide(13_400, 13_900) })).toContain("on cash price: $12,000 to $13,000 against $13,400 to $13,900.");
  });
  it("a car whose checks name their proof is never said to have none, though no list of sources came with it", () => {
    const r = profileBoard(input([best(254, "Listless", { evidence: [] })])).best!;
    expect(r.summary).toEqual(["accidents", "title", "service"].map((x) => ({ text: `The ${x} is confirmed.`, tone: "plain" })));
    expect(r.answers[1].a).toMatch(/Its checks give the source and date of each proof\.$/);
    expect(JSON.stringify(r.fiveYear)).not.toMatch(/most likely/i);
  });
  it("what could disqualify it: the oldest dated proof, or the open checks", () => {
    expect(two()[1].a).toContain("Its oldest proof is AutoCheck's title record of Dec 10, 2026.");
    const open = group(profileBoard(input([best(252, "Open", { gates: { accidents: "pending" } })])), "promising").rows[0];
    expect(open.answers[1].a).toBe("Any of these coming back bad: accidents and damage. The accidents isn't known yet.");
    expect(open.answers).toHaveLength(2);
  });
  it("two delivered costs that overlap aren't settled, and one unstated fee is named when it alone decides", () => {
    const with_ = (cash: number, fee: { low: number; high: number | null } | null, trip = { low: 700, high: 1_400 }) => {
      const m = money(cash);
      const lines = [m.lines[0], { id: "fee", label: "Dealer fee", amount: fee, basis: "stated" as const, note: "", source: null }, { ...m.lines[1], amount: trip }];
      return { ...m, lines, delivered: { low: cash + (fee?.low ?? 0) + trip.low, high: fee?.high == null ? null : cash + fee.high + trip.high } };
    };
    // 12,700 to 13,400 against 13,000 to 13,700: neither, whatever the low ends say.
    expect(two({ money: with_(12_000, { low: 0, high: 0 }) }, { money: with_(12_300, { low: 0, high: 0 }) })[2].a).toBe("Which costs less isn't settled: $12,700 to $13,400 delivered against $13,000 to $13,700 for the 2020 Toyota Camry Hybrid Second.");
    // His car's fee isn't stated: without one it's 13,400 at most, so 600 more reaches the other's 14,000.
    expect(two({ money: with_(12_000, null) }, { money: with_(13_300, { low: 0, high: 0 }) })[2].a).toMatch(/isn't settled.*this car's unsettled fee: at \$600 or more it may not be the cheaper one/);
    // The other's: 300 under this car at most, unless its fee is 300 or more.
    expect(two({ money: with_(13_000, { low: 0, high: 0 }) }, { money: with_(11_000, { low: 0, high: 1_500 }, { low: 700, high: 2_400 }) })[2].a).toMatch(/the 2020 Toyota Camry Hybrid Second's unsettled fee: at \$300 or more/);
    // Two open amounts: no single one is blamed.
    const lost = with_(12_000, null);
    expect(two({ money: { ...lost, lines: [...lost.lines, { id: "tax", label: "Car tax", amount: null, basis: "unknown", note: "", source: null }] } }, { money: with_(13_300, { low: 0, high: 0 }) })[2].a).not.toMatch(/unsettled fee/);
  });
  it("the same VIN at another seller is said as its own offer, with where that one stands", () => {
    const b = profileBoard(input([best(263, "Here", { obs: { car: { dealer: "First Lot" } } as never }), best(263, "There", { price: 12_900, gates: { title: "pending" }, obs: { car: { dealer: "Second Lot" } } as never })]));
    expect(b.best!.also.map((x) => x.label)).toEqual(["The same VIN from another seller, $12,900, its own offer: still checking"]);
  });
  it("what a claimed saving can still bear, and the cheapest to own beside a winner chosen for something else", () => {
    const c = money(12_000);
    expect(two({ money: { ...c, comps: { ...c.comps, room: 640 } } }, {})[1].a).toMatch(/saving over similar cars is gone if it costs over \$640 more/);
    const cheap = { ...money(12_000), fiveYear: { ...c.fiveYear!, base: { low: 9_000, high: 11_000 } } };
    const b = profileBoard(input([best(261, "First"), best(262, "Second", { money: cheap })]));
    expect(b.best!.name).toMatch(/First/);
    expect(b.best!.fiveYear.note).toMatch(/The 2020 Toyota Camry Hybrid Second costs less over five years: \$9,000 to \$11,000 against \$12,000 to \$15,000/);
    expect(b.others[0].fiveYear.note).not.toMatch(/costs less over five years/);
  });
  it("what would make the runner-up cheaper: a worked difference, its biggest extra cost, or not known", () => {
    const ship = money(12_000);
    const far = { ...ship, delivered: { low: 14_400, high: 15_000 }, lines: ship.lines.map((l) => (l.id === "ship" ? { ...l, amount: { low: 1_900, high: 2_500 } } : l)) };
    expect(two({}, { money: far })[2].a).toBe("The 2020 Toyota Camry Hybrid Second would have to cost about $1,200 less delivered, at the low end of both estimates. Its biggest extra cost is shipping, $1,200 more. This car stays cheaper until getting it home costs over $500 more than its highest estimate.");
    expect(two({}, { money: money(11_000) })[2].a).toMatch(/^It already is, by about \$1,000 delivered/);
    expect(two({}, { money: null })[2].a).toBe("Not known: the delivered cost of the 2020 Toyota Camry Hybrid Second isn't worked out yet.");
    expect(profileBoard(input([best(253, "Only")])).best!.answers[2].a).toMatch(/no runner-up/);
  });
});

describe("records that disagree, sources and the schedule", () => {
  it("two records' different answers are shown side by side; one copied twice, or a price, isn't a disagreement", () => {
    const e = (id: string, o: object) => ({ ...evidence("V", "owners"), id, ...o });
    expect(conflictRows([e("1", { value: 2 }), e("2", { value: 4, origin: "Carfax" })])).toEqual(["Owners: AutoCheck (Dec 10, 2026) says 2 and Carfax (Dec 10, 2026) says 4."]);
    expect(conflictRows([e("1", { value: 2 }), e("2", { value: 2, origin: "Carfax" }), e("3", { field: "price", value: 1 }), e("4", { field: "price", value: 2 }), e("5", { value: 9, retrieval: "failed" })])).toEqual([]);
  });
  const src = (id: string, access: SourceState["access"], lastSuccess: string | null): SourceState => ({ id, name: id, purpose: "discovery", access, note: "", lastAttempt: null, lastSuccess, nextRetry: null, tried: 0, read: 0, listings: 0 });
  it("only a source really read lately counts, and what wasn't is named", () => {
    const b = profileBoard(input([], { sources: [src("Cars.com", "automated", "2026-12-17T07:00:00Z"), src("Autotrader", "automated", null), src("Manheim", "paid", null)], scan: { at: "2026-12-17T07:00:00Z", pages: 151, failed: 3 } }));
    expect(b.coverage).toBe("1 of 2 automatic sources read in the last 24 hours, 148 of 151 search pages read.");
    expect(b.gaps).toEqual(["Not read lately: Autotrader (never).", "3 pages couldn't be read, so cars there may be missing."]);
    expect(b.sources[2].state).toBe("Paid, so it isn't used");
  });
  it("the next search is the policy's next slot, and a missed one is said", () => {
    expect(nextSlot(NATIONWIDE_SEDAN, new Date("2026-12-17T18:00:00Z")).toISOString()).toBe("2026-12-18T00:00:00.000Z");
    expect(lastSlot(NATIONWIDE_SEDAN, new Date("2026-12-17T05:59:00Z")).toISOString()).toBe("2026-12-17T00:00:00.000Z");
    expect(profileBoard(input([])).scan).toMatchObject({ next: "Next search Thu, Dec 17, 7:00 AM", late: null });
    expect(profileBoard(input([], { scan: { at: "2026-12-17T01:00:00Z", pages: 9, failed: 0 } })).scan.late).toMatch(/^The search due Thu, Dec 17, 1:00 AM hasn't come in/);
    expect(scheduleWords(NATIONWIDE_SEDAN, new Date("2026-12-17T12:00:00Z"))).toBe("1 AM, 7 AM, 1 PM and 7 PM");
    expect(scheduleWords(NATIONWIDE_SEDAN, new Date("2026-07-17T12:00:00Z"))).toBe("2 AM, 8 AM, 2 PM and 8 PM");
  });
  it("Settings' words come from the policy: change it and they change", () => {
    const p = { ...NATIONWIDE_SEDAN, modelYearMin: 2014, epaCombinedMpgMin: 33, priorOwnersMax: 2, odometerMax: 150_000 };
    expect(policyRequires(p).join(" ")).toMatch(/2014 or newer.*33 MPG.*2 previous owners/);
    expect(policyReadings(p, "08540").map((x) => x.text).join(" ")).toMatch(/More than 2 previous owners.*150,000 at most.*08540/);
    expect(policyRequires(NATIONWIDE_SEDAN).join(" ")).toMatch(/^Sedans from 2010 or newer, anywhere in the 50 states and DC 30 MPG/);
    expect(policyReadings(NATIONWIDE_SEDAN, null).find((x) => x.term === "Your ZIP")!.text).toMatch(/^None saved/);
  });
});

describe("promising is a flag, never an override", () => {
  const lead = (o: Partial<Spec>) => { const i = input([best(260, "Lead", { gates: { service: "pending" }, ...o })]); return leadOf(i.decided[0], i.facts(i.decided[0]).money); };
  it("needs the offer, the VIN, the basic filters, nothing against it and a strong saving", () => {
    expect(lead({}).state).toBe("promising");
    expect(lead({ money: null }).state).toBe("research");
    for (const id of ["offer", "identity", "body", "year", "mpg"] as const) expect(lead({ gates: { service: "pending", [id]: "pending" } }).state).toBe("no");
    expect(lead({ gates: { service: "pending", accidents: "fail" } }).state).toBe("no");
    expect(lead({ gates: { service: "pending", title: "conflict" }, outcome: "checking" }).state).toBe("no");
    expect(lead({ gates: {} }).state).toBe("no");
    // An unread gearbox doesn't leave a car out: it's one of the proofs still missing.
    expect(lead({ gates: { transmission: "pending" } })).toMatchObject({ state: "promising", missing: ["the gearbox"] });
  });
  it("and the first fraud checks: a VIN nobody confirmed, or an ad nobody checked, waits", () => {
    const i = input([best(261, "Lead", { gates: { service: "pending" } })]);
    const x = i.decided[0];
    const m = i.facts(x).money;
    expect(leadOf({ ...x, r: { ...x.r, flags: [] } }, m).state).toBe("no");
    expect(leadOf({ ...x, r: { ...x.r, listing: null } }, m).state).toBe("no");
    expect(leadOf({ ...x, r: { ...x.r, maybeSold: true } }, m).state).toBe("no");
  });
});

describe("a note already on the Alerts page", () => {
  const row = (o: object) => ({ outcome: "checking", status: "Still checking", reason: "No dated title record yet.", ...o });
  it("keeps its good word only while the board says the same", () => {
    const LEAD = "Promising, still checking: Camry, $12,000", BEST = "Passed every check: Camry, $12,000";
    expect(noteNow(LEAD, row({ status: LEAD_STATUS }), true)).toBeNull();
    expect(noteNow(BEST, row({ outcome: "best" }), true)).toBeNull();
    expect(noteNow(BEST, row({ status: LEAD_STATUS }), true)).toBe("No dated title record yet.");
    expect(noteNow(LEAD, row({ outcome: "excluded", status: "Excluded", reason: "AutoCheck reports 1 accident." }), true)).toBe("AutoCheck reports 1 accident.");
    expect(noteNow(LEAD, null, true)).toMatch(/no longer among/);
    expect(noteNow(BEST, row({ outcome: "best" }), false)).toMatch(/paused/);
    expect(noteNow("Correction: Camry, $12,000", null, false)).toBeNull();
    expect(noteNow("Great deal: Camry, $12,000", null, true)).toBeUndefined();
  });
});

it("a report of an unfinished car says it's pending first, and prints when it was made and where the answer now is", () => {
  const rep = (o: Partial<Spec>) => { const i = input([best(270, "Paper", o)]); const x = rowFor(i, () => true)!; return offerReport({ r: x.x.r, row: x.row, money: x.money, at: i.now, gaps: [] }); };
  const open = rep({ gates: { title: "pending" } });
  expect(open.status).toMatch(/^Pending/);
  expect(open.pending).toBe("This report isn't finished and doesn't recommend the car. Still open: title.");
  expect(open.made).toBe("Thursday, December 17, 2026 at 4:00 AM EST");
  expect(open.current).toMatch(/^https:\/\/vinverdict\.vercel\.app\/reports\/car\?vin=[A-Z0-9]{17}$/);
  expect([rep({}).status, rep({}).pending]).toEqual(["Passed every check", null]);
});

describe("a long sentence kept in part", () => {
  it("is shown to its last whole sentence or word", () => {
    const said = "Price not stated: the ad shows $895, which can't be what this car costs (others like it ask about $22,500). It's most likely a down payment, a monthly payment or".slice(0, 160);
    expect(wholeWords(said)).toBe("Price not stated: the ad shows $895, which can't be what this car costs (others like it ask about $22,500)");
    expect(wholeWords("word ".repeat(40).slice(0, 160))).toMatch(/word…$/);
    expect(wholeWords("A short one.")).toBe("A short one.");
  });
});
