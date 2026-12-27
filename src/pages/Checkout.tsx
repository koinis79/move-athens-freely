import { useState, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import { format, differenceInDays } from "date-fns";
import { CreditCard, Loader2, ShieldCheck, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCart } from "@/context/CartContext";
import { useAuth } from "@/context/AuthContext";
import { useDeliveryZones } from "@/hooks/useDeliveryZones";
import { supabase } from "@/integrations/supabase/client";
import { getPriceForDays } from "@/data/equipment";
import { normalizePhone, PHONE_ERROR } from "@/lib/phone";
import { WHATSAPP_URL } from "@/lib/whatsapp";
import { trackEvent } from "@/lib/analytics";
import { reportClientError } from "@/lib/reportClientError";
import DeliverySection, {
  getDeliveryFee,
  getDeliveryZoneFee,
  getDeliverySurcharge,
  getCollectionSurcharge,
  getDeliveryAddress,
  getDeliveryZoneSlug,
  validateDelivery,
  type DeliveryFormData,
  type DeliveryErrors,
} from "@/components/checkout/DeliverySection";

interface CustomerForm {
  name: string;
  email: string;
  phone: string;
  agreeTerms: boolean;
}

interface CustomerErrors {
  [key: string]: string;
}

const INITIAL_DELIVERY: DeliveryFormData = {
  method: null,
  subType: null,
  deliveryAddress: "",
  shipName: "",
  flightNumber: "",
  pickupLocation: null,
  detectedZone: null,
  manualZone: null,
  timeSlot: "daytime",
  whatsappUpdates: true,
  specialInstructions: "",
  healthConsent: false,
  // Legacy compat
  hotelName: "",
  neighborhood: "",
  roomNumber: "",
  portArrival: undefined,
  portDeparture: undefined,
  arrivalDateTime: undefined,
  preferredDate: undefined,
};



const Checkout = () => {
  const { t } = useTranslation();
  const { items, clearCart } = useCart();
  const { user } = useAuth();
  const { zones, loading: zonesLoading } = useDeliveryZones();
  const navigate = useNavigate();

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Customer info
  const [customer, setCustomer] = useState<CustomerForm>({
    name: "",
    email: "",
    phone: "",
    agreeTerms: false,
  });
  const [customerErrors, setCustomerErrors] = useState<CustomerErrors>({});

  // Delivery
  const [delivery, setDelivery] = useState<DeliveryFormData>(INITIAL_DELIVERY);
  const [deliveryErrors, setDeliveryErrors] = useState<DeliveryErrors>({});
  const [paymentMethod, setPaymentMethod] = useState<"full" | "deposit">("full");

  // Pre-fill from logged-in user
  useEffect(() => {
    if (!user) return;
    supabase
      .from("profiles")
      .select("full_name, email, phone")
      .eq("id", user.id)
      .single()
      .then(({ data }) => {
        if (data) {
          setCustomer((f) => ({
            ...f,
            name: data.full_name ?? f.name,
            email: data.email ?? user.email ?? f.email,
            phone: data.phone ?? f.phone,
          }));
        }
      });
  }, [user]);

  // Redirect if cart is empty
  useEffect(() => {
    if (items.length === 0 && !submitting) navigate("/equipment");
  }, [items, navigate, submitting]);

  // Count the visit once, and only with something to buy.
  const checkoutStartedRef = useRef(false);
  useEffect(() => {
    if (checkoutStartedRef.current || items.length === 0) return;
    checkoutStartedRef.current = true;
    trackEvent("checkout_started");
  }, [items.length]);

  // Seed the delivery form from the zone the customer picked on the product
  // page (BookingPanel). Their explicit choice becomes the manual override, so
  // it wins over address auto-detection instead of being silently re-priced.
  // Runs once, and only if the user hasn't already touched the delivery method.
  const seededZoneRef = useRef(false);
  useEffect(() => {
    if (seededZoneRef.current || delivery.method) return;
    const cartSlug = items.find((i) => i.deliveryZoneSlug)?.deliveryZoneSlug;
    if (!cartSlug) return;
    seededZoneRef.current = true;
    if (cartSlug === "store-pickup") {
      setDelivery((d) => ({ ...d, method: "pickup" }));
    } else {
      setDelivery((d) => ({ ...d, method: "delivery", manualZone: cartSlug }));
    }
  }, [items, delivery.method]);

  // ── Pricing ──────────────────────────────────────────────────────────────
  const lineItems = useMemo(
    () =>
      items.map((item) => {
        const days = Math.max(1, differenceInDays(item.endDate, item.startDate));
        const subtotal = getPriceForDays(item.equipment, days) * item.quantity;
        return { ...item, days, subtotal };
      }),
    [items]
  );

  const equipmentTotal = lineItems.reduce((s, i) => s + i.subtotal, 0);

  const rentalStart = useMemo(
    () =>
      items.length
        ? new Date(Math.min(...items.map((i) => i.startDate.getTime())))
        : new Date(),
    [items]
  );
  const rentalEnd = useMemo(
    () =>
      items.length
        ? new Date(Math.max(...items.map((i) => i.endDate.getTime())))
        : new Date(),
    [items]
  );

  const deliveryFee = getDeliveryFee(delivery, zones, rentalStart, rentalEnd);
  const total = equipmentTotal + deliveryFee;
  // Refundable security deposits: held on the card (not charged) from the day
  // before delivery and released after pick-up (deposit-holds). Shown for
  // information only, never added to the online total.
  const securityDeposit = lineItems.reduce(
    (s, i) => s + (i.equipment.depositAmount ?? 0) * i.quantity,
    0
  );
  const depositAmount = Math.ceil(total * 0.30);
  const remainingAmount = total - depositAmount;
  const chargeAmount = paymentMethod === "full" ? total : depositAmount;

  // ── Form helpers ─────────────────────────────────────────────────────────
  const setC = (field: keyof CustomerForm, value: string | boolean) => {
    setCustomer((f) => ({ ...f, [field]: value }));
    setCustomerErrors((e) => {
      const next = { ...e };
      delete next[field];
      return next;
    });
  };

  const handleDeliveryChange = (updates: Partial<DeliveryFormData>) => {
    setDelivery((d) => ({ ...d, ...updates }));
  };

  const clearDeliveryError = (field: string) => {
    setDeliveryErrors((e) => {
      const next = { ...e };
      delete next[field];
      return next;
    });
  };

  // ── Validation ───────────────────────────────────────────────────────────
  const validate = (): boolean => {
    const cErr: CustomerErrors = {};
    if (!customer.name.trim()) cErr.name = "Full name is required";
    if (!customer.email.trim() || !/\S+@\S+\.\S+/.test(customer.email))
      cErr.email = "Valid email is required";
    if (!customer.phone.trim()) cErr.phone = "Phone number is required";
    else if (!normalizePhone(customer.phone)) cErr.phone = PHONE_ERROR;
    if (!customer.agreeTerms) cErr.agreeTerms = "You must agree to the terms";

    const dErr: DeliveryErrors = validateDelivery(delivery);

    setCustomerErrors(cErr);
    setDeliveryErrors(dErr);
    return Object.keys(cErr).length === 0 && Object.keys(dErr).length === 0;
  };

  // ── Submit ────────────────────────────────────────────────────────────────
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;

    setSubmitting(true);
    setSubmitError(null);

    // validate() guarantees this parses
    const fullPhone = normalizePhone(customer.phone)!;

    try {
      const itemsPayload = lineItems.map((line) => ({
        equipment_id: line.equipment.id,
        quantity: line.quantity,
        price_per_day: line.equipment.priceTier1,
        num_days: line.days,
        subtotal: line.subtotal,
        // Per-item dates: create_booking will price each item from these
        // instead of the client's num_days (rental_start/rental_end are the
        // min/max envelope across items, so they cannot price a mixed cart).
        start_date: format(line.startDate, "yyyy-MM-dd"),
        end_date: format(line.endDate, "yyyy-MM-dd"),
      }));

      const availabilityPayload: {
        equipment_id: string;
        date: string;
        quantity_booked: number;
      }[] = [];
      for (const line of lineItems) {
        const days = differenceInDays(line.endDate, line.startDate);
        for (let d = 0; d < days; d++) {
          const date = new Date(line.startDate);
          date.setDate(date.getDate() + d);
          availabilityPayload.push({
            equipment_id: line.equipment.id,
            date: format(date, "yyyy-MM-dd"),
            quantity_booked: line.quantity,
          });
        }
      }

      const deliveryAddress = getDeliveryAddress(delivery);
      const deliveryNotes = [
        delivery.specialInstructions.trim(),
        delivery.whatsappUpdates ? "WhatsApp updates: YES" : "",
        delivery.method === "pickup"
          ? `Pickup: ${delivery.pickupLocation}`
          : "",
        delivery.shipName.trim()
          ? `Ship: ${delivery.shipName}`
          : "",
        delivery.flightNumber.trim()
          ? `Flight: ${delivery.flightNumber}`
          : "",
      ]
        .filter(Boolean)
        .join(" | ");

      // Resolve delivery zone ID from form selection
      const zoneSlug = getDeliveryZoneSlug(delivery) as string | null;
      let deliveryZoneId: string | null = null;
      if (zoneSlug) {
        const { data: zoneRow } = await supabase
          .from("delivery_zones")
          .select("id")
          .eq("slug", zoneSlug)
          .eq("is_active", true)
          .single();
        deliveryZoneId = zoneRow?.id ?? null;
      }

      const { data, error: rpcErr } = await supabase.rpc("create_booking", {
        p_booking_number: "",
        p_user_id: user?.id ?? null,
        p_customer_name: customer.name.trim(),
        p_customer_email: customer.email.trim(),
        p_customer_phone: fullPhone,
        p_delivery_zone_id: deliveryZoneId,
        p_delivery_address: deliveryAddress,
        p_delivery_time_slot: delivery.timeSlot || "daytime",
        p_delivery_notes: deliveryNotes || null,
        p_rental_start: format(rentalStart, "yyyy-MM-dd"),
        p_rental_end: format(rentalEnd, "yyyy-MM-dd"),
        p_num_days: Math.max(1, differenceInDays(rentalEnd, rentalStart)),
        p_subtotal: equipmentTotal,
        p_delivery_fee: deliveryFee,
        p_total_amount: total,
        p_items: itemsPayload,
        p_availability: availabilityPayload,
      });

      if (rpcErr || !data || (Array.isArray(data) && data.length === 0)) {
        const message = rpcErr?.message ?? "Failed to create booking — no data returned";
        reportClientError("checkout", message, {
          code: rpcErr?.code,
          start_date: format(rentalStart, "yyyy-MM-dd"),
          end_date: format(rentalEnd, "yyyy-MM-dd"),
          zone: zoneSlug,
          items: lineItems.map((line) => ({
            slug: line.equipment.slug,
            start_date: format(line.startDate, "yyyy-MM-dd"),
            end_date: format(line.endDate, "yyyy-MM-dd"),
            quantity: line.quantity,
          })),
        });
        throw new Error(message);
      }

      const row = Array.isArray(data) ? data[0] : data;
      const bookingNumber = row?.booking_number;

      if (!bookingNumber) {
        throw new Error(
          `Booking created but no booking_number returned. Raw: ${JSON.stringify(data)}`
        );
      }

      /**
       * Record the Art. 9(2)(a) consent against the booking.
       *
       * Written as an UPDATE after create_booking rather than as new RPC
       * parameters, deliberately: changing the signature of the price-validating
       * booking RPC to carry a consent flag is risk with no benefit, and the
       * anonymous-insert path has no business writing to that function's contract.
       * The booking exists either way; only the consent record would be missing if
       * this failed, which is why it does not throw and block the payment.
       *
       * NULL stays NULL when no text was entered — no text, no consent needed.
       */
      if (delivery.specialInstructions.trim().length > 0) {
        // Via RPC, not a direct UPDATE: the bookings UPDATE policy is
        // (auth.uid() = user_id AND status = 'pending'), and a guest booking has
        // user_id NULL — so a direct write is silently dropped by RLS for exactly
        // the customers who most often use this field.
        const { error: consentErr } = await supabase.rpc("record_health_consent", {
          p_booking_number: bookingNumber,
        });
        if (consentErr) {
          console.error("Failed to record health consent:", consentErr.message);
        }
      }

      const {
        data: { session: supabaseSession },
      } = await supabase.auth.getSession();
      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL ?? "https://lmgpuqgwkiapgpdsxvmb.supabase.co"}/functions/v1/create-checkout-session`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey:
              import.meta.env.VITE_SUPABASE_ANON_KEY ??
              "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxtZ3B1cWd3a2lhcGdwZHN4dm1iIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzIzNjc1NzksImV4cCI6MjA4Nzk0MzU3OX0.WTs1-rimMSZtPoedl7qgxiWXGOJm8-yMaUEKfU7XuCI",
            ...(supabaseSession?.access_token
              ? { Authorization: `Bearer ${supabaseSession.access_token}` }
              : {}),
          },
          body: JSON.stringify({ booking_number: bookingNumber, customer_email: customer.email.trim(), payment_type: paymentMethod }),
        }
      );

      const result = await res.json();
      if (!res.ok || !result.url) {
        throw new Error(
          result.error ?? `Edge function failed (HTTP ${res.status})`
        );
      }

      trackEvent("payment_page_opened");
      window.location.href = result.url;
    } catch (err: any) {
      const msg = err?.message ?? "Something went wrong. Please try again.";
      console.error("[Checkout] Error:", msg, err);
      setSubmitError(msg);
      setSubmitting(false);
    }
  };

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="container py-10 md:py-16">
      <nav className="mb-6 text-sm text-muted-foreground flex items-center gap-1.5">
        <Link to="/" className="hover:text-primary transition-colors">
          Home
        </Link>
        <span>&gt;</span>
        <Link to="/cart" className="hover:text-primary transition-colors">
          Cart
        </Link>
        <span>&gt;</span>
        <span className="text-foreground font-medium">Checkout</span>
      </nav>

      <h1 className="text-3xl font-heading font-bold text-foreground mb-8">
        Checkout
      </h1>

      <form onSubmit={handleSubmit}>
        <div className="grid gap-8 lg:grid-cols-[1fr_380px]">
          {/* ── Left: form ──────────────────────────────────────────── */}
          <div className="space-y-8">
            {/* Customer info */}
            <section className="rounded-2xl border bg-card p-6 space-y-4">
              <h2 className="font-heading font-semibold text-lg text-foreground">
                Your Information
              </h2>
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="name">Full Name *</Label>
                  <Input
                    id="name"
                    placeholder="e.g. Sarah Mitchell"
                    value={customer.name}
                    onChange={(e) => setC("name", e.target.value)}
                    className={customerErrors.name ? "border-destructive" : ""}
                  />
                  {customerErrors.name && (
                    <p className="text-xs text-destructive">
                      {customerErrors.name}
                    </p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="email">Email Address *</Label>
                  <Input
                    id="email"
                    type="email"
                    placeholder="you@example.com"
                    value={customer.email}
                    onChange={(e) => setC("email", e.target.value)}
                    className={customerErrors.email ? "border-destructive" : ""}
                  />
                  {customerErrors.email && (
                    <p className="text-xs text-destructive">
                      {customerErrors.email}
                    </p>
                  )}
                </div>

                {/* Phone with country code */}
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="phone">Phone Number *</Label>
                  <Input
                    id="phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="e.g. +44 7700 900123"
                    value={customer.phone}
                    onChange={(e) => setC("phone", e.target.value)}
                    className={customerErrors.phone ? "border-destructive" : ""}
                  />
                  <p className="text-xs text-muted-foreground">
                    Include your country code (+30 Greece, +44 UK, +81 Japan…)
                  </p>
                  {customerErrors.phone && (
                    <p className="text-xs text-destructive">
                      {customerErrors.phone}
                    </p>
                  )}
                </div>
              </div>
            </section>

            {/* Delivery section */}
            <DeliverySection
              data={delivery}
              errors={deliveryErrors}
              onChange={handleDeliveryChange}
              clearError={clearDeliveryError}
              deliveryDate={rentalStart}
              collectionDate={rentalEnd}
              zones={zones}
              zonesLoading={zonesLoading}
            />

            {/* Terms */}
            <section className="rounded-2xl border bg-card p-6">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={customer.agreeTerms}
                  onChange={(e) => setC("agreeTerms", e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-border"
                />
                <span className="text-sm text-muted-foreground">
                  I agree to the{" "}
                  <Link
                    to="/terms-of-service"
                    className="text-primary hover:underline"
                    target="_blank"
                  >
                    Terms of Service
                  </Link>{" "}
                  and{" "}
                  <Link
                    to="/privacy-policy"
                    className="text-primary hover:underline"
                    target="_blank"
                  >
                    Privacy Policy
                  </Link>
                  . I understand that payment is due on delivery unless otherwise
                  arranged.
                </span>
              </label>
              {customerErrors.agreeTerms && (
                <p className="text-xs text-destructive mt-2">
                  {customerErrors.agreeTerms}
                </p>
              )}
            </section>


            {/* ── Payment method ── */}
            <div className="space-y-3">
              <h2 className="text-xl font-heading font-semibold text-foreground">
                Payment Method
              </h2>

              <label
                className={cn(
                  "flex items-start gap-3 rounded-xl border-2 p-4 cursor-pointer transition-all",
                  paymentMethod === "full"
                    ? "border-primary bg-primary/5"
                    : "border-border hover:border-primary/40"
                )}
              >
                <input
                  type="radio"
                  name="paymentMethod"
                  value="full"
                  checked={paymentMethod === "full"}
                  onChange={() => setPaymentMethod("full")}
                  className="mt-1 accent-primary"
                />
                <CreditCard className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                <div>
                  <p className="font-semibold text-foreground">
                    Pay Now{" "}
                    <span className="text-primary">€{total}</span>
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Full payment via card. Nothing to pay on delivery.
                  </p>
                </div>
              </label>

              <label
                className={cn(
                  "flex items-start gap-3 rounded-xl border-2 p-4 cursor-pointer transition-all",
                  paymentMethod === "deposit"
                    ? "border-primary bg-primary/5"
                    : "border-border hover:border-primary/40"
                )}
              >
                <input
                  type="radio"
                  name="paymentMethod"
                  value="deposit"
                  checked={paymentMethod === "deposit"}
                  onChange={() => setPaymentMethod("deposit")}
                  className="mt-1 accent-primary"
                />
                <Wallet className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                <div>
                  <p className="font-semibold text-foreground">
                    Pay on Delivery{" "}
                    <span className="text-primary">€{depositAmount} deposit now</span>
                  </p>
                  <p className="text-sm text-muted-foreground">
                    30% deposit via card. Pay remaining €{remainingAmount} on delivery (cash or card).
                  </p>
                </div>
              </label>
            </div>
            {submitError && (
              <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
                {submitError}
              </div>
            )}
          </div>

          {/* ── Right: order summary ────────────────────────────────── */}
          <div className="lg:sticky lg:top-24 h-fit space-y-4">
            <div className="rounded-2xl border bg-card p-6 space-y-4">
              <h2 className="font-heading font-semibold text-lg text-foreground">
                Order Summary
              </h2>

              <div className="space-y-3">
                {lineItems.map((line) => (
                  <div key={line.equipment.id} className="flex gap-3">
                    <div className="h-12 w-12 shrink-0 rounded-lg bg-muted flex items-center justify-center text-xl">
                      {line.equipment.category === "Mobility Scooter"
                        ? "🛵"
                        : line.equipment.category === "Power Wheelchair"
                          ? "⚡"
                          : line.equipment.category === "Rollator"
                            ? "🦯"
                            : "♿"}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-foreground truncate">
                        {line.equipment.name}
                        {line.quantity > 1 ? ` × ${line.quantity}` : ""}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {format(line.startDate, "dd MMM")} –{" "}
                        {format(line.endDate, "dd MMM yyyy")} · {line.days}d
                      </p>
                    </div>
                    <p className="text-sm font-semibold text-foreground shrink-0">
                      €{line.subtotal}
                    </p>
                  </div>
                ))}
              </div>

              <div className="border-t pt-3 space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Equipment</span>
                  <span className="font-medium">€{equipmentTotal}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Delivery</span>
                  <span className="font-medium">
                    {delivery.method
                      ? deliveryFee === 0
                        ? (
                          <span className="text-accent font-bold">Free</span>
                        )
                        : `€${deliveryFee}`
                      : "—"}
                  </span>
                </div>
                {delivery.method === "delivery" &&
                  (getDeliverySurcharge(delivery.method, delivery.timeSlot, rentalStart) > 0 ||
                    getCollectionSurcharge(delivery.method, rentalEnd) > 0) && (
                  <div className="text-xs text-muted-foreground text-right -mt-1 space-y-0.5">
                    <p>
                      €{getDeliveryZoneFee(delivery, zones)} zone
                      {getDeliverySurcharge(delivery.method, delivery.timeSlot, rentalStart) > 0 &&
                        ` + €${getDeliverySurcharge(delivery.method, delivery.timeSlot, rentalStart)} delivery surcharge`}
                    </p>
                    {getCollectionSurcharge(delivery.method, rentalEnd) > 0 && (
                      <p>Sunday collection service +€{getCollectionSurcharge(delivery.method, rentalEnd)}</p>
                    )}
                  </div>
                )}
                <div className="flex justify-between border-t pt-2">
                  <span className="font-bold text-foreground text-base">
                    Total
                  </span>
                  <span className="font-bold text-xl text-primary">
                    €{total}
                  </span>
                </div>
                {paymentMethod === "deposit" && (
                  <>
                    <div className="flex justify-between text-sm text-primary font-medium">
                      <span>Deposit (30%)</span>
                      <span>€{depositAmount}</span>
                    </div>
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>Due on delivery</span>
                      <span>€{remainingAmount}</span>
                    </div>
                  </>
                )}
                {securityDeposit > 0 && (
                  <p className="border-t pt-2 text-xs text-muted-foreground">
                    {t("product.securityDepositNote", { amount: securityDeposit })}
                  </p>
                )}
              </div>

              <div className="rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground space-y-1">
                <p>
                  <span className="font-medium text-foreground">
                    Rental period:{" "}
                  </span>
                  {format(rentalStart, "dd MMM yyyy")} →{" "}
                  {format(rentalEnd, "dd MMM yyyy")}
                </p>
              </div>

              <Button
                type="submit"
                size="lg"
                className="w-full rounded-xl text-base font-bold"
                disabled={submitting}
              >
                {submitting ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Processing...
                  </>
                ) : paymentMethod === "full" ? (
                  `Pay €${total}`
                ) : (
                  `Pay €${depositAmount} Deposit`
                )}
              </Button>

              <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5 text-accent" />
                Secure payment via Stripe. Free cancellation up to 48h.
              </p>

              {/* Replaces the floating chat/WhatsApp buttons, which are hidden
                  on checkout. FunnelTracker counts the click as whatsapp_click. */}
              <p className="text-center text-sm">
                <a
                  href={WHATSAPP_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary underline underline-offset-4 hover:text-primary/80"
                >
                  {t("checkout.waQuestions")}
                </a>
              </p>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
};

export default Checkout;
