// Rules for the two booking statuses with side effects that can't be undone:
// "completed" and "cancelled" both make the hourly deposit-holds job release the
// security deposit hold, and "completed" also triggers the review request email.

/** Statuses that need a confirmation before they are saved. */
export function needsStatusConfirmation(status: string): status is "completed" | "cancelled" {
  return status === "completed" || status === "cancelled";
}

/** Today's date in Athens as YYYY-MM-DD (comparable with rental_start/rental_end). */
export function athensToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Athens", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
}

export function rentalHasEnded(rentalEnd: string, today: string = athensToday()): boolean {
  return rentalEnd <= today;
}

export interface StatusChangeBooking {
  id: string;
  booking_number: string;
  customer_name: string;
  rental_start: string;
  rental_end: string;
  deposit_amount: number | string | null;
  deposit_hold_status: string | null;
  review_requested_at: string | null;
}

/** "2027-01-02" → "2 Jan 2027", independent of the browser's timezone. */
export function formatRentalDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
    timeZone: "UTC", day: "numeric", month: "short", year: "numeric",
  });
}

/** What will happen if the change goes through, in plain words. */
export function describeStatusChange(
  b: StatusChangeBooking,
  status: "completed" | "cancelled",
  today: string = athensToday(),
): string {
  if (status === "cancelled") {
    return "The booking is cancelled and any deposit hold is released.";
  }

  const held = b.deposit_hold_status === "held";
  const deposit = `The €${Number(b.deposit_amount ?? 0)} deposit hold will be released within the hour`;

  if (b.review_requested_at) {
    const review = "The customer already got a review request email, so no new one is sent.";
    return held ? `${deposit}. ${review}` : `There is no active deposit hold to release. ${review}`;
  }

  const review = rentalHasEnded(b.rental_end, today)
    ? "the customer gets a review request email."
    : `the customer gets a review request email once the rental ends (${formatRentalDate(b.rental_end)}).`;
  return held ? `${deposit} and ${review}` : `There is no active deposit hold to release, and ${review}`;
}

/**
 * Ask the edge function to email the review request for a booking that was just
 * marked completed. Before rental_end nothing is sent: the review-request-daily
 * cron job picks the booking up on/after that date. The edge function enforces
 * the same rule. Resolves to true only when an email was actually sent.
 */
export async function requestReviewEmail(
  b: Pick<StatusChangeBooking, "id" | "rental_end" | "review_requested_at">,
): Promise<boolean> {
  if (b.review_requested_at || !rentalHasEnded(b.rental_end)) return false;

  const internalKey = import.meta.env.VITE_INTERNAL_API_KEY;
  if (!internalKey) {
    console.warn("VITE_INTERNAL_API_KEY not set — review request left to the daily job");
    return false;
  }
  try {
    const res = await fetch(
      "https://lmgpuqgwkiapgpdsxvmb.supabase.co/functions/v1/send-review-request",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${internalKey}` },
        body: JSON.stringify({ booking_id: b.id }),
      },
    );
    if (!res.ok) console.warn("Review request failed:", await res.json().catch(() => ({})));
    return res.ok;
  } catch (err) {
    console.warn("Review request fetch failed:", err);
    return false;
  }
}
