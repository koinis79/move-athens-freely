import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { supabase } from "@/integrations/supabase/client";
import {
  describeStatusChange, formatRentalDate, rentalHasEnded, type StatusChangeBooking,
} from "@/lib/bookingStatus";

export interface PendingStatusChange {
  booking: StatusChangeBooking;
  status: "completed" | "cancelled";
}

interface Props {
  change: PendingStatusChange | null;
  onConfirm: (change: PendingStatusChange) => void;
  onDismiss: () => void;
}

/** Confirmation before a booking becomes "completed" or "cancelled". */
const StatusChangeDialog = ({ change, onConfirm, onDismiss }: Props) => {
  // The list may have been loaded before the hourly job placed a hold, so
  // re-read the fields the message depends on.
  const [fresh, setFresh] = useState<Partial<StatusChangeBooking> | null>(null);
  const bookingId = change?.booking.id;

  useEffect(() => {
    setFresh(null);
    if (!bookingId) return;
    let stale = false;
    supabase
      .from("bookings")
      .select("id, rental_start, rental_end, deposit_amount, deposit_hold_status, review_requested_at")
      .eq("id", bookingId)
      .maybeSingle()
      .then(({ data }) => {
        if (!stale && data) setFresh(data as unknown as Partial<StatusChangeBooking>);
      });
    return () => { stale = true; };
  }, [bookingId]);

  if (!change) return null;

  const { status } = change;
  const b: StatusChangeBooking =
    fresh?.id === change.booking.id ? { ...change.booking, ...fresh } : change.booking;
  const completing = status === "completed";

  return (
    <AlertDialog open onOpenChange={(open) => !open && onDismiss()}>
      <AlertDialogContent className="max-w-md" onClick={(e) => e.stopPropagation()}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {completing ? "Mark this booking as completed?" : "Cancel this booking?"}
          </AlertDialogTitle>
          <div className="text-sm text-foreground">
            <p className="font-mono font-semibold">{b.booking_number}</p>
            <p>{b.customer_name}</p>
            <p>{formatRentalDate(b.rental_start)} → {formatRentalDate(b.rental_end)}</p>
          </div>
          {completing && !rentalHasEnded(b.rental_end) && (
            <p className="flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">
              <AlertTriangle className="h-4 w-4 shrink-0" /> This rental has not ended yet.
            </p>
          )}
          <AlertDialogDescription>{describeStatusChange(b, status)}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep as it is</AlertDialogCancel>
          <AlertDialogAction
            className={completing ? undefined : "bg-red-600 text-white hover:bg-red-700"}
            onClick={() => onConfirm({ booking: b, status })}
          >
            {completing ? "Yes, mark completed" : "Yes, cancel booking"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default StatusChangeDialog;
