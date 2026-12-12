import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createTenantSessionRecoveryCoordinator,
  tenantSessionRecovery,
} from "@/lib/tenant-session-recovery";
import { healthApi } from "./health";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("healthApi", () => {
  it("checks only the board's deployment branch with the signed-in session", async () => {
    const payload = { channel: "main_ld", status: "current", currentSha: "a".repeat(40) };
    const lookup = vi.fn().mockResolvedValue(Response.json(payload));
    vi.stubGlobal("fetch", lookup);
    await expect(healthApi.checkUpdate()).resolves.toEqual(payload);
    expect(lookup).toHaveBeenCalledWith("/api/health/update-check", expect.objectContaining({ credentials: "include", cache: "no-store" }));
  });

  it.each([403, 503])("surfaces a failed update lookup (%i)", async (status) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "unavailable" }, { status })));
    await expect(healthApi.checkUpdate()).rejects.toMatchObject({ status });
  });

  it("initiates tenant-session recovery and keeps the bootstrap request pending", async () => {
    const reload = vi.fn();
    const recovery = createTenantSessionRecoveryCoordinator(reload);
    vi.spyOn(tenantSessionRecovery, "recoverIfNeeded").mockImplementation(recovery.recoverIfNeeded);
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: "tenant_session_invalid" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const request = healthApi.get();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));

    let settled = false;
    void request.then(
      () => { settled = true; },
      () => { settled = true; },
    );
    await Promise.resolve();
    expect(settled).toBe(false);
  });
});
