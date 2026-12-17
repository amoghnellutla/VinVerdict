import { describe, expect, it } from "vitest";
import { routeMessage } from "./assistant/route";
import { decide } from "./decision";
import { EMPTY_REPORT } from "./history-report";
import { parseListing } from "./listing/parse";
import { checkReplies } from "./seller-replies";

// Dec 16 review, Part I §2-3 and VV-001 to VV-005: the same demand, raw or with "Seller said:", must give the same
// warning in the follow-up box; a buyer's question and a denial must not.
const AD = parseListing("2017 Honda Accord EX-L\n$13,900\n98,000 miles\nPrivate seller in Princeton, NJ. Clean title, no accidents.");
const levelOf = (reply: string) =>
  decide({ hits: checkReplies(reply, AD), kind: "text", hasVin: false, hasPrice: true, decoded: false, recalls: null, report: EMPTY_REPORT, checklist: {}, listingStatesHistory: false, priced: false, price: null }).level;
const ids = (reply: string) => checkReplies(reply, AD).map((h) => h.id).sort();

const DEMANDS = [
  "Send $150 via Zelle to hold it before you see it.",
  "send $150 via zelle to hold it before you see it",
  "Send $150 via Zelle\nto hold it before you see it.",
  "I need a hundred bucks to pencil you in. I’ll share the pickup address once that clears.",
  "Put 150 on my Cash App and I’ll drop the pin for tomorrow",
  "Mándame $200 por Zelle para apartarla antes de verla. Después te paso la dirección.",
  "Can you Venmo me $100 first? Then I'll text you the address.",
];

describe("a seller's demand, raw or attributed", () => {
  it.each(DEMANDS)("routes as the seller's words, with the same Stop: %s", (text) => {
    const raw = routeMessage(text, null);
    expect(raw.kind).toBe("said");
    expect(raw.kind === "said" && raw.demand).toBeTruthy();
    expect(raw.kind === "said" && raw.facts).toEqual([]);
    expect(routeMessage(`Seller said: ${text}`, null).kind).toBe("said");
    expect(ids(text)).toEqual(ids(`Seller said: ${text}`));
    expect(levelOf(text)).toBe("stop");
    expect(checkReplies(text, AD).find((h) => h.action === "hide")?.quote).toBeTruthy();
  });

  it("VV-003: a buyer's question gets an answer, not a seller finding", () => {
    const r = routeMessage("Do you think sending $150 via Zelle is safe?", null);
    expect(r.kind).not.toBe("said");
  });
  it("VV-005: a denial raises nothing", () => {
    expect(routeMessage("I will never ask you to send a deposit.", null)).not.toMatchObject({ demand: expect.anything() });
    expect(levelOf("I will never ask you to send a deposit.")).not.toBe("stop");
  });
  it("§2: no deposit, Zelle after seeing the car: no Stop", () => {
    expect(levelOf("No deposit required. Zelle is fine after you see the car and sign the title.")).not.toBe("stop");
  });
  it("VV-008: both readings in one sentence: the quote holds the disputed one", () => {
    const hit = checkReplies("The dash shows 98,000 miles but the real mileage is 198,000 miles since the cluster was swapped.", AD).find((h) => h.id === "msg-story-miles");
    expect(hit?.quote).toContain("198,000");
  });
  it("VV-017: the Stop stays after small talk and a lower price", () => {
    expect(levelOf(["Send $150 by Zelle to hold it before you see it.", "Sure, tomorrow at 4pm works. The car is blue.", "I can do $13,500 instead."].join("\n"))).toBe("stop");
  });
});
