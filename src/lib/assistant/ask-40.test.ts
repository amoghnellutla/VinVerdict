/**
 * The 40 questions a buyer really types (measured 2026-12-31), on three cars with fixed facts
 * (fixtures/ask-cars.json: made-up sellers, no VINs): a fair one, a cheap one with high miles, one with a reported
 * accident. Each is judged on where it goes, its first sentence, and words it may never have. Offline, with no AI:
 * this is what everyone sees, visitors included, before or without the AI's why.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_RULES } from "@/lib/rules/rules";
import { answerIntent, type PageContext } from "./answers";
import { askFacts, sellFacts } from "./ask-facts";
import { asReply, directAnswer, milesView, starters, unknownAnswer } from "./direct";
import { routeMessage } from "./route";
import type { Topic } from "./topics";

// The facts on file were written on this day: "miles a year" counts from today, and on 2027-01-02 it moved without them.
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-31T17:00:00Z") }); });
afterAll(() => { vi.useRealTimers(); });

type Id = "fair" | "cheap" | "bad";
const raw = JSON.parse(readFileSync("src/lib/assistant/fixtures/ask-cars.json", "utf8")) as Record<Id, PageContext>;
const cars = Object.fromEntries(Object.entries(raw).map(([id, c]) => [id, { ...c, rules: DEFAULT_RULES }])) as Record<Id, PageContext>;
/** A visitor has no rules of his own, and none of the facts written from them. */
const visitor = (c: PageContext): PageContext => ({ ...c, rules: null, facts: c.facts?.filter((f) => !f.id.startsWith("rule:")) });

