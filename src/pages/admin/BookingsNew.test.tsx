import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const { update, state } = vi.hoisted(() => ({ update: vi.fn(), state: { status: "delivered" } }));
vi.mock("@/components/admin/NewBookingModal", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", () => {
  const row = () => ({
    id: "b1", booking_number: "MOV-TEST", customer_name: "Test Customer", customer_email: "t@example.com",
    rental_start: "2099-01-01", rental_end: "2099-01-05", total_amount: 100, payment_status: "paid",
    status: state.status, is_archived: false, created_at: "2026-12-01T00:00:00Z", booking_items: [],
    deposit_amount: 120, deposit_hold_status: "held", review_requested_at: null,
  });
  return {
    supabase: {
      from: () => ({
        update: (values: unknown) => {
          update(values);
          return { eq: () => Promise.resolve({ error: null }) };
        },
        select: () => ({
          order: () => Promise.resolve({ data: [row()], error: null }),
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: null }),
            order: () => Promise.resolve({ data: [], error: null }),
          }),
        }),
      }),
    },
  };
});

import BookingsNew from "./BookingsNew";

describe("BookingsNew status buttons", () => {
  beforeEach(() => update.mockReset());

  it("asks before completing from the list's advance button", async () => {
    state.status = "delivered";
    render(<BookingsNew />);
    fireEvent.click(await screen.findByTitle("Advance to completed"));
    expect(await screen.findByText("This rental has not ended yet.")).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Yes, mark completed"));
    await waitFor(() => expect(update).toHaveBeenCalledWith({ status: "completed" }));
  });

  it("asks before cancelling from the More menu", async () => {
    state.status = "confirmed";
    render(<BookingsNew />);
    fireEvent.click(await screen.findByText("More"));
    fireEvent.click(screen.getByText("Cancel Booking"));
    fireEvent.click(await screen.findByText("Keep as it is"));
    expect(update).not.toHaveBeenCalled();
  });

  it("keeps other changes one click", async () => {
    state.status = "confirmed";
    render(<BookingsNew />);
    fireEvent.click(await screen.findByTitle("Advance to delivered"));
    await waitFor(() => expect(update).toHaveBeenCalledWith({ status: "delivered" }));
  });
});
