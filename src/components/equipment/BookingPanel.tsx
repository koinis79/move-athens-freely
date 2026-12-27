import { useState, useEffect, useMemo, useRef } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { format, differenceInDays, addDays } from "date-fns";
import type { DateRange } from "react-day-picker";
import { ArrowRight, CalendarIcon, Minus, Plus, ShieldCheck, ShoppingCart } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useTranslation } from "react-i18next";
import { supabase } from "@/integrations/supabase/client";
import { getPriceForDays, getTierRange, type EquipmentItem } from "@/data/equipment";
import { useCart } from "@/context/CartContext";
import { useToast } from "@/hooks/use-toast";
import { useIsMobile } from "@/hooks/use-mobile";
import { getCollectionSurcharge, getDeliverySurcharge } from "@/components/checkout/DeliverySection";
import { trackEvent } from "@/lib/analytics";
import { useMobileStickyBar } from "@/hooks/useMobileStickyBar";

interface DeliveryZone {
  id: string;
  name_en: string;
  slug: string;
  delivery_fee: number;
}

interface Props {
  item: EquipmentItem;
}

const TIER_LABELS = [
  { days: "1–3 days", tier: "priceTier1" as const },
  { days: "4–7 days", tier: "priceTier2" as const },
  { days: "8–14 days", tier: "priceTier3" as const },
  { days: "15–30 days", tier: "priceTier4" as const },
];

/**
 * Maximum prefillable rental span, in days.
 *
 * Taken from the top pricing tier's own label ("15–30 days"). NOTE: the app does
 * not actually enforce a ceiling anywhere — getPriceForDays() returns tier 4 for
 * any span above 14 days, and the calendar only disables dates before today. So
 * this cap makes the PREFILL stricter than manual selection on purpose: a link is
 * attacker-controllable input, a calendar click is not.
 */
const MAX_RENTAL_DAYS = 30;

const WHATSAPP_MONTHLY_URL =
  "https://wa.me/306974633697?text=Hi!%20I%27d%20like%20a%20monthly%20rate%20for%20a%20rental%20longer%20than%2030%20days.";

/** The link path reuses the same ceiling — one number, three layers. */
const MAX_PREFILL_DAYS = MAX_RENTAL_DAYS;

/**
 * Parse a strict YYYY-MM-DD string into a LOCAL-midnight Date, or null.
 *
 * Local midnight, not `new Date(str)`, which parses as UTC and can land on the
 * previous calendar day west of Greenwich — that would make a same-day link fail
 * the "today or later" test for some visitors.
 *
 * The round-trip check rejects real-looking nonsense: "2026-02-30" would
 * otherwise roll forward to March 2nd rather than being refused.
 */
function parseIsoDateLocal(value: string | null): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setHours(0, 0, 0, 0);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return dt;
}

