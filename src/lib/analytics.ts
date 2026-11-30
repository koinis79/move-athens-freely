/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    gtag?: (...args: any[]) => void;
  }
}

/**
 * Funnel events, in funnel order. These are ALSO counted in our own database
 * (site_events) for every visitor, with nothing personal in them. The list is
 * repeated in log_site_event(), which ignores any other name.
 */
export const FUNNEL_EVENTS = [
  "view_equipment_click",
  "product_open",
  "book_now_click",
  "whatsapp_click",
  "checkout_started",
  "payment_page_opened",
] as const;
export type FunnelEvent = (typeof FUNNEL_EVENTS)[number];

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL ?? "https://lmgpuqgwkiapgpdsxvmb.supabase.co";
const SUPABASE_ANON_KEY =
  import.meta.env.VITE_SUPABASE_ANON_KEY ??
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxtZ3B1cWd3a2lhcGdwZHN4dm1iIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzIzNjc1NzksImV4cCI6MjA4Nzk0MzU3OX0.WTs1-rimMSZtPoedl7qgxiWXGOJm8-yMaUEKfU7XuCI";

const isAdminPath = (path: string) => /^\/admin(\/|$)/.test(path);

/** Page path as stored: no query or hash, and never a booking number. */
export function funnelPath(pathname: string): string {
  return /^\/booking(\/|$)/.test(pathname) ? "/booking/confirmation" : pathname.slice(0, 200);
}

export function deviceType(ua: string, maxTouchPoints = 0): "desktop" | "mobile" | "tablet" {
  // iPadOS presents itself as a Mac; only the touch points give it away.
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)) return "tablet";
  if (/Android/i.test(ua) && !/Mobile/i.test(ua)) return "tablet";
  return /Mobi|iPhone|iPod|Android/i.test(ua) ? "mobile" : "desktop";
}

/**
 * Fire-and-forget. A plain fetch rather than the supabase client: it must carry
 * the anon key only (never a signed-in visitor's token), and keepalive lets it
 * outlive the redirect to Stripe or WhatsApp. Production site only, so previews
 * and local development don't inflate the numbers.
 */
function logSiteEvent(event: FunnelEvent): void {
  try {
    if (!/(^|\.)movability\.gr$/.test(window.location.hostname)) return;
    void fetch(`${SUPABASE_URL}/rest/v1/rpc/log_site_event`, {
      method: "POST",
      keepalive: true,
      credentials: "omit",
      referrerPolicy: "no-referrer",
      headers: {
        "Content-Type": "application/json",
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      },
      body: JSON.stringify({
        p_event: event,
        p_path: funnelPath(window.location.pathname),
        p_device: deviceType(navigator.userAgent, navigator.maxTouchPoints),
      }),
    }).catch(() => {});
  } catch {
    /* counting must never break the page */
  }
}

/**
 * Which funnel event, if any, a click on a link is. Used by FunnelTracker, so
 * every current and future link is covered without per-button wiring.
 */
export function funnelEventForLink(href: string, currentPath: string): FunnelEvent | null {
  let url: URL;
  try {
    url = new URL(href, window.location.origin);
  } catch {
    return null;
  }
  if (/(^|\.)(wa\.me|whatsapp\.com)$/.test(url.hostname) || url.protocol === "whatsapp:") return "whatsapp_click";
  if (url.origin !== window.location.origin) return null;

  const path = url.pathname.replace(/\/+$/, "") || "/";
  const here = currentPath.replace(/\/+$/, "") || "/";
  // /equipment/<category>/<product>, from the homepage or a listing. Not from a
  // product page's "related" cards: that visitor is already inside a product.
  if (/^\/equipment\/[^/]+\/[^/]+$/.test(path)) {
    return here === "/" || /^\/equipment(\/[^/]+)?$/.test(here) ? "product_open" : null;
  }
  if (here === "/" && /^\/equipment(\/[^/]+)?$/.test(path)) return "view_equipment_click";
  return null;
}

/**
 * Fire a GA4 custom event (no-ops unless the visitor consented and gtag loaded).
 * Funnel events are also counted anonymously in our own DB, and are skipped
 * entirely on /admin pages.
 */
export function trackEvent(
  eventName: string,
  params?: Record<string, string | number | boolean | undefined>
) {
  if (typeof window === "undefined") return;
  if ((FUNNEL_EVENTS as readonly string[]).includes(eventName)) {
    if (isAdminPath(window.location.pathname)) return;
    logSiteEvent(eventName as FunnelEvent);
  }
  if (typeof window.gtag === "function") {
    window.gtag("event", eventName, params);
  }
}
