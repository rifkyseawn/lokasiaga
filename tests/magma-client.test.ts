import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "../src/db";
import { describeRelease, fetchAllowedMedia, fetchWithBackoff, getValidMagmaToken, mediaItems, parseMagmaXml, releaseChange } from "../src/lib/magma-client";

vi.mock("../src/db", () => ({ db: { transaction: vi.fn() } }));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("MAGMA Sprint 1", () => {
  it("acquires the transaction lock before looking up and reusing the cached token", async () => {
    vi.stubEnv("MAGMA_APP_ID", "test-id");
    vi.stubEnv("MAGMA_SECRET_KEY", "test-secret");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const execute = vi.fn();
    const where = vi.fn().mockResolvedValue([{ token: "cached", expiredAt: new Date(Date.now() + 60_000) }]);
    vi.mocked(db.transaction).mockImplementation(async (work) => work({
      execute,
      select: () => ({ from: () => ({ where }) }),
    } as unknown as Parameters<typeof work>[0]));
    await expect(getValidMagmaToken()).resolves.toBe("cached");
    expect(execute.mock.invocationCallOrder[0]).toBeLessThan(where.mock.invocationCallOrder[0]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not retry a recent failed login", async () => {
    vi.stubEnv("MAGMA_APP_ID", "test-id");
    vi.stubEnv("MAGMA_SECRET_KEY", "test-secret");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    vi.mocked(db.transaction).mockImplementation(async (work) => work({
      execute: vi.fn(),
      select: () => ({ from: () => ({ where: () => [{ token: "", issuedAt: new Date(), expiredAt: new Date(0) }] }) }),
    } as unknown as Parameters<typeof work>[0]));
    await expect(getValidMagmaToken()).rejects.toThrow("sekali per jam");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("backs off for at least three seconds after a 429 response", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(new Response("ok"));
    vi.stubGlobal("fetch", fetch);
    const start = Date.now();
    const response = await fetchWithBackoff("https://vsi.esdm.go.id");
    expect(Date.now() - start).toBeGreaterThanOrEqual(3_000);
    await expect(response.text()).resolves.toBe("ok");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("accepts CAP XML and rejects XML entity declarations", () => {
    expect(parseMagmaXml("<alert><identifier>001</identifier></alert>")).toEqual({ alert: { identifier: "001" } });
    expect(() => parseMagmaXml('<!DOCTYPE alert [<!ENTITY external SYSTEM "file:///example">]><alert>&external;</alert>')).toThrow();
  });

  it("rejects media on unapproved hosts before making a request", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(fetchAllowedMedia("http://169.254.169.254")).rejects.toMatchObject({ status: 403 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("disables redirects for approved media and preserves its raster type", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("image", { headers: { "Content-Type": "image/png" } }));
    vi.stubGlobal("fetch", fetch);
    const response = await fetchAllowedMedia("https://vsi.esdm.go.id/image.png");
    expect(fetch).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({ redirect: "error" }));
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-type")).toBe("image/png");
  });

  it("reads image URLs from the documented monitoring response shapes", () => {
    const visual = "https://vsi.esdm.go.id/cctv.jpg";
    const helicorder = "https://magma.esdm.go.id/helicorder.png";
    expect(mediaItems("visual", { data: { data: [{ urls: [visual] }] } }))
      .toMatchObject([{ url: visual }]);
    expect(mediaItems("helicorder", { data: { data: [{ preview: { url: helicorder } }] } }))
      .toMatchObject([{ url: helicorder }]);
  });

  it("distinguishes a new release, a changed status, and an unchanged poll", () => {
    const initial = describeRelease({ data: [{ id: 101, status_level: "II" }] });
    const changed = describeRelease({ data: [{ id: 101, status_level: "III" }] });
    const newRelease = describeRelease({ data: [{ id: 102, status_level: "II" }] });
    expect(releaseChange(initial, initial)).toBeNull();
    expect(releaseChange(initial, changed)).toMatchObject({ severity: "high", currExternalId: "101" });
    expect(releaseChange(initial, newRelease)).toMatchObject({ severity: "info", currExternalId: "102" });
  });
});
