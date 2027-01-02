import { describe, expect, it } from "vitest";
import { answerCars, carsStarters, compareCars, meaningOf, NO_QUERY, readCars, readCarsQuestion, type AskedCar, type CarsQuery } from "./cars";
import { carsMessages, checkCarsRead, cleanQuery } from "./cars-ai";

const NOW = new Date("2026-12-31T12:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
/** An invented car: nothing on record, seen today, under no pressure of price. */
const car = (key: string, o: Partial<AskedCar> = {}): AskedCar => {
  const c = {
    key, vin: `4T1BD1FK0GU${key.padStart(6, "0")}`, name: "2016 Toyota Camry Hybrid LE", year: 2016, model: "Camry Hybrid", trim: "LE", color: "Midnight Black Metallic", city: "Trenton", state: "NJ", away: 30, price: 11_000, miles: 90_000,
    facts: ["90,000 mi"], under: 0.02, section: "investigating" as const, group: null, first: false, rank: Number(key) || 0, high: false, holds: ["Title not confirmed"], title: "unknown" as const, accidents: "unknown" as const, oneOwner: false, stale: false, heavy: false, private: false, found: ago(5),
    next: "The next deep check looks for a record", free: null, url: `https://example.com/${key}`, site: "Example", report: `/reports/car?vin=${key}`, ...o,
  };
  return { ...c, cost: o.cost ?? c.price, money: o.money ?? `$${c.price.toLocaleString("en-US")}`, cities: o.cities ?? (c.city ? [c.city] : []), states: o.states ?? (c.state ? [c.state] : []) };
};
const POOL = [
  car("1"),
  car("2", { name: "2015 Honda Accord Hybrid EX-L", year: 2015, model: "Accord Hybrid", trim: "EX-L", color: "White", city: "Orlando", state: "FL", cities: ["Orlando", "Miami"], states: ["FL"], price: 9_190, cost: 9_689, under: 0.23, away: 900, holds: ["Price is unusually low, and its title isn't on record yet", "Title not confirmed", "The dealer's fee isn't stated"] }),
  car("3", { name: "2017 Honda Accord Hybrid Touring", year: 2017, model: "Accord Hybrid", trim: "Touring", color: "Grey", city: "Houston", state: "TX", price: 12_500, miles: 60_000, title: "record", accidents: "none", oneOwner: true, section: "waiting", holds: ["Asks more than three quarters of the cars like it"], under: -0.1, away: 1_400, found: ago(0.3) }),
  car("4", { price: 6_500, stale: true, under: 0.4, away: 5, city: "Newark", holds: ["Not confirmed since Dec 20, 2:05 PM: that doesn't mean it sold"] }),
  car("5", { section: "excluded", holds: ["A record says its title is branded"], title: "bad", price: 5_000, city: "Dallas", state: "TX" }),
  car("6", { name: "2013 Toyota Camry Hybrid XLE", year: 2013, trim: "XLE", private: true, vin: null, price: 7_900, miles: 140_000, city: "Edison", away: 12, holds: ["No VIN in the listing"], found: ago(0.5) }),
];
const ask = (q: string, was: CarsQuery | null = null, pool = POOL) => {
  const query = readCarsQuestion(q, pool, was);
  return { query, a: query && answerCars(query, pool, NOW) };
};
const keys = (q: string) => ask(q).a?.rows.map((r) => r.key);

describe("a question as a query", () => {
  it.each<[string, Partial<CarsQuery>]>([
    ["cheapest camry under 120k miles", { models: ["Camry Hybrid"], maxMiles: 120_000, maxPrice: null, sort: "price" }],
    ["black camry hybrid 2015 to 2017 under $15,000", { models: ["Camry Hybrid"], minYear: 2015, maxYear: 2017, maxPrice: 15_000, colors: ["black"], trims: [] }],
    ["any cars in Texas under 12k?", { states: ["TX"], maxPrice: 12_000 }],
    ["accord touring in Miami", { cities: ["miami"], states: [], models: ["Accord Hybrid"], trims: ["Touring"] }],
    ["show me 2016+ camrys", { minYear: 2016, maxYear: null }],
    ["anything newer than 2016", { minYear: 2017 }],
    ["cars before 2015", { maxYear: 2014 }],
    ["anything within 200 miles of home", { within: 200, maxMiles: null, maxPrice: null }],
    ["between $8,000 and $12,000", { minPrice: 8_000, maxPrice: 12_000 }],
    ["which ones only need a title check", { title: "open", onlyTitle: true }],
    ["cars with a clean title on record", { title: "record" }],
    ["no accidents and one owner", { noAccidents: true, oneOwner: true }],
    ["what was found today?", { days: 1 }],
    ["found in the last 3 days", { days: 3 }],
    ["lowest mileage accord", { sort: "miles" }],
    ["best deal right now", { sort: "saving" }],
    ["private sellers near me", { seller: "private", sort: "near" }],
    ["how many accords have you found", { kind: "count" }],
    ["Why has nothing passed yet?", { kind: "empty" }],
    ["what are you waiting for", { kind: "empty" }],
    ["should i buy now or wait", { kind: "wait" }],
    ["why isn't the 2015 accord in Miami a pick?", { kind: "why", minYear: 2015, maxYear: 2015 }],
    ["tell me about the $9,689 accord", { kind: "why", price: 9_689 }],
  ])("%s", (q, want) => expect(ask(q).query).toMatchObject(want));

  // What an independent reviewer got wrong answers to on 2026-12-31.
  it.each<[string, Partial<CarsQuery>, string[]]>([
    ["accord under 100,000 miles", { maxMiles: 100_000, maxPrice: null }, []],
    ["accords under 90,000 mi and under 14k", { maxMiles: 90_000, maxPrice: 14_000 }, []],
    ["accord under 10", { maxPrice: 10_000 }, []],
    ["camry less then 9k", { maxPrice: 9_000 }, []],
    ["camry under 2 dollars", { maxPrice: null, maxMiles: null }, ["under 2", "dollars"]],
    ["camry 12k or less", { maxPrice: 12_000 }, []],
    ["camry under 13 grand", { maxPrice: 13_000 }, []],
    ["camrys sub 100k", { maxMiles: 100_000, maxPrice: null }, []],
    ["15 accord", { minYear: 2015, maxYear: 2015 }, []],
    ["'16 camry", { minYear: 2016, maxYear: 2016 }, []],
    ["2 owner accords", { oneOwner: false, minYear: null }, ["2 owner"]],
    ["camry over 200k miles", { maxMiles: null, minPrice: null }, ["over 200k miles"]],
    ["camry with 80k miles", { maxMiles: null, price: null }, ["80k miles"]],
    ["cars over 12k", { minPrice: 12_000, maxPrice: null }, []],
    ["why is the 9190 one so cheap", { kind: "why", price: 9_190, sort: "closest" }, []],
    ["accord touring in texas", { trims: ["Touring"], states: ["TX"] }, []],
    ["camry xle in nj", { trims: ["XLE"], states: ["NJ"] }, []],
    ["camry le", { trims: ["LE"] }, []],
    ["accord but not touring", { trims: [], not: ["trim:Touring"] }, []],
    ["anything but a camry", { models: [], not: ["model:Camry Hybrid"] }, []],
    ["not from a dealer", { seller: "private" }, []],
    ["no private sellers please", { seller: "dealer" }, []],
    ["camrys outside of texas", { models: ["Camry Hybrid"], states: [], not: ["state:TX"] }, []],
    ["accords that aren't black", { models: ["Accord Hybrid"], colors: [], not: ["color:black"] }, []],
    ["accord, not black or white, not in houston", { colors: [], cities: [], not: ["color:black", "color:white", "city:houston"] }, []],
    ["i don't want a 2015 accord in nj, not 2015", { not: ["year:2015"], states: ["NJ"], minYear: null, models: ["Accord Hybrid"] }, []],
    ["camry with no dealer fee", { seller: null, not: [] }, ["fee"]],
    ["why isn't the miami accord a pick", { kind: "why", cities: ["miami"], not: [] }, []],
    ["accord less than 5 years old", { maxPrice: null }, ["5 years"]],
    ["camry within 3 hours of me", { maxPrice: null, within: null }, ["3 hours"]],
    ["camry in washington dc", { states: ["DC"] }, []],
    ["camry in kansas city", { states: [] }, ["kansas city"]],
    ["accord fewer than 130,000 miles", { maxMiles: 130_000 }, []],
    ["camry 8-10k", { minPrice: 8_000, maxPrice: 10_000 }, []],
    ["10k to 12k accords", { minPrice: 10_000, maxPrice: 12_000 }, []],
    ["17 or 18 camry", { minYear: 2017, maxYear: 2018 }, []],
    ["exl accord", { trims: ["EX-L"] }, []],
    ["camry hybrid le or xle", { trims: ["XLE", "LE"] }, []],
    ["accord nothing over 12k", { maxPrice: 12_000, minPrice: null }, []],
    ["camry no older than 2016", { minYear: 2016, maxYear: null }, []],
    ["accord not newer than 2016", { minYear: null, maxYear: 2016 }, []],
    ["i dont want a dealer, accord under 11k", { models: ["Accord Hybrid"], seller: "private", not: [], maxPrice: 11_000 }, []],
    ["accord ex-l under 12k", { trims: ["EX-L"] }, []],
    ["neither black nor white accord", { colors: [], not: ["color:black", "color:white"] }, []],
    ["camry minus the white ones", { colors: [], not: ["color:white"] }, []],
    ["non-white camry xle", { trims: ["XLE"], not: ["color:white"] }, []],
    ["accords excluding ones over 150k miles", { maxMiles: 150_000 }, []],
    ["camry with no title issues", { title: "record" }, []],
    ["any car except 2013s", { minYear: null, not: ["year:2013"] }, []],
    ["not in texas, florida or nj", { states: [], not: ["state:TX", "state:FL", "state:NJ"] }, []],
    ["which passed", { kind: "empty" }, []],
    ["camry not before 2017", { minYear: 2017, maxYear: null, not: [] }, []],
    ["accord not after 2015", { minYear: null, maxYear: 2015 }, []],
    ["camry nothing under 10k", { minPrice: 10_000, maxPrice: null }, []],
    ["no camry over 9k", { models: ["Camry Hybrid"], maxPrice: 9_000, minPrice: null, not: [] }, []],
    ["accord never over 130k miles", { maxMiles: 130_000, maxPrice: null }, []],
    ["camry, white excluded", { models: ["Camry Hybrid"], colors: [], not: ["color:white"] }, []],
    ["leave out the accords", { models: [], not: ["model:Accord Hybrid"] }, []],
    ["camry in nj or pa but not newark", { states: ["NJ", "PA"], not: ["city:newark"] }, []],
    ["accord not under 10k", { minPrice: 10_000, maxPrice: null }, []],
    ["is the title clean on the cheapest accord", { kind: "title", title: null, sort: "price" }, []],
    ["accords in or", { states: ["OR"] }, []],
    ["accord in ma or ct", { states: ["CT", "MA"] }, []],
    ["black or white accord", { colors: ["black", "white"] }, []],
    ["2015 or 2016 cars", { minYear: 2015, maxYear: 2016 }, []],
    ["2013 or 2017 cars", { minYear: 2013, maxYear: 2017, not: ["year:2014", "year:2015", "year:2016"] }, []],
    ["nothing after 2016, accord", { models: ["Accord Hybrid"], minYear: null, maxYear: 2016, maxPrice: null }, []],
    ["nothing older than 2016, camry", { models: ["Camry Hybrid"], minYear: 2016, minPrice: null }, []],
    ["accord nothing after 2016", { maxYear: 2016 }, []],
    ["2016 camry or 2017 camry", { minYear: 2016, maxYear: 2017, models: ["Camry Hybrid"] }, []],
    ["2015 accord or 2017 camry", { minYear: 2015, maxYear: 2015 }, ["2017"]],
    ["no camrys, accord over 9k", { models: ["Accord Hybrid"], not: ["model:Camry Hybrid"], minPrice: 9_000 }, []],
    ["not a camry, accord under 9k", { models: ["Accord Hybrid"], not: ["model:Camry Hybrid"], maxPrice: 9_000 }, []],
    ["no accord with over 120k miles", { models: ["Accord Hybrid"], not: [], maxMiles: 120_000 }, []],
    ["at least 2016", { minYear: 2016, maxYear: null }, []],
    ["should i buy the cheapest accord today", { days: null, sort: "price" }, []],
    ["anything good near houston", { cities: ["houston"], sort: "closest" }, []],
    ["did the miami one sell", { kind: "there", cities: ["miami"] }, []],
    ["toyotas under 12k", { models: ["Camry Hybrid"], maxPrice: 12_000 }, []],
    ["accord or camry with leather in texas", { models: ["Camry Hybrid", "Accord Hybrid"], states: ["TX"] }, ["leather"]],
  ])("%s", (q, want, left) => {
    const r = readCars(q, POOL);
    expect({ ...r.query, models: [...(r.query?.models ?? [])].sort().reverse() }).toMatchObject({ ...want, ...(want.models ? { models: [...want.models].sort().reverse() } : {}) });
    expect(r.left).toEqual(left);
  });

  it("what's ruled out is left out, and counted that way", () => {
    expect(ask("anything but a camry").a!.rows.every((r) => !/Camry/.test(r.name))).toBe(true);
    expect(ask("anything but a camry").a!.meaning).toBe("not Camry Hybrid");
    expect(ask("how many passed").a!.text).toContain("passed every check");
    expect(ask("is the title clean on the cheapest accord").a!.text).toMatch(/^The title of the 201\d Honda Accord/);
  });

  it("a follow-up can ask for what the one before ruled out", () => {
    const go = (a: string, b: string) => readCars(b, POOL, readCars(a, POOL).query).query;
    expect(go("camry not black under 12k", "what about black")).toMatchObject({ colors: ["black"], not: [], maxPrice: 12_000 });
    expect(go("camry not in texas", "what about in texas")).toMatchObject({ states: ["TX"], not: [] });
    expect(go("black camry", "and not black")).toMatchObject({ colors: [], not: ["color:black"] });
    expect(go("camry under 12k", "any with less miles")).toMatchObject({ models: ["Camry Hybrid"], maxPrice: 12_000, sort: "miles" });
    const pool = [...POOL, { ...POOL[0], key: "nc", color: null }];
    expect(answerCars(readCars("camrys that aren't black", pool).query!, pool, NOW).text).toMatch(/One of them doesn't|\d of them (?:don't|doesn't) state a color\./);
  });

  it("the AI can't turn a question round", () => {
    for (const [q, r] of [["any with accidents", { noAccidents: true }], ["any with a dirty title", { title: "record" }], ["any salvage ones", { title: "record" }], ["2 owner cars", { oneOwner: true }], ["pricier than 20k", { maxPrice: 20_000 }], ["not from a dealer", { seller: "dealer" }], ["camrys that aren't in tx, any", { states: ["TX"] }], ["anywhere but florida", { states: ["FL"] }], ["anything but a camry", { models: ["Camry Hybrid"] }]] as const)
      expect(checkCarsRead({ kind: "list", ...r }, q, POOL), q).toBeNull();
  });

  it("a short question goes on from the one before", () => {
    const first = ask("camry under 12k").query;
    expect(ask("anything in Alaska", first).query).toMatchObject({ models: [], maxPrice: null, states: ["AK"] });
    expect(ask("cheapest?", first).query).toMatchObject({ models: ["Camry Hybrid"], maxPrice: 12_000, sort: "price" });
  });

  it("an ordinary word is never a state, and a question about something else isn't read", () => {
    expect(ask("which one is ok for me in the city").query?.states ?? []).toEqual([]);
    for (const q of ["which has the best warranty", "hello"]) expect(ask(q).query).toBeNull();
    expect(readCars("is toyota more reliable", POOL).left).toEqual(["reliable"]);
  });

  it("what's ruled out is never what's asked for", () => {
    for (const [q, part] of [["camry that's not black", "black"], ["accords except in Texas", "state:TX"]] as const) {
      expect(ask(q).query ?? NO_QUERY).toMatchObject({ colors: [], states: [], seller: null });
      expect(readCars(q, POOL).query?.not.join()).toMatch(new RegExp(part, "i"));
    }
    expect(ask("no accidents, not in Texas").query).toMatchObject({ noAccidents: true, states: [] });
  });

  it("a follow-up keeps what came before it; a new question doesn't", () => {
    const first = ask("cheapest camry under $12,000").query;
    expect(ask("what about in Texas?", first).query).toMatchObject({ models: ["Camry Hybrid"], maxPrice: 12_000, states: ["TX"], sort: "price", kind: "list" });
    expect(ask("accords in Texas", first).query).toMatchObject({ models: ["Accord Hybrid"], maxPrice: null, sort: "closest" });
  });

  it("what it couldn't look up is said, words side by side together", () => {
    const left = (q: string) => readCars(q, POOL).left;
    expect(left("camry with leather seats and a sunroof under 12k")).toEqual(["leather seats", "sunroof"]);
    expect(left("2015 accord in San Diego")).toEqual(["San Diego"]);
    for (const q of ["Which car should I look at first?", "cheapest camry under 120k miles", "why isn't the 2015 accord in Miami a pick?", "gray accords", `what about ${POOL[0].vin}`]) expect(left(q), q).toEqual([]);
  });
});

describe("the answer", () => {
  it("one car: why it's held, that a low price is a question, and its next step", () => {
    const a = ask("why isn't the 2015 accord in Miami a pick?").a!;
    expect(a.text).toBe("The 2015 Honda Accord Hybrid EX-L isn't on Best so far because of this: price is unusually low, and its title isn't on record yet. It asks 23% under a typical price, so check its title before anything else.");
    expect(a.points).toEqual(["The dealer's fee isn't stated."]);
    expect(a.rows[0].next).toBe("The next deep check looks for a record.");
    expect(ask("tell me about the $9,689 accord").a!.rows.map((r) => r.key)).toEqual(["2"]);
  });

  it("why about \"the cheapest one\" is about that car, not the whole board", () => {
    expect(ask("why isn't the cheapest one a pick").a!.rows.map((r) => r.key)).toEqual(["6"]);
    expect(ask("whats wrong with the cheapest accord").a!.rows.map((r) => r.key)).toEqual(["2"]);
  });

  it("whether one sold: only what the last searches showed", () => {
    expect(ask("did the miami one sell").a!.text).toBe("The 2015 Honda Accord Hybrid EX-L was still listed in the last day, at $9,190.");
    expect(ask("is the camry in newark still available").a!.text).toBe("The 2016 Toyota Camry Hybrid LE wasn't seen in the last day, so it may have sold. Open its listing to check.");
  });

  it("a ruled-out car is never offered, only counted, and explained when asked for", () => {
    expect(keys("cheapest camry")).not.toContain("5");
    expect(ask("cheapest camry").a!.text).toContain("1 more is ruled out");
    expect(ask("cars in Dallas").a!.text).toBe("The only match is ruled out.");
    expect(ask("why isn't the camry in Dallas a pick").a!.text).toBe("The 2016 Toyota Camry Hybrid LE is ruled out: a record says its title is branded.");
  });

  it("a car not seen lately comes last, and nothing else is then called the cheapest or nearest of all", () => {
    const a = ask("cheapest camry").a!;
    expect(a.rows.map((r) => r.key)).toEqual(["6", "1", "4"]);
    expect(a.text).toContain("Of the ones seen in the last day, the cheapest is the 2013 Toyota Camry Hybrid XLE at $7,900.");
    expect(a.text).toContain("gives no VIN, so nothing about it can be checked yet");
    expect(a.text).toContain("The one not seen in the last day comes last.");
    expect(ask("nearest camry").a!.text).toContain("Of the ones seen in the last day, the nearest is");
  });

  it("never says a car passed unless its decision does", () => {
    for (const q of ["which car should I look at first?", "best deal right now", "any cars in Texas", "which one should i buy"]) expect(ask(q).a!.text, q).not.toMatch(/passed every check\b(?! yet)/);
    const pool = [...POOL, car("9", { section: "best", holds: [], name: "2018 Toyota Camry Hybrid SE", stale: true })];
    const first = ask("which car should I look at first?", null, pool).a!;
    expect(first.text).toContain("Start with the 2018 Toyota Camry Hybrid SE at $11,000: it passed every check.");
    expect(first.rows[0]).toMatchObject({ key: "9", why: "It passed every check.", next: null });
    expect(ask("should i buy now or wait", null, pool).a!.text).toMatch(/^Look at the one on Best so far now/);
    expect(ask("should i buy now or wait").a!.text).toMatch(/^Wait, for now\. Nothing has passed every check yet, out of 5 cars still in the running\./);
  });

  it("counts add up, and why nothing passed names what holds the most", () => {
    expect(ask("how many cars").a).toMatchObject({ text: "6 cars found so far: 5 still in the running and 1 ruled out. None has passed every check yet.", points: ["Waiting for a better price: 1", "Still being checked: 4"] });
    expect(ask("why is best empty").a!.points[0]).toBe("Title not confirmed: 2 cars");
  });

  it("nothing found: says so, and what to leave out", () => {
    expect(ask("camry under $4,000").a).toMatchObject({ text: "None of the 6 cars found so far match that. Without the price limit there are 3 to look at.", rows: [] });
    expect(answerCars(NO_QUERY, [], NOW).text).toMatch(/^No cars have been found yet/);
  });

  it("two cars side by side, from their own figures", () => {
    const a = compareCars("2015 accord vs 2017 accord?", POOL, NOW)!.answer;
    expect(a.text).toBe("The 2015 Honda Accord Hybrid EX-L costs $2,811 less, but the 2017 Honda Accord Hybrid Touring has 30,000 fewer miles. None of them has passed every check yet.");
    expect(compareCars("compare the 2015 accord with the 2013 camry", POOL, NOW)!.answer.rows.map((r) => r.key)).toEqual(["2", "6"]);
    expect(compareCars("2019 accord vs 2017 accord", POOL, NOW)!.answer.text).toBe(`No car found so far that isn't ruled out matches "2019 accord", so there's nothing to compare it with.`);
    expect(compareCars("compare the cheapest camry and the cheapest accord", POOL, NOW)!.answer.rows.map((r) => r.key)).toEqual(["6", "2"]);
    expect(compareCars("which is better, a 2015 accord with leather or a 2016 camry", POOL, NOW)!.left).toEqual(["leather"]);
    for (const q of ["should i buy now or wait", "cheapest camry", "black or white", "accord in ma or ct", "is it better to buy private or dealer", "accord or camry under 10k"]) expect(compareCars(q, POOL, NOW), q).toBeNull();
  });

  it("no reported accidents: only cars with a dated report, what one still needs said on it, and unconfirmed ones only when asked for, still called that", () => {
    const pool = [
      car("11", { section: "look", accidents: "none", title: "record", holds: ["Its full price check hasn't run"], rank: 0 }),
      car("12", { group: "pending", accidents: "none", holds: ["The dealer's fee isn't stated"], rank: 1 }),
      car("13", { group: "pending", accidents: "none", high: true, miles: 240_000, holds: ["Title not confirmed"], rank: 2 }),
      car("14", { group: "unconfirmed", first: true, rank: 3, miles: 60_000, holds: ["Accident history unconfirmed"] }), car("15", { group: "unconfirmed", rank: 4, holds: ["Accident history unconfirmed"] }),
      car("16", { section: "excluded", accidents: "none", holds: ["A record says rental use"], rank: 5 }), car("17", { section: "excluded", accidents: "reported", holds: ["1 accident reported"], rank: 6 }),
    ];
    const q = "Which lower-mileage cars have no reported accidents?";
    const a = ask(q, null, pool);
    expect(readCars(q, pool).left).toEqual([]);
    expect(a.query).toMatchObject({ noAccidents: true, lowMiles: true, unconfirmed: null });
    expect(a.a!.rows.map((r) => [r.key, r.status])).toEqual([["11", "Have a look"], ["12", "No accidents reported, other checks pending"]]);
    expect(a.a!.text).toBe("1 car with no accidents reported is on Best so far or Have a look. 1 more has a report with no accidents and still needs something else: it's said on each. 1 is ruled out for other reasons.");
    expect(a.a!.text).not.toMatch(/accident-free/i);
    const more = ask("Show unconfirmed leads too", a.query, pool);
    expect(readCars("Show unconfirmed leads too", pool, a.query).left).toEqual([]);
    expect(more.a!.rows.map((r) => [r.key, r.status])).toEqual([["11", "Have a look"], ["12", "No accidents reported, other checks pending"], ["14", "History unconfirmed"], ["15", "History unconfirmed"]]);
    expect(cleanQuery(JSON.parse(JSON.stringify(more.query)))).toEqual(more.query);
    expect(ask("show unconfirmed leads", null, pool).a!.rows.map((r) => r.key)).toEqual(["14", "15"]);
    // None has a report: nothing is offered as one, and the way to the others is said.
    const none = ask(q, null, pool.slice(3, 5)).a!;
    expect(none.rows).toEqual([]);
    expect(none.text).toContain('No car found so far has a dated report that says no accidents were reported. 2 cars');
    expect(none.text).toContain('ask "Show unconfirmed leads too"');
  });
  it("the board's order is the answer's order, and the first unconfirmed one is never called a pick", () => {
    const pool = [car("21", { group: "unconfirmed", rank: 1, price: 5_000 }), car("20", { group: "unconfirmed", first: true, rank: 0, price: 12_000, holds: ["Accident history unconfirmed"] }), car("22", { rank: 2, price: 4_000 })];
    const a = ask("which car should I look at first?", null, pool).a!;
    expect(a.rows.map((r) => r.key)).toEqual(["20", "21", "22"]);
    expect(a.text).toContain("Its history is unconfirmed");
    expect(a.text).toContain("None of them has passed every check yet.");
  });
  it("the AI can't turn a question into one that lists unconfirmed cars as clean", () => {
    const r = checkCarsRead({ kind: "list", noAccidents: true, unconfirmed: "only" }, "which ones have no accidents", POOL);
    expect(r!.query).toMatchObject({ noAccidents: true, unconfirmed: null });
  });

  it("says what it looked up by, and starts from questions the cars can answer", () => {
    expect(meaningOf(ask("cheapest black camry in New Jersey under 12k").query!)).toBe("Camry Hybrid, black, New Jersey, up to $12,000, cheapest first");
    expect(carsStarters(POOL)).toEqual(["Which car should I look at first?", "Why has nothing passed yet?", "Which lower-mileage cars have no reported accidents?", "Cheapest Camry Hybrid"]);
    for (const q of carsStarters(POOL)) expect(ask(q).a, q).toBeTruthy();
    expect(carsStarters([])).toEqual([]);
  });
});

describe("the board's lists, asked about", () => {
  it("\"only ones with no accidents\" after the unconfirmed ones gives the cars with a record", () => {
    const pool = [car("21", { group: "unconfirmed", rank: 1 }), car("22", { group: "pending", accidents: "none", rank: 0 })];
    const first = readCars("show unconfirmed cars", pool).query;
    expect(first).toMatchObject({ unconfirmed: "only" });
    const a = answerCars(readCars("only ones with no accidents", pool, first).query!, pool, NOW);
    expect(a.rows.map((r) => r.key)).toEqual(["22"]);
    expect(a.meaning).not.toContain("unconfirmed");
  });
  it("which to look at first doesn't depend on how the cars were read: the board's own before any it doesn't list", () => {
    const [x, y, z] = [car("31", { group: "pending", accidents: "none", stale: true, rank: 1 }), car("32", { group: "unconfirmed", rank: 2 }), car("33", { rank: 3 })];
    for (const pool of [[x, y, z], [z, x, y], [y, z, x], [z, y, x]]) expect(answerCars(readCars("which car should I look at first?", pool).query!, pool, NOW).rows.map((r) => r.key)).toEqual(["31", "32", "33"]);
  });
});

describe("the AI only says what was asked", () => {
  it("is sent the question and names to choose from: no price, address, place or VIN of a car", () => {
    const sent = JSON.stringify(carsMessages("something roomy", POOL, null));
    for (const c of POOL) for (const t of [c.vin, c.url, c.money, c.city]) if (t) expect(sent).not.toContain(t);
  });

  it("a figure, a name or a word the question doesn't have is dropped", () => {
    const r = checkCarsRead({ kind: "list", models: ["Camry Hybrid", "Prius"], maxPrice: 12_000, maxMiles: 80_000, cities: ["Boston"], colors: ["red"], used: ["12 grand"], unread: ["roomy", "heated seats"], sort: "price" }, "a roomy one for about 12 grand", POOL)!;
    expect(r).toEqual({ query: { ...NO_QUERY, models: ["Camry Hybrid"], maxPrice: 12_000, sort: "price" }, unread: ["roomy"], used: ["12 grand"] });
    for (const bad of [null, "x", [], { kind: "none" }, { kind: "list" }, { kind: "list", models: ["Prius"] }]) expect(checkCarsRead(bad, "a prius", POOL)).toBeNull();
    expect(checkCarsRead({ kind: "list", models: ["Camry Hybrid"], colors: ["black"] }, "a camry, not black", POOL)!.query).toMatchObject({ models: ["Camry Hybrid"], colors: [] });
    expect(checkCarsRead({ kind: "list", models: ["Camry Hybrid"], states: ["TX"], maxPrice: 20_000, title: "record", noAccidents: true, oneOwner: true }, "camry over 20k, not in texas", POOL)!.query).toEqual({ ...NO_QUERY, models: ["Camry Hybrid"] });
    expect(checkCarsRead({ kind: "why" }, "how come", POOL)!.query.kind).toBe("empty");
  });

  it("a query from the page is cleaned: known fields, sizes and values only", () => {
    expect(cleanQuery({ ...NO_QUERY, maxPrice: 12_000 })).toEqual({ ...NO_QUERY, maxPrice: 12_000 });
    expect(cleanQuery({ kind: "drop", models: ["x".repeat(500), 4], maxPrice: "1", states: ["ZZ", "TX"], sort: "rm", extra: 1 })).toEqual({ ...NO_QUERY, states: ["TX"] });
    for (const bad of [null, undefined, "x", [1]]) expect(cleanQuery(bad)).toBeNull();
  });
});
