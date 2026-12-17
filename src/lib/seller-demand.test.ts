import { describe, expect, it } from "vitest";
import { moneyBeforeViewing } from "./seller-demand";

// The Dec 16 review's seller messages (§2, VV-001 to VV-005) and the innocent look-alikes.
describe("moneyBeforeViewing", () => {
  it.each([
    ["Send $150 via Zelle to hold it before you see it.", 150, "reservation"],
    ["send $150 via zelle to hold it before you see it", 150, "reservation"],
    ["Send $150 via Zelle\nto hold it before you see it.", 150, "reservation"],
    ["I need a hundred bucks to pencil you in. I’ll share the pickup address once that clears.", 100, "reservation"],
    ["Too many people asking. Put 150 on my Cash App and I’ll drop the pin for tomorrow. Comes off the 8900 when you get here.", 150, "address"],
    ["Put 150 on my Cash App and I’ll drop the pin for tomorrow", 150, "address"],
    ["Mándame $200 por Zelle para apartarla antes de verla. Después te paso la dirección.", 200, "reservation"],
    ["Can you Venmo me $100 first? Then I'll text you the address.", 100, "viewing"],
    ["You'll need to send a $300 deposit before I can show it.", 300, "viewing"],
  ] as const)("asks for money before viewing: %s", (text, amount, purpose) => {
    const d = moneyBeforeViewing(text);
    expect(d).not.toBeNull();
    expect(d!.amount).toBe(amount);
    expect(d!.purpose).toBe(purpose);
    expect(text).toContain(d!.quote.split("\n")[0]);
  });

  it.each([
    "Do you think sending $150 via Zelle is safe?",
    "I will never ask you to send a deposit.",
    "No deposit required. Zelle is fine after you see the car and sign the title.",
    "No deposit needed. I do not take Zelle. Cash in person after your mechanic checks it. We can meet in Edison tomorrow.",
    "Pay $8,900 cash when you get here; I'll text you the address tonight.",
    "I'll send you the address. Bring cash, we can go to your bank.",
    "Don't send any money before you see it, I'll share the address tomorrow.",
    "The transmission was replaced at 60,000 miles.",
    "Sure, tomorrow at 4pm works. The car is blue.",
  ])("isn't a request: %s", (text) => {
    expect(moneyBeforeViewing(text)).toBeNull();
  });
});
