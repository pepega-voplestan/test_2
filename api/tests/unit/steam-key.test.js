import { describe, it, expect, vi, afterEach } from "vitest";
import { resolveSteamKey, normalizeSteamPath } from "../../src/helpers/steam-key.js";

const ID64 = "76561197960287930";
const PROFILE_XML = `<?xml version="1.0"?><profile><steamID64>${ID64}</steamID64><steamID><![CDATA[Persona Name]]></steamID></profile>`;

afterEach(() => vi.unstubAllGlobals());

describe("normalizeSteamPath", () => {
  it("normalizes both profile styles", () => {
    expect(normalizeSteamPath(`https://steamcommunity.com/profiles/${ID64}/`)).toBe(`profiles/${ID64}`);
    expect(normalizeSteamPath("https://steamcommunity.com/id/GabeN")).toBe("id/gaben");
    expect(normalizeSteamPath("https://steamcommunity.com/market")).toBeNull();
    expect(normalizeSteamPath("not a url")).toBeNull();
  });
});

describe("resolveSteamKey", () => {
  it("a /profiles/ link is its own steamID64 without a network call", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await resolveSteamKey(`https://steamcommunity.com/profiles/${ID64}`)).toBe(ID64);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("an /id/ alias resolves to the same key as its /profiles/ link, never the persona name", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, text: async () => PROFILE_XML }));
    const viaVanity = await resolveSteamKey("https://steamcommunity.com/id/GabeN/");
    expect(viaVanity).toBe(ID64);
    expect(viaVanity).toBe(await resolveSteamKey(`https://steamcommunity.com/profiles/${ID64}/`));
    expect(viaVanity).not.toContain("Persona");
  });

  it("falls back to the normalized path when Steam is unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network")));
    expect(await resolveSteamKey("https://steamcommunity.com/id/GabeN")).toBe("id/gaben");
  });

  it("returns null for a non-profile URL", async () => {
    expect(await resolveSteamKey("https://store.steampowered.com/app/10")).toBeNull();
  });
});
