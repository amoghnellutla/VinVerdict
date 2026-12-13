import { describe, expect, it } from "vitest";
import { deviceLabel, parseSubscription, pushHostAllowed } from "./endpoint";

const P256 = "B" + "A".repeat(86);
const AUTH = "x".repeat(22);
const sub = (endpoint: string, p256dh = P256, auth = AUTH) => ({ endpoint, expirationTime: null, keys: { p256dh, auth } });

describe("a push address the server may call", () => {
  it("only the real push services, over https", () => {
    expect(pushHostAllowed("https://web.push.apple.com/QGx1Zm9v")).toBe(true);
    expect(pushHostAllowed("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(pushHostAllowed("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBe(true);
    expect(pushHostAllowed("https://wns2-bl2p.notify.windows.com/w/?token=abc")).toBe(true);
  });
  it("never anything that would make the server call somewhere else (SSRF)", () => {
    for (const bad of [
      "http://web.push.apple.com/x",
      "https://web.push.apple.com:8443/x",
      "https://user:pw@fcm.googleapis.com/x",
      "https://web.push.apple.com.evil.example/x",
      "https://evil.example/web.push.apple.com",
      "https://169.254.169.254/latest/meta-data",
      "https://localhost/x",
      "https://notify.windows.com.evil.example/x",
      "not a url",
    ]) expect(pushHostAllowed(bad), bad).toBe(false);
  });
  it("a browser's subscription is checked field by field", () => {
    expect(parseSubscription(sub("https://web.push.apple.com/abc"))).toEqual({ endpoint: "https://web.push.apple.com/abc", p256dh: P256, auth: AUTH });
    expect(parseSubscription(sub("https://evil.example/abc"))).toBeNull();
    expect(parseSubscription(sub("https://web.push.apple.com/abc", "short"))).toBeNull();
    expect(parseSubscription(sub("https://web.push.apple.com/abc", P256, "has spaces in it!!"))).toBeNull();
    expect(parseSubscription(sub(`https://web.push.apple.com/${"a".repeat(1000)}`))).toBeNull();
    expect(parseSubscription(null)).toBeNull();
    expect(parseSubscription("https://web.push.apple.com/abc")).toBeNull();
  });
  it("names the device for the list in Settings", () => {
    expect(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1")).toBe("iPhone");
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0")).toBe("Edge on Windows");
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")).toBe("Chrome on Windows");
    expect(deviceLabel(null)).toBe("Browser");
  });
});
