import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: () => Promise.resolve({ data: { session: { access_token: "admin-token" } } }) } },
}));

import { athensToday, describeStatusChange, needsStatusConfirmation, requestReviewEmail } from "./bookingStatus";

const booking = {
  id: "b1",
  booking_number: "MOV-TEST",
  customer_name: "Test Customer",
  rental_start: "2026-12-27",
  rental_end: "2027-01-02",
  deposit_amount: 120,
  deposit_hold_status: "held",
  review_requested_at: null,
};

describe("status change rules", () => {
  it("asks only for completed and cancelled", () => {
    const all = ["pending", "confirmed", "preparing", "out_for_delivery", "delivered", "completed", "cancelled"];
    expect(all.filter(needsStatusConfirmation)).toEqual(["completed", "cancelled"]);
  });

  it("uses the Athens date, not UTC", () => {
    expect(athensToday(new Date("2026-12-28T22:30:00Z"))).toBe("2026-12-29");
  });

  it("describes completing a finished rental", () => {
    expect(describeStatusChange(booking, "completed", "2027-01-02")).toBe(
      "The €120 deposit hold will be released within the hour and the customer gets a review request email.",
    );
  });

  it("says the email waits when the rental has not ended", () => {
    expect(describeStatusChange(booking, "completed", "2026-12-28")).toContain("once the rental ends (2 Jan 2027)");
  });

  it("does not promise a release or an email that won't happen", () => {
    const text = describeStatusChange(
      { ...booking, deposit_hold_status: "none", review_requested_at: "2026-12-28T10:19:48Z" }, "completed", "2027-01-02",
    );
    expect(text).toContain("no active deposit hold");
    expect(text).toContain("already got a review request");
  });
});

describe("requestReviewEmail", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", fetchMock.mockReset().mockResolvedValue({ ok: true }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("sends nothing before rental_end", async () => {
    vi.setSystemTime(new Date("2026-12-28T10:00:00Z"));
    expect(await requestReviewEmail(booking)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends on rental_end", async () => {
    vi.setSystemTime(new Date("2027-01-02T10:00:00Z"));
    expect(await requestReviewEmail(booking)).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer admin-token");
  });

  it("never sends twice", async () => {
    vi.setSystemTime(new Date("2027-01-02T10:00:00Z"));
    expect(await requestReviewEmail({ ...booking, review_requested_at: "2026-12-28T10:19:48Z" })).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