const BookingPanel = ({ item }: Props) => {
  const { t } = useTranslation();
  const { addItem, items: cartItems } = useCart();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [dateRange, setDateRange] = useState<DateRange | undefined>();
  const [qty, setQty] = useState(1);
  const [zoneId, setZoneId] = useState<string>();
  const [zones, setZones] = useState<DeliveryZone[]>([]);
  const [added, setAdded] = useState(false);
  const [calOpen, setCalOpen] = useState(false);
  const [zoneError, setZoneError] = useState(false);
  const [pendingCheckout, setPendingCheckout] = useState(false);
  const datePickerRef = useRef<HTMLDivElement>(null);
  const zonePickerRef = useRef<HTMLDivElement>(null);
  // Phones (<768px) don't ask for the delivery zone here: Checkout asks
  // delivery/pickup + zone anyway, so it was the same question twice. Items
  // are added without a zone and Checkout's own form prices the delivery.
  // Desktop keeps the zone select and still requires it.
  const isMobile = useIsMobile();
  const zoneRequired = !isMobile;

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const startDate = dateRange?.from;
  const endDate = dateRange?.to;

  /**
   * Optional ?start=YYYY-MM-DD&end=YYYY-MM-DD prefill (used by the chat
   * assistant's product links).
   *
   * This ONLY fills the picker. Every downstream step is derived rather than
   * stored — numDays is a useMemo on the dates, subtotal a useMemo on numDays via
   * getPriceForDays(), total adds the zone fee — so a prefilled range recomputes
   * the price exactly as a click would, and nothing can be bypassed. Add-to-cart
   * and checkout keep their own guards.
   *
   * Any invalid or hostile combination is ignored SILENTLY, leaving an empty
   * picker and no error: a bad link should look like an ordinary visit, not like
   * a broken page.
   *
   * Applied once, guarded by a ref, so it can never fight a later manual edit.
   */
  const prefillApplied = useRef(false);
  const stickyBarRef = useMobileStickyBar();
  useEffect(() => {
    if (prefillApplied.current) return;
    prefillApplied.current = true;

    const from = parseIsoDateLocal(searchParams.get("start"));
    const to = parseIsoDateLocal(searchParams.get("end"));
    if (!from || !to) return;
    if (from < today) return;                                  // no past starts
    if (to <= from) return;                                    // end must follow start
    if (differenceInDays(to, from) > MAX_PREFILL_DAYS) return;  // bounded span

    setDateRange({ from, to });
  }, [searchParams, today]);

  // Fetch delivery zones from Supabase
  useEffect(() => {
    supabase
      .from("delivery_zones")
      .select("id, name_en, slug, delivery_fee")
      .eq("is_active", true)
      .order("sort_order")
      .then(({ data }) => {
        if (data) setZones(data as DeliveryZone[]);
      });
  }, []);

  const numDays = useMemo(() => {
    if (!startDate || !endDate) return 0;
    const d = differenceInDays(endDate, startDate);
    return d > 0 ? d : 0;
  }, [startDate, endDate]);

  const subtotal = useMemo(() => {
    if (numDays === 0) return 0;
    return getPriceForDays(item, numDays) * qty;
  }, [numDays, qty, item]);

  /** True once the picked span hits the ceiling; drives the WhatsApp nudge. */
  const atMaxRental = numDays >= MAX_RENTAL_DAYS;

  const selectedZone = zones.find((z) => z.id === zoneId);
  const deliveryFee = selectedZone?.delivery_fee ?? 0;
  const total = subtotal + deliveryFee;

  /** "€79 — same price for up to 3 days": the tier's real boundaries. */
  const tierRange = getTierRange(numDays);
  const unitPrice = numDays > 0 ? getPriceForDays(item, numDays) : 0;
  const priceLine = tierRange.min === 1
    ? t("product.samePriceUpTo", { price: unitPrice, max: tierRange.max })
    : t("product.samePriceRange", { price: unitPrice, min: tierRange.min, max: tierRange.max });

  /**
   * Date-dependent delivery fees, from the same functions Checkout uses (and
   * create_booking mirrors): Sunday delivery and Sunday collection. Store
   * pickup has none. The evening-slot surcharge depends on the slot picked at
   * Checkout, not on the dates, so it is shown there.
   */
  const dateFees = (() => {
    if (!startDate || !endDate || numDays === 0) return null;
    if (selectedZone?.slug === "store-pickup") return t("product.feeNone");
    const parts: string[] = [];
    const delivery = getDeliverySurcharge("delivery", "daytime", startDate);
    const collection = getCollectionSurcharge("delivery", endDate);
    if (delivery > 0) parts.push(t("product.feeSundayDelivery", { amount: delivery }));
    if (collection > 0) parts.push(t("product.feeSundayCollection", { amount: collection }));
    return parts.length ? parts.join(" · ") : t("product.feeNone");
  })();

  const dateRangeLabel = () => {
    if (startDate && endDate) {
      return `${format(startDate, "MMM d")} – ${format(endDate, "MMM d")}`;
    }
    if (startDate) {
      return `${format(startDate, "MMM d")} – ...`;
    }
    return "Select dates";
  };

  const handleAddToCart = () => {
    if (!startDate || !endDate || numDays === 0) return;
    // Layer 2 of 3. The calendar should make this unreachable, but a guard that
    // depends on another layer being correct is not a guard.
    if (numDays > MAX_RENTAL_DAYS) return;

    // Desktop: nudge the user to select a zone. Phones: chosen at checkout.
    if (!zoneId && zoneRequired) {
      setZoneError(true);
      zonePickerRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(() => setZoneError(false), 3000);
      return;
    }

    addItem({
      equipment: item,
      startDate,
      endDate,
      quantity: qty,
      deliveryZone: selectedZone?.name_en,
      deliveryZoneSlug: selectedZone?.slug,
      deliveryFee,
    });

    // GA4: add_to_cart
    trackEvent("book_now_click");
    trackEvent("add_to_cart", {
      currency: "EUR",
      value: subtotal,
      item_id: item.slug,
      item_name: item.name,
      item_category: item.category,
      quantity: qty,
      num_days: numDays,
    });

    setAdded(true);
    setTimeout(() => setAdded(false), 2000);
    toast({
      title: "Added to cart!",
      description: `${item.name}${qty > 1 ? ` × ${qty}` : ""} added for ${numDays} day${numDays !== 1 ? "s" : ""}.`,
      action: (
        <Link
          to="/cart"
          className="inline-flex h-8 items-center justify-center rounded-md border border-input bg-transparent px-3 text-sm font-medium ring-offset-background transition-colors hover:bg-accent hover:text-accent-foreground"
        >
          View Cart
        </Link>
      ),
    });
  };



  // Navigate to checkout after cart is updated from Rent Now
  useEffect(() => {
    if (pendingCheckout && cartItems.length > 0) {
      setPendingCheckout(false);
      navigate("/checkout");
    }
  }, [pendingCheckout, cartItems.length, navigate]);

  const handleRentNow = () => {
    if (!startDate || !endDate || numDays === 0) {
      datePickerRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (numDays > MAX_RENTAL_DAYS) {
      datePickerRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (!zoneId && zoneRequired) {
      setZoneError(true);
      zonePickerRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(() => setZoneError(false), 3000);
      return;
    }

    addItem({
      equipment: item,
      startDate,
      endDate,
      quantity: qty,
      deliveryZone: selectedZone?.name_en,
      deliveryZoneSlug: selectedZone?.slug,
      deliveryFee,
    });

    trackEvent("book_now_click");
    trackEvent("add_to_cart", {
      currency: "EUR",
      value: subtotal,
      item_id: item.slug,
      item_name: item.name,
      item_category: item.category,
      quantity: qty,
      num_days: numDays,
    });

    setPendingCheckout(true);
  };
  const hasDates = !!startDate && !!endDate && numDays > 0;

  /** Phone bottom bar, the one main action: "Select dates" opens the
   *  calendar; once dates are set it is "Rent now". */
  const handleMobileButton = () => {
    if (!hasDates) {
      datePickerRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      setCalOpen(true);
    } else {
      handleRentNow();
    }
  };

  return (
    <div className="space-y-6">
      {/* Tier pricing table */}
      <div className="rounded-xl border bg-card p-5 space-y-3">
        <div className="flex items-baseline justify-between">
          <h3 className="font-heading font-semibold text-foreground">Pricing</h3>
          <div className="flex items-baseline gap-1">
            <span className="text-xs text-muted-foreground">from</span>
            <span className="text-2xl font-bold text-primary">€{item.priceTier1}</span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {TIER_LABELS.map(({ days, tier }, idx) => {
            const isPopular = tier === "priceTier2"; // 4-7 days — sweet spot
            const avgPerDay = item[tier] / [3, 7, 14, 30][idx];
            const tier1PerDay = item.priceTier1 / 3;
            const savingsPct = idx > 0 ? Math.round((1 - avgPerDay / tier1PerDay) * 100) : 0;
            return (
              <div
                key={tier}
                className={`relative rounded-lg border p-3 transition-colors ${
                  isPopular
                    ? "border-primary bg-primary/5 ring-1 ring-primary/30"
                    : "border-border bg-card"
                }`}
              >
                {isPopular && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 rounded-full bg-primary text-primary-foreground px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider whitespace-nowrap">
                    Most Popular
                  </span>
                )}
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">{days}</p>
                <p className={`mt-1 text-xl font-bold ${isPopular ? "text-primary" : "text-foreground"}`}>
                  €{item[tier]}
                </p>
                <div className="mt-0.5 flex flex-col gap-0.5">
                  <p className="text-[10px] font-medium text-muted-foreground">
                    (~€{Math.round(avgPerDay)}/day)
                  </p>
                  {savingsPct > 0 && (
                    <p className="text-[10px] font-medium text-emerald-600">
                      Save {savingsPct}% per day
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="rounded-md bg-muted/50 p-2 mt-1 border border-border/50">
          <p className="text-xs text-muted-foreground text-center">
            Prices are <strong className="font-semibold text-foreground">per rental period</strong>, not per day. Longer stays = better value.
          </p>
        </div>
      </div>

      {/* Booking form */}
      <div className="rounded-xl border bg-card p-5 space-y-4">
        <h3 className="font-heading font-semibold text-foreground">
          Book this equipment
        </h3>

        {/* Date range picker */}
        <div ref={datePickerRef} className="space-y-1.5">
          <label className="text-sm font-medium text-foreground">
            Rental Dates
          </label>
          <Popover open={calOpen} onOpenChange={setCalOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                className={cn(
                  "w-full justify-start text-left font-normal",
                  !startDate && "text-muted-foreground"
                )}
              >
                <CalendarIcon className="mr-2 h-4 w-4 shrink-0" />
                {dateRangeLabel()}
              </Button>
            </PopoverTrigger>
            <PopoverContent
              className="w-auto p-0 z-50 bg-background border border-border shadow-lg"
              align="start"
              sideOffset={8}
            >
              <Calendar
                mode="range"
                selected={dateRange}
                onSelect={(range) => {
                  setDateRange(range);
                  if (range?.from && range?.to) setCalOpen(false);
                }}
                disabled={(d) => {
                  if (d < today) return true;
                  // Layer 1 of 3: while the end date is being picked, nothing
                  // beyond start + MAX_RENTAL_DAYS is selectable. Only applied
                  // mid-range — once both ends are set, a fresh click starts a
                  // new range and must not be constrained by the old start.
                  if (dateRange?.from && !dateRange?.to) {
                    return d > addDays(dateRange.from, MAX_RENTAL_DAYS);
                  }
                  return false;
                }}
                numberOfMonths={1}
                initialFocus
                className="p-3 pointer-events-auto max-w-[calc(100vw-2rem)]"
              />
            </PopoverContent>
          </Popover>

          {/* Shown the moment the ceiling is reached, so the limit reads as an
              offer to help rather than a dead end. */}
          {atMaxRental && (
            <p className="text-xs leading-snug text-muted-foreground">
              {t("product.maxRentalNudge")}{" "}
              <a
                href={WHATSAPP_MONTHLY_URL}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => trackEvent("max_rental_whatsapp_click")}
                className="font-medium text-primary underline underline-offset-2"
              >
                WhatsApp
              </a>
            </p>
          )}
        </div>

        {/* Quantity */}
        <div className="space-y-1.5">
          <label className="text-sm font-medium text-foreground">
            Quantity
          </label>
          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              size="icon"
              className="h-9 w-9"
              disabled={qty <= 1}
              onClick={() => setQty((q) => Math.max(1, q - 1))}
            >
              <Minus className="h-4 w-4" />
            </Button>
            <span className="w-8 text-center font-semibold text-foreground">
              {qty}
            </span>
            <Button
              variant="outline"
              size="icon"
              className="h-9 w-9"
              disabled={qty >= 5}
              onClick={() => setQty((q) => Math.min(5, q + 1))}
            >
              <Plus className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Delivery zone: desktop only. Phones choose it at checkout. */}
        <div ref={zonePickerRef} className="hidden md:block space-y-1.5">
          <label className="text-sm font-medium text-foreground">
            Delivery Zone
          </label>
          <Select value={zoneId} onValueChange={(v) => { setZoneId(v); setZoneError(false); }}>
            <SelectTrigger className={cn("w-full", zoneError && "border-destructive ring-2 ring-destructive/20")}>
              <SelectValue placeholder="Select delivery zone" />
            </SelectTrigger>
            <SelectContent>
              {zones.map((z) => (
                <SelectItem key={z.id} value={z.id}>
                  {z.name_en}
                  {z.slug === "store-pickup"
                    ? " — Free (choose location at checkout)"
                    : z.delivery_fee === 0 ? " — Free" : ` — €${z.delivery_fee}`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {zoneError && (
            <p className="text-sm text-destructive mt-1.5">
              Please select where we should deliver
            </p>
          )}
          {dateFees && (
            <p className="text-xs text-muted-foreground mt-1">{dateFees}</p>
          )}
        </div>

        {/* Phones: no zone select, so say where delivery is chosen. */}
        <div className="space-y-1 md:hidden">
          <p className="text-sm font-medium text-foreground">{t("product.deliveryAtCheckout")}</p>
          {dateFees && <p className="text-xs text-muted-foreground">{dateFees}</p>}
        </div>

        {/* Price summary */}
        {numDays > 0 && (
          <div className="rounded-lg border border-primary/20 bg-primary/5 p-4 text-sm space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-medium text-foreground">{priceLine}</span>
              {qty > 1 && (
                <span className="shrink-0 font-semibold text-foreground">× {qty} = €{subtotal}</span>
              )}
            </div>

            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Delivery fee</span>
              {zoneId ? (
                <span className="font-medium text-foreground">
                  {deliveryFee === 0 ? "Free" : `€${deliveryFee}`}
                </span>
              ) : (
                <span className="text-xs italic text-muted-foreground">
                  <span className="md:hidden">{t("product.deliveryAtCheckout")}</span>
                  <span className="hidden md:inline">Select delivery zone</span>
                </span>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-primary/20 pt-2.5">
              <span className="font-semibold text-foreground">Total</span>
              <span className="text-2xl font-bold text-primary">
                €{total}
                {!zoneId && <span className="text-sm font-normal text-muted-foreground"> + delivery</span>}
              </span>
            </div>
          </div>
        )}

        {/* Refundable security deposit, NOT part of the total above: held on the
            card from the day before delivery and released after pick-up
            (create-checkout-session saves the card, deposit-holds places and
            releases the hold). */}
        {item.depositAmount > 0 && (
          <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
            <span>{t("product.securityDepositNote", { amount: item.depositAmount })}</span>
          </div>
        )}

        <Button
          size="lg"
          className="w-full rounded-xl text-lg py-6 font-bold"
          disabled={!hasDates}
          onClick={handleRentNow}
        >
          {hasDates ? (
            <>
              Rent Now
              <ArrowRight className="ml-2 h-5 w-5" />
            </>
          ) : (
            <>
              {/* Phones say why it is disabled; desktop is unchanged. */}
              <span className="md:hidden">{t("product.pickDatesFirst")}</span>
              <span className="hidden md:inline-flex md:items-center">
                Rent Now
                <ArrowRight className="ml-2 h-5 w-5" />
              </span>
            </>
          )}
        </Button>
        <p className="text-center text-xs text-muted-foreground -mt-2">
          Takes 2 minutes · No account needed
        </p>

        <Button
          variant="outline"
          size="lg"
          className="w-full rounded-xl text-base"
          disabled={!startDate || !endDate || numDays === 0 || added}
          onClick={handleAddToCart}
        >
          <ShoppingCart className="mr-2 h-5 w-5" />
          {added ? "Added!" : "Add to Cart"}
        </Button>

        <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
          <ShieldCheck className="h-3.5 w-3.5 text-accent" />
          Free cancellation up to 48 hours before delivery
        </p>
      </div>

      {/* Sticky Mobile Booking Bar */}
      <div ref={stickyBarRef} className="fixed bottom-0 left-0 right-0 border-t border-border bg-background p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-[0_-4px_12px_rgba(0,0,0,0.1)] z-50 md:hidden">
        <div className="flex items-center justify-between gap-4 max-w-lg mx-auto">
          <div className="flex flex-col">
            {numDays > 0 ? (
              <>
                <span className="text-xs text-muted-foreground">
                  {numDays} day{numDays !== 1 ? "s" : ""}{qty > 1 ? ` × ${qty}` : ""}
                </span>
                <span className="text-xl font-bold text-primary">€{subtotal}</span>
              </>
            ) : (
              <>
                <span className="text-xs text-muted-foreground">From</span>
                <span className="text-xl font-bold text-primary">€{item.priceTier1}</span>
              </>
            )}
          </div>
          <Button
            size="lg"
            className="flex-1 max-w-[200px] rounded-xl text-base"
            onClick={handleMobileButton}
          >
            {hasDates ? (
              <>
                <ShoppingCart className="mr-2 h-4 w-4" />
                {t("product.rentNow")}
              </>
            ) : (
              <>
                <CalendarIcon className="mr-2 h-4 w-4" />
                {t("product.selectDates")}
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
};

export default BookingPanel;
