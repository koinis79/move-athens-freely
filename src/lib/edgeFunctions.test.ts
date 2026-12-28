import { beforeEach, describe, expect, it, vi } from "vitest";

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getSession } } }));

import { callAdminFunction, isInquiryEmail, notifyInquiry } from "./edgeFunctions";

describe("edge function calls", () => {
  const fetchMock = vi.fn();
  beforeEach(() => vi.stubGlobal("fetch", fetchMock.mockReset().mockResolvedValue({ ok: true })));

  it("sends the user's session token to admin functions", async () => {
    getSession.mockResolvedValue({ data: { session: { access_token: "user-jwt" } } });
    await callAdminFunction("send-review-request", { booking_id: "b1" });
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer user-jwt");
  });

  it("does not call admin functions when logged out", async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    await expect(callAdminFunction("send-review-request", {})).rejects.toThrow("Not logged in");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends no credentials from the public forms", async () => {
    await notifyInquiry({ name: "A", email: "a@b.gr", phone: null, subject: "s", message: "m", source: "contact_form" });
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ "Content-Type": "application/json" });
  });

  it("checks inquiry emails", () => {
    expect(isInquiryEmail("maria@hotel.gr")).toBe(true);
    expect(["a@b", "a b@c.gr", "<x>@c.gr", "a@b.gr,c@d.gr"].some(isInquiryEmail)).toBe(false);
  });
});

describe("browser bundle", () => {
  it("reads only known public VITE_ variables", () => {
    const files = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    const used = Object.entries(files)
      .filter(([path]) => !path.includes(".test."))
      .flatMap(([, code]) => code.match(/\bVITE_[A-Z0-9_]+/g) ?? []);
    expect(Object.keys(files).length).toBeGreaterThan(50);
    expect([...new Set(used)].sort()).toEqual(["VITE_SUPABASE_ANON_KEY", "VITE_SUPABASE_URL"]);
  });
});
