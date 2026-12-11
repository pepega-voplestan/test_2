import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchSteamAppEur } from "../../src/helpers/steam-price.js";

afterEach(() => vi.unstubAllGlobals());

const ok = (body) => vi.fn().mockResolvedValue({ ok: true, json: async () => body });

describe("fetchSteamAppEur", () => {
  it("asks the EUR store for one numeric app id and returns name and final price", async () => {
    const fetchMock = ok({ 1145360: { success: true, data: { name: "Hades", price_overview: { currency: "EUR", final: 1249 } } } });
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchSteamAppEur(1145360)).toEqual({ name: "Hades", cents: 1249, currency: "EUR" });
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://store.steampowered.com/api/appdetails?appids=1145360&cc=de&filters=basic,price_overview"
    );
  });

  it("never fetches for a non-numeric or invalid id", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const bad of ["1145360", "1;rm", -1, 0, 1.5, null]) expect(await fetchSteamAppEur(bad)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a free game keeps its name with a null price; bad payloads and network errors give null", async () => {
    vi.stubGlobal("fetch", ok({ 10: { success: true, data: { name: "Free Game" } } }));
    expect(await fetchSteamAppEur(10)).toEqual({ name: "Free Game", cents: null, currency: null });
    vi.stubGlobal("fetch", ok({ 10: { success: false } }));
    expect(await fetchSteamAppEur(10)).toBeNull();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("timeout")));
    expect(await fetchSteamAppEur(10)).toBeNull();
  });
});
