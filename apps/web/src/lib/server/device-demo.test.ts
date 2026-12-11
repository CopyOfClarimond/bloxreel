import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ isDemo: true, publicEnv: { NEXT_PUBLIC_SITE_URL: "http://x" } }));
vi.mock("@/lib/api", () => ({ hashId: (s: string) => s }));
vi.mock("@/lib/server/hooks", () => ({ enqueue: vi.fn() }));
vi.mock("@/lib/server/deleted", () => ({ isDeleted: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => null }));

import { decideDeviceCode, pollDevice, startDevice } from "./device";

describe("demo device link", () => {
  it("waits for Approve on the same code", async () => {
    const s = await startDevice(null, { installId: "install-123", deviceName: "PC" });
    expect((await pollDevice(null, s.deviceCode)).status).toBe("pending");
    expect(await decideDeviceCode("demo-user", "ZZZZ-ZZZZ", true)).toEqual({ ok: false, error: "invalid" });
    expect((await pollDevice(null, s.deviceCode)).status).toBe("pending");
    expect(await decideDeviceCode("demo-user", s.userCode.toLowerCase(), true)).toEqual({ ok: true });
    expect((await pollDevice(null, s.deviceCode)).status).toBe("approved");
  });
  it("deny reaches the PC", async () => {
    const s = await startDevice(null, { installId: "install-123", deviceName: "PC" });
    await decideDeviceCode("demo-user", s.userCode, false);
    expect((await pollDevice(null, s.deviceCode)).status).toBe("denied");
  });
});
