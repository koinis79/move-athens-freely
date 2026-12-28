import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AdminBooking } from "@/hooks/useAdminBookings";

const { update } = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      update: (values: unknown) => {
        update(values);
        return { eq: () => Promise.resolve({ error: null }) };
      },
      select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null }) }) }),
    }),
  },
}));

import BookingSlideOver from "./BookingSlideOver";

const booking = (status: string) => ({
  id: "b1", booking_number: "MOV-TEST", customer_name: "Test Customer", customer_email: "t@example.com",
  rental_start: "2099-01-01", rental_end: "2099-01-05", num_days: 4, delivery_fee: 0, total_amount: 100,
  payment_status: "paid", status, created_at: "2026-12-01T00:00:00Z", booking_items: [],
  deposit_amount: 120, deposit_hold_status: "held", review_requested_at: null,
}) as unknown as AdminBooking;

describe("BookingSlideOver status buttons", () => {
  beforeEach(() => update.mockReset());

  it("does not save completed until confirmed", async () => {
    render(<BookingSlideOver booking={booking("delivered")} onClose={() => {}} />);
    fireEvent.click(screen.getByText("Mark Completed"));
    expect(await screen.findByText("This rental has not ended yet.")).toBeInTheDocument();
    expect(screen.getByText(/€120 deposit hold will be released/)).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Keep as it is"));
    await waitFor(() => expect(screen.queryByText("Keep as it is")).toBeNull());
    expect(update).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Mark Completed"));
    fireEvent.click(await screen.findByText("Yes, mark completed"));
    await waitFor(() => expect(update).toHaveBeenCalledWith({ status: "completed" }));
  });

  it("asks before cancelling", async () => {
    render(<BookingSlideOver booking={booking("confirmed")} onClose={() => {}} />);
    fireEvent.click(screen.getByText("Cancel"));
    expect(await screen.findByText("The booking is cancelled and any deposit hold is released.")).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
  });

  it("keeps other changes one click", async () => {
    render(<BookingSlideOver booking={booking("confirmed")} onClose={() => {}} />);
    fireEvent.click(screen.getByText("Mark Delivered"));
    await waitFor(() => expect(update).toHaveBeenCalledWith({ status: "delivered" }));
  });
});
