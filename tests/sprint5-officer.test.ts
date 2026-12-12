import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OfficerAuthModal,
  OfficerRequestError,
  resetOfficerDemo,
  type OfficerSession,
} from "../src/components/OfficerAuthModal";
import { loginOfficer, logoutOfficer, updateOfficerAsset } from "../src/components/officer-requests";
import { magmaResponse } from "../src/lib/magma-response";
import type { PriorityAssetItem } from "../src/components/types";

const session: OfficerSession = { username: "test-officer", csrfToken: "0".repeat(48) };
const asset = {
  asset_id: "bridge_demo",
  name: "Jembatan Demo",
  inspection_status: "ditutup",
  evidence_photo_url: "/api/uploads/example",
} as const satisfies Partial<PriorityAssetItem>;

const resetData = {
  assets_reset: 1, road_signals_deleted: 0, inspection_logs_deleted: 0,
  photos_deleted: 0, photos_cleanup_failed: 0,
};

describe("officer requests (offline)", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  function request(path: string, method: string) {
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(path);
    expect(init).toMatchObject({ method, credentials: "same-origin" });
    return { body: init?.body, headers: new Headers(init?.headers) };
  }

  function statusResponse() {
    return magmaResponse({
      asset: {
        asset_id: asset.asset_id, name: asset.name, sector: "pu_bridge",
        inspection_status: "ditutup", inspection_note: null, status_updated_at: "2026-12-12T00:00:00Z",
        evidence_photo_url: asset.evidence_photo_url,
      },
      affected_routes: [],
      human_impact: { villages: [] },
    });
  }

  it("only returns a session confirmed by the login response", async () => {
    fetchMock.mockResolvedValue(magmaResponse({
      user: { username: session.username, role: "operator" }, csrf_token: session.csrfToken,
    }));
    const password = " test-only input ";
    await expect(loginOfficer(` ${session.username} `, password)).resolves.toEqual(session);
    const { body, headers } = request("/api/auth/login", "POST");
    expect(headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(String(body))).toEqual({ username: session.username, password });
  });

  it.each([[" ", "input"], ["test-officer", ""], ["test-officer", "\u00e9".repeat(37)]])(
    "rejects invalid login input before fetching (%j, %j)", async (username, password) => {
      await expect(loginOfficer(username, password)).rejects.toBeInstanceOf(OfficerRequestError);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("does not accept a login response missing its CSRF token", async () => {
    fetchMock.mockResolvedValue(magmaResponse({ user: { username: session.username, role: "operator" } }));
    await expect(loginOfficer(session.username, "input")).rejects.toBeInstanceOf(OfficerRequestError);
  });

  it("logs out with the session CSRF token", async () => {
    fetchMock.mockResolvedValue(magmaResponse({ logged_out: true }));
    await logoutOfficer(session);
    const { headers, body } = request("/api/auth/logout", "POST");
    expect(headers.get("x-csrf-token")).toBe(session.csrfToken);
    expect(headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(String(body))).toEqual({});
  });

  it("sends status, note and one photo as browser-generated multipart", async () => {
    fetchMock.mockResolvedValue(statusResponse());
    const photo = new File([new Uint8Array(2 * 1024 * 1024)], "report.webp", { type: "image/webp" });
    await updateOfficerAsset(session, asset.asset_id, "ditutup", "  Periksa kembali.  ", photo);
    const { body, headers } = request(`/api/assets/${asset.asset_id}/status`, "PATCH");
    expect(headers.get("x-csrf-token")).toBe(session.csrfToken);
    expect(headers.has("content-type")).toBe(false);
    expect(body).toBeInstanceOf(FormData);
    const form = body as FormData;
    expect(form.get("status")).toBe("ditutup");
    expect(form.get("note")).toBe("Periksa kembali.");
    expect(form.getAll("photo")).toEqual([photo]);
  });

  it.each([
    ["status only", "", null],
    ["with a photo", " \t\n", new File(["photo"], "report.png", { type: "image/png" })],
  ] as const)("blocks a blank note without clear confirmation (%s)", async (_, note, photo) => {
    fetchMock.mockResolvedValue(statusResponse());
    await expect(updateOfficerAsset(session, asset.asset_id, "ditutup", note, photo))
      .rejects.toThrow("Hapus catatan sebelumnya jika kolom kosong");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("omits blank notes and unselected photos after explicit clear confirmation", async () => {
    fetchMock.mockResolvedValue(statusResponse());
    await updateOfficerAsset(session, asset.asset_id, "ditutup", " \t\n", null, true);
    const { body } = request(`/api/assets/${asset.asset_id}/status`, "PATCH");
    expect(Array.from((body as FormData).entries())).toEqual([["status", "ditutup"]]);
  });

  it.each([
    ["SVG", new File(["svg"], "report.svg", { type: "image/svg+xml" })],
    ["empty photo", new File([], "report.jpg", { type: "image/jpeg" })],
    ["oversized photo", new File([new Uint8Array(2 * 1024 * 1024 + 1)], "report.png", { type: "image/png" })],
    ["unsupported MIME", new File(["gif"], "report.gif", { type: "image/gif" })],
  ] as const)("rejects %s before fetching", async (_, photo) => {
    await expect(updateOfficerAsset(session, asset.asset_id, "ditutup", "", photo))
      .rejects.toBeInstanceOf(OfficerRequestError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([["unknown", ""], ["ditutup", "a".repeat(301)]])(
    "rejects invalid status or note before fetching", async (status, note) => {
      await expect(updateOfficerAsset(session, asset.asset_id, status, note, null))
        .rejects.toBeInstanceOf(OfficerRequestError);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("exposes a 401 from protected requests even without a JSON response", async () => {
    fetchMock.mockResolvedValue(new Response("Unauthorized", { status: 401 }));
    await expect(updateOfficerAsset(session, asset.asset_id, "ditutup", "", null, true))
      .rejects.toMatchObject({ status: 401 });
  });

  it("does not surface server error bodies", async () => {
    fetchMock.mockResolvedValue(magmaResponse({ error: "Internal details" }, { status: 403 }));
    await expect(resetOfficerDemo(session)).rejects.toMatchObject({
      status: 403, message: "Reset demo tidak diizinkan.",
    });
  });

  it.each([null, "Status demo telah direset; periksa pembersihan penyimpanan foto."])(
    "returns the reset warning (%j) and submits CSRF", async (warning) => {
      fetchMock.mockResolvedValue(magmaResponse({
        ...resetData, photos_cleanup_failed: warning ? 1 : 0, warning,
        simulation_banner: "MODE SIMULASI / LATIHAN POSKO - BUKAN DATA LIVE PVMBG",
      }, { simulation: true }));
      await expect(resetOfficerDemo(session)).resolves.toBe(warning);
      const { headers, body } = request("/api/admin/reset-demo", "POST");
      expect(headers.get("x-csrf-token")).toBe(session.csrfToken);
      expect(headers.get("content-type")).toBe("application/json");
      expect(JSON.parse(String(body))).toEqual({});
    },
  );
});

describe("officer dialog markup", () => {
  const props = { open: true, asset: null, session: null, onClose() {}, onSessionChange() {}, onMutation() {} };

  function expectLabel(markup: string, name: string) {
    const id = markup.match(new RegExp(`id="([^"]+)"[^>]*name="${name}"`))?.[1];
    expect(id).toBeTruthy();
    expect(markup).toContain(`for="${id}"`);
  }

  it("renders a named native dialog and labeled login fields", () => {
    const markup = renderToStaticMarkup(createElement(OfficerAuthModal, props));
    expect(markup).toMatch(/<dialog[^>]*aria-labelledby=/);
    expectLabel(markup, "username");
    expectLabel(markup, "password");
    expect(markup).toContain('type="password"');
  });

  it("labels the editor fields and preselects the inspection status", () => {
    const markup = renderToStaticMarkup(createElement(OfficerAuthModal, {
      ...props, session, asset: asset as PriorityAssetItem,
    }));
    for (const name of ["status", "note", "photo"]) expectLabel(markup, name);
    expect(markup).toContain(asset.name);
    expect(markup).toContain('<option value="ditutup" selected');
    expect(markup).not.toContain(session.csrfToken);
  });

  it("offers an unchecked clear confirmation without requiring a note", () => {
    const markup = renderToStaticMarkup(createElement(OfficerAuthModal, {
      ...props, session, asset: asset as PriorityAssetItem,
    }));
    expectLabel(markup, "clearBlankNote");
    expect(markup).toContain("Hapus catatan sebelumnya jika kolom kosong");
    const checkbox = markup.match(/<input[^>]*name="clearBlankNote"[^>]*>/)?.[0];
    expect(checkbox).toContain('type="checkbox"');
    expect(checkbox).not.toMatch(/checked|required/);
    expect(markup.match(/<textarea[^>]*name="note"[^>]*>/)?.[0]).not.toContain("required");
  });

  it("offers logout in the authenticated account view", () => {
    const markup = renderToStaticMarkup(createElement(OfficerAuthModal, { ...props, session }));
    expect(markup).toContain(session.username);
    expect(markup).toContain("Keluar");
    expect(markup).not.toContain('name="password"');
  });
});