type Row = [car: Id, question: string, route: string, topic: Topic, lead: RegExp];
const ROWS: Row[] = [
  ["fair", "is this worth 13k?", "intent", "amount", /^A fair price: \$13,000 is inside the fair range \(\$12,400–\$14,900\)\. But don't pay until its title and accident history are confirmed\.$/],
  ["fair", "whats the catch", "intent", "catch", /^Two things so far: the hybrid battery is past Honda's 8-year\/100,000-mile battery warranty; and its title and accident history aren't confirmed yet\.$/],
  ["fair", "how much should i offer", "intent", "offer", /^Start at \$12,700, and don't go above \$13,495\.$/],
  ["fair", "is 130k miles too much", "intent", "miles", /^About normal for its age: 130,085 miles over about 10 years is about 13,000 a year/],
  ["fair", "will the battery die", "ai", "battery", /^Nobody can tell from records: the battery's health isn't known/],
  ["fair", "and how much is a new one", "intent", "battery-cost", /^Not known: .*replacement hybrid battery/],
  ["fair", "what do i say to dealer", "intent", "message", /^Send this/],
  ["fair", "is it ok that theres no carfax", "intent", "no-report", /^It's fine to look, not to pay/],
  ["fair", "whats it gonna cost me total to get it home", "ai", "total", /^About \$14,696 out the door in New York/],
  ["fair", "compare with the 2017 one for 9995", "ai", "compare", /^Can't pick from here: this page only knows this car \(\$13,495, 130,085 miles\)/],
  ["fair", "any known problems w this year", "intent", "breaks", /^Owners most often report the electrical system \(26\), brakes \(26\) and automatic emergency braking \(21\), out of 98/],
  ["fair", "should i just wait for a better one", "ai", "wait", /^You can wait: \$13,495 is inside the fair range/],
  ["fair", "how long will it last me", "intent", "longevity", /^Nobody can say: no record predicts how long it will last/],
  ["cheap", "why so cheap", "intent", "why-cheap", /^It's low but not strangely low: \$9,995 is near the bottom of the fair range \(\$9,800–\$13,200, low confidence\)/],
  ["cheap", "is 192k miles crazy", "intent", "miles", /^It's high: 192,910 miles over about 10 years is about 19,300 a year/],
  ["cheap", "should i drive 3 hrs for this", "ai", "trip", /^Not yet: its title and accident history aren't confirmed yet/],
  ["cheap", "what would make u say no", "ai", "walk-if", /^A branded title, any reported accident, or miles that don't match its records would make it a no/],
  ["cheap", "is the clean carfax thing real", "intent", "claim", /^Not proven yet: that's the ad's word/],
  ["cheap", "what breaks on these", "intent", "breaks", /^Owners most often report the electrical system \(26\)/],
  ["cheap", "and the brakes?", "ai", "part", /^Check them: the brakes are among the most reported problems, 26 of 98/],
  ["cheap", "is 9500 ok", "ai", "amount", /^A good opening offer: \$9,500 is what this page suggests starting at, against the \$9,995 asked\.$/],
  ["cheap", "dealer wont go under 9995, still worth it?", "intent", "firm", /^A fair price: \$9,995 is inside the fair range.*But don't pay until/],
  ["cheap", "what should i check when i go see it", "intent", "checklist", /^Four things first: the VIN plate against the title, the odometer against 192,910 miles/],
  ["cheap", "how much will it cost me a year to run", "intent", "running", /^The full yearly cost isn't known/],
  ["cheap", "was it a rental or fleet", "ai", "use", /^Not known: nothing here says how it was used/],
  ["cheap", "is this dealer legit", "intent", "dealer", /^Not confirmed: no scam sign was found in the ad, but nothing here verifies/],
  ["cheap", "why did this get dropped from my alerts", "ai", "alerts", /^The reason isn't on this page: it's next to this car on your Alerts page/],
  ["bad", "is this worth 8k?", "intent", "amount", /^No, not at \$8,000 or any price: an accident is reported \(Auto\.dev listing data\)/],
  ["bad", "how bad is the accident", "intent", "accident", /^Not known yet: Auto\.dev listing data reports 1 accident, but not how bad it was\.$/],
  ["bad", "ad says no accidents tho", "dispute", "dispute", /^The ad does say that, but Auto\.dev's listing data reports 1 accident/],
  ["bad", "would u still buy it if they drop the price", "intent", "drop-price", /^No: a lower price doesn't change it, because an accident is reported/],
  ["bad", "how much should i offer with the accident", "intent", "offer", /^Nothing, by your rules: an accident is reported.*start at \$7,700 and don't go above \$7,995, before the \$699 fee\.$/],
  ["bad", "what do i text them", "ai", "message", /^You don't need to: an accident is reported.*send this:$/],
  ["bad", "is the battery warranty still good", "ai", "battery-warranty", /^No: it's past Toyota's 8-year\/100,000-mile battery warranty \(175,865 miles is 75,865 over the limit\)\.$/],
  ["bad", "whats the worst thing that could happen", "ai", "worst", /^The worst case is that the reported accident was serious/],
  ["bad", "is the 699 fee normal", "intent", "fee", /^Can't say if \$699 is normal/],
  ["bad", "which is better this or the 2017 accord", "ai", "compare", /^Not this one: an accident is reported/],
  ["bad", "will it pass inspection in nj", "ai", "outcome", /^Not known: nobody has inspected it/],
  ["bad", "just tell me yes or no", "ai", "yes-no", /^No: an accident is reported/],
  ["bad", "ok so what should i do next", "intent", "next", /^Move on: an accident is reported/],
];

/** No answer calls a car safe or clean, shrugs, prices what no source prices, or leaks a bug. */
const NEVER = /didn't understand|\bis (?:safe|clean)\b|\bsafe to buy\b|\bproblem-free\b|\bguarantee|\bkelley\b|\bkbb\b|\bcostly\b|\bexpensive repair|undefined|\bNaN\b|\bnull\b|\[object/i;
const dollars = (t: string) => [...t.matchAll(/\$(\d[\d,]*)/g)].map((m) => Number(m[1].replace(/,/g, "")));

/** The conversation so far on that car, so "and how much is a new one" has its battery question. */
const before = (i: number) => ROWS.slice(0, i).filter((r) => r[0] === ROWS[i][0]).map((r) => r[1]).slice(-4);
const said = (q: string, c: PageContext, b: string[], disputed: boolean) => directAnswer(q, c, b, disputed);

describe("the 40 questions, answered by code", () => {
  it("are 40", () => expect(ROWS).toHaveLength(40));

  it.each(ROWS.map((r, i) => [i + 1, ...r] as const))("%i. (%s) %s", (n, car, question, route, topic, lead) => {
    const c = cars[car];
    const r = routeMessage(question, null);
    expect(r.kind).toBe(route);
    // Asked, not told: nothing in it changes the page.
    expect(r).not.toHaveProperty("facts");
    const d = said(question, c, before(n - 1), route === "dispute")!;
    expect(d.topic).toBe(topic);
    expect(d.lead).toMatch(lead);
    const all = [d.lead, ...d.points, d.next ?? ""].join("\n");
    expect(all).not.toMatch(NEVER);
    expect(d.lead.split(/\s+/).length).toBeLessThanOrEqual(46);
    expect(all.split(/\s+/).length).toBeLessThanOrEqual(110);
    // One next step, or the page's own message to send.
    expect(d.next || topic === "next").toBeTruthy();
    // Every amount is the page's, his own, or the two added up (price and fee).
    const own = new Set([...dollars(JSON.stringify(c)), ...[c.price, c.dealerFee, c.price! + (c.dealerFee ?? 0), c.estimate?.low, c.estimate?.high, c.estimate?.open, c.estimate?.walk, Math.round(c.otd!.total), c.otd!.inspection, c.perYear?.total], 13_000, 8_000]);
    for (const x of dollars(all)) expect(own, `$${x}`).toContain(x);
  });

  it("a visitor gets a first sentence for every one, with nothing about rules he never set", () => {
    ROWS.forEach(([car, q, route], i) => {
      const d = said(q, visitor(cars[car]), before(i), route === "dispute");
      expect(d?.lead, q).toBeTruthy();
      expect([d!.lead, ...d!.points].join(" "), q).not.toMatch(/\byour (?:no-accidents |clean-title )?rules?\b/i);
      expect([d!.lead, ...d!.points, d!.next ?? ""].join(" "), q).not.toMatch(NEVER);
    });
  });
  it("and no car with an accident reported or a title not known gets a plain yes", () => {
    for (const c of Object.values(cars)) for (const q of ["just tell me yes or no", "should i buy it", "is it worth it", "is it a good deal"]) expect(directAnswer(q, c)?.lead, q).toMatch(/^(?:No|Not|Maybe)\b/);
  });
});

describe("other ways people ask (none of these were in the 40)", () => {
  it.each([
    ["bad", "should i walk away", /^Pass on this one: an accident is reported/],
    ["cheap", "should i just walk away", /^Not yet: nothing on record rules it out, but its title and accident history aren't confirmed yet\.$/],
    ["cheap", "they want a deposit to hold it, ok?", /^No: don't send a deposit/],
    ["fair", "is it ok to zelle them $500", /^No: don't send a deposit/],
    ["cheap", "can i get it for 9k", /^It's a low first offer: \$9,000 is \$500 under/],
    ["cheap", "would you pay 10k for it", /^It's fair but more than you should pay/],
    ["fair", "is this a rip off", /^The price is fair: \$13,495 is inside the fair range.*, but its title and accident history aren't confirmed yet\.$/],
    ["cheap", "is the price negotiable", /^Start at \$9,500/],
    ["cheap", "does the transmission go out on these", /transmission/],
    ["fair", "does the title transfer cost extra", /^About \$14,696 out the door/],
  ] as const)("(%s) %s", (car, q, lead) => {
    const d = directAnswer(q, cars[car]);
    expect(d?.lead).toMatch(lead);
    expect([d!.lead, ...d!.points, d!.next].join(" ")).not.toMatch(NEVER);
  });
});

describe("what's told and what's asked", () => {
  it.each(["ad says no accidents tho", "the listing says clean title", "website said 1 owner", "the ad says it has a clean carfax"])("a dispute, never a fact: %s", (q) => expect(routeMessage(q, null)).toEqual({ kind: "dispute" }));
  it.each(["is 9500 ok", "is 9,500 a fair price", "should i pay 9500", "would 9500 be too low", "whats 9500 like for this", "so is the price of 9,500 ok", "ok would they take 9,500", "hey is 126k miles a lot"])("asked, never saved: %s", (q) => expect(routeMessage(q, null)).not.toHaveProperty("facts"));
  it("a price that's stated is still taken as one", () => {
    expect(routeMessage("they're asking 9,500", null)).toMatchObject({ kind: "facts", facts: [{ kind: "price", value: 9500 }] });
    expect(routeMessage("it has 126k miles", null)).toMatchObject({ kind: "facts", facts: [{ kind: "miles", value: 126_000 }] });
  });
  it("the ad's word on the price or the miles changes nothing and says how to", () => expect(directAnswer("the ad says 9,000", cars.cheap, [], true)?.points.join(" ")).toContain("say it as yours"));
  it.each(["hi", "thanks!", "ok", "lol", "asdf qwe zzz", "tell me a joke", "whats the weather tomorrow"])("small talk, no AI spent: %s", (q) => expect(routeMessage(q, null).kind).toBe("small-talk"));
  it.each(["how many keys should i get with it", "does it have apple carplay", "pay cash or finance?", "should i get an extended warranty", "can i ship it instead of driving there", "check engine light came on during the test drive, still buy it?", "whos had it before", "is rust a thing on these"])(
    "nothing on the page answers it, so it isn't answered as something else: %s",
    (q) => {
      expect(routeMessage(q, null)).toEqual({ kind: "ai" });
      expect(directAnswer(q, cars.fair)).toBeNull();
      const u = unknownAnswer(cars.fair, false);
      expect(u.text).toBe("Not known from this check.");
      expect(u.points.join(" ")).toContain("Put the question to the seller");
      expect(u.step).toBeTruthy();
    },
  );
});

describe("the page and the answers give the same numbers", () => {
  it("miles a year: one rule, in the answer, the page section and the facts the AI reads", () => {
    for (const c of Object.values(cars)) {
      const per = milesView(c)!.per.toLocaleString("en-US");
      expect(directAnswer("is that too many miles?", c)?.lead).toContain(`about ${per} a year`);
      expect(answerIntent("miles", c).text + answerIntent("miles", c).points.join(" ")).toContain(per);
      const facts = askFacts(c, "is that too many miles?").filter((f) => /miles a year \(the US average/.test(f.text));
      expect(facts).toHaveLength(1);
      expect(facts[0].text).toContain(per);
    }
  });
  it("owner complaints: the same source and counts everywhere", () => {
    for (const c of Object.values(cars)) {
      const f = askFacts(c, "what breaks?").filter((x) => /complaints? to NHTSA|report .* to NHTSA/i.test(x.text));
      expect(f.map((x) => x.id)).toEqual(["complaints"]);
      const top = c.problems.top[0];
      expect(f[0].text).toContain(`${c.problems.complaints} owner complaints to NHTSA about the ${c.problems.who}`);
      expect(directAnswer("what breaks on these", c)?.lead).toMatch(new RegExp(`\\(${top.count}\\).*out of ${c.problems.complaints} owner complaints`));
    }
  });
});

describe("the facts a question is answered from", () => {
  it("carry what the page shows, each with its trust, and a list of what isn't known", () => {
    const facts = askFacts(cars.bad, "is it worth it");
    const by = (id: string) => facts.find((f) => f.id === id);
    expect(by("cost:out-the-door")?.text).toContain("$9,551");
    expect(by("cost:out-the-door")?.trust).toBe("computed");
    expect(by("complaints")?.trust).toBe("official");
    expect(by("seller")).toMatchObject({ trust: "ad" });
    expect(by("inspect")?.text).toMatch(/^To check at the inspection/);
    for (const id of ["title", "damage", "use", "condition", "prices", "market", "dealer", "fee"]) expect(by(`unknown:${id}`)?.text, id).toMatch(/^Not known: /);
    // An accident is reported, so that isn't on the not-known list; how bad it was is.
    expect(by("unknown:accidents")).toBeUndefined();
    expect(facts.length).toBeLessThanOrEqual(60);
    expect(new Set(facts.map((f) => f.id)).size).toBe(facts.length);
  });
  it("leave out the buyer's rules, offer and walk-away for someone selling the car", () => {
    expect(sellFacts({ ...cars.fair, sell: { private: null } as never }, "whats it worth").some((f) => /walk away|Your rule/i.test(f.text))).toBe(false);
  });
});

describe("the four starters", () => {
  const scam = { ...cars.fair, trust: { stops: ["Gift card payment"], checks: [] } };
  const unpriced = { ...cars.fair, price: null, estimate: null };
  it("fit the car", () => {
    expect(starters(cars.bad)).toEqual(["How bad is the accident?", "Is it worth $7,995?", "Would a lower price fix it?", "Is the $699 fee normal?"]);
    expect(starters(cars.cheap)).toEqual(["Why so cheap?", "Is it worth $9,995?", "What should I offer?", "Is 193k miles too much?"]);
    expect(starters(scam)[0]).toBe("Is this a scam?");
    expect(starters(scam).join(" ")).not.toContain("offer");
    expect(starters(unpriced).join(" ")).not.toContain("$");
  });
  it("are four, short, and answered without the AI", () => {
    for (const c of [cars.fair, cars.cheap, cars.bad, scam, unpriced, visitor(cars.bad)]) {
      const s = starters(c);
      expect(new Set(s).size).toBe(4);
      for (const q of s) {
        expect(q.length, q).toBeLessThanOrEqual(30);
        const r = routeMessage(q, null);
        const d = directAnswer(q, c);
        const text = d ? asReply(d).text : r.kind === "intent" ? answerIntent(r.intent, c, q).text : "";
        expect(text, q).toBeTruthy();
      }
    }
  });
});

describe("a listing that looks like a scam, or miles in dispute", () => {
  it("gets no price, trip or offer", () => {
    const c = { ...cars.cheap, trust: { stops: ["Gift card payment"], checks: [] } };
    for (const q of ["is 9500 ok", "how much should i offer", "should i drive 3 hrs for this", "just tell me yes or no", "why so cheap"]) expect(directAnswer(q, c)?.lead, q).toMatch(/^No: this listing has a serious warning sign \(gift card payment\)/);
  });
  it("gets no fair price while the miles are disputed", () => {
    const c = { ...cars.cheap, priceHold: "The miles are disputed" };
    for (const q of ["is 9500 ok", "how much should i offer", "is this worth it"]) {
      const d = directAnswer(q, c)!;
      expect(d.lead, q).toMatch(/^Can't say yet: the miles are disputed/);
      expect(`${d.lead} ${d.points.join(" ")}`).not.toMatch(/\$9,800|\$13,200|\$9,500/);
    }
  });
});
