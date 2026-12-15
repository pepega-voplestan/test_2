import { describe, it, expect } from "vitest";
import { parseSteamStoreUrl } from "../../src/helpers/steam-store-url.js";

describe("parseSteamStoreUrl", () => {
  it("accepts a store game page with slug and query", () => {
    expect(parseSteamStoreUrl("https://store.steampowered.com/app/620/Portal_2/?snr=1")).toEqual({ appId: 620, canonicalUrl: "https://store.steampowered.com/app/620/" });
  });
  it("accepts a bare app link", () => {
    expect(parseSteamStoreUrl("https://store.steampowered.com/app/620")?.appId).toBe(620);
  });
  it.each([
    "https://store.steampowered.com.evil.com/app/620",
    "https://evil.com/store.steampowered.com/app/620",
    "https://steamcommunity.com/app/620",
    "https://store.steampowered.com/app/abc",
    "https://store.steampowered.com/sub/620",
    "https://user:pw@store.steampowered.com/app/620",
    "https://store.steampowered.com:8443/app/620",
    "javascript:alert(1)",
    "not a url",
    "",
  ])("refuses %s", (input) => {
    expect(parseSteamStoreUrl(input)).toBeNull();
  });
});
