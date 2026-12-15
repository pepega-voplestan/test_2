import { describe, it, expect, vi, afterEach } from "vitest";
import { lookupPrice, fetchAppDetails } from "../../src/helpers/steam.js";

const reply = (body, ok = true) => vi.fn().mockResolvedValue({ ok, status: ok ? 200 : 500, json: async () => body });

afterEach(() => vi.unstubAllGlobals());

describe("lookupPrice", () => {
  it("reads the final price in the store country's currency", async () => {
    const fetchMock = reply({ 620: { success: true, data: { name: "Portal 2", price_overview: { currency: "EUR", final: 819 } } } });
    vi.stubGlobal("fetch", fetchMock);
    expect(await lookupPrice(620, { storeCountry: "nl", currency: "EUR" })).toEqual({ ok: true, priceMinor: 819, currency: "EUR", name: "Portal 2" });
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.searchParams.get("cc")).toBe("nl");
    expect(url.searchParams.get("appids")).toBe("620");
    expect(url.searchParams.get("filters")).toBe("price_overview,basic");
  });
  it("treats another currency as a failed lookup", async () => {
    vi.stubGlobal("fetch", reply({ 620: { success: true, data: { name: "Portal 2", price_overview: { currency: "RUB", final: 50000 } } } }));
    expect(await lookupPrice(620, { storeCountry: "ru", currency: "EUR" })).toMatchObject({ ok: false, reason: "currency_mismatch" });
  });
  it("fails on success:false", async () => {
    vi.stubGlobal("fetch", reply({ 1: { success: false } }));
    expect(await lookupPrice(1, { storeCountry: "nl", currency: "EUR" })).toMatchObject({ ok: false, reason: "not_found" });
  });
  it("fails on a free game (no price_overview)", async () => {
    vi.stubGlobal("fetch", reply({ 570: { success: true, data: { name: "Dota 2" } } }));
    expect(await lookupPrice(570, { storeCountry: "nl", currency: "EUR" })).toMatchObject({ ok: false, reason: "no_price", name: "Dota 2" });
  });
  it("fails on a timeout", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(Object.assign(new Error("t"), { name: "TimeoutError" })));
    expect(await lookupPrice(620, { storeCountry: "nl", currency: "EUR" })).toMatchObject({ ok: false, reason: "timeout" });
  });
  it("fails on an HTTP error", async () => {
    vi.stubGlobal("fetch", reply({}, false));
    expect(await lookupPrice(620, { storeCountry: "nl", currency: "EUR" })).toMatchObject({ ok: false });
  });
});

describe("fetchAppDetails", () => {
  it("keeps the proxy's default request (no cc)", async () => {
    const fetchMock = reply({});
    vi.stubGlobal("fetch", fetchMock);
    await fetchAppDetails("620");
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.searchParams.get("l")).toBe("russian");
    expect(url.searchParams.has("cc")).toBe(false);
  });
});
