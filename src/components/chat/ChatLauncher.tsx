import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import { MessageSquareText, MessageCircle, X } from "lucide-react";
import { trackEvent } from "@/lib/analytics";
import { cn } from "@/lib/utils";
import { WHATSAPP_URL } from "@/lib/whatsapp";
import ChatPanel from "./ChatPanel";

/** Set once the teaser has been seen or the chat opened — never shown again. */
const TEASER_KEY = "chat_teaser_seen";
const TEASER_DELAY_MS = 8000;
/** Phones: "Ask us" shrinks to a round icon after this long, or on first scroll. */
const COLLAPSE_DELAY_MS = 5000;

/** Reads the flag defensively: private mode and blocked storage both throw. */
function teaserAlreadySeen(): boolean {
  try {
    return localStorage.getItem(TEASER_KEY) === "1";
  } catch {
    // No storage means we cannot promise "once per visitor", so suppress the
    // teaser rather than risk showing it on every page view.
    return true;
  }
}

function markTeaserSeen() {
  try {
    localStorage.setItem(TEASER_KEY, "1");
  } catch {
    /* non-fatal */
  }
}

/**
 * Floating chat launcher: a labelled pill, not a bare circle.
 *
 * The round green circle tested badly for discoverability — it read as the
 * WhatsApp button it replaced, so visitors did not know a chat existed. This is
 * brand blue with a visible text label, which is also why the label is real text
 * rather than an icon with a tooltip: a tooltip is invisible on touch.
 *
 * Still exactly ONE fixed element, keeping the single footprint validated at
 * 320-414px. On phones it sits just above the page's sticky bottom bar, using
 * the bar's measured height (.floating-launcher in index.css and
 * useMobileStickyBar), so it never covers Rent Now / Add to Cart; on desktop it
 * is at bottom-6. On phones the "Ask us" label collapses to a round icon after
 * the first scroll or 5 s. On /checkout they are hidden on phones only (a
 * max-md:hidden wrapper; desktop keeps them exactly as before): the phone
 * checkout gets a plain WhatsApp text link under the pay button instead, which
 * all sizes show (Checkout.tsx).
 * Nothing is rendered off-screen — the teaser and panel mount and unmount rather
 * than being parked outside the viewport with a transform, which is the mistake
 * that made every page pan sideways at 390px (docs §11, Sep 16).
 */
const ChatLauncher = () => {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const [panelOpen, setPanelOpen] = useState(false);
  const [teaserOpen, setTeaserOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const launcherRef = useRef<HTMLButtonElement>(null);

  // Checkout is a payment flow: never a promotional bubble, and on phones no
  // floating buttons either. One path for both languages (not in the URL).
  const onCheckout = pathname.startsWith("/checkout");
  const suppressTeaser = onCheckout;

  // Collapse once, on the first scroll or after 5 s, and stay collapsed. The
  // classes below only apply under md, so desktop keeps the full label.
  useEffect(() => {
    if (collapsed) return;
    const collapse = () => setCollapsed(true);
    const onScroll = () => { if (window.scrollY > 8) collapse(); };
    const id = window.setTimeout(collapse, COLLAPSE_DELAY_MS);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("scroll", onScroll);
    };
  }, [collapsed]);

  useEffect(() => {
    if (suppressTeaser || panelOpen || teaserAlreadySeen()) return;
    const id = window.setTimeout(() => {
      setTeaserOpen(true);
      markTeaserSeen();              // shown once, whatever happens next
      trackEvent("chat_teaser_shown");
    }, TEASER_DELAY_MS);
    return () => window.clearTimeout(id);
  }, [suppressTeaser, panelOpen]);

  const openPanel = (source: "launcher" | "teaser") => {
    setTeaserOpen(false);
    markTeaserSeen();
    setPanelOpen(true);
    trackEvent(source === "teaser" ? "chat_teaser_clicked" : "chat_launcher_click");
  };

  const dismissTeaser = () => {
    setTeaserOpen(false);
    markTeaserSeen();
    trackEvent("chat_teaser_dismissed");
  };

  const closePanel = () => {
    setPanelOpen(false);
    // Focus returns to the launcher so a keyboard user is not dumped at the top
    // of the document.
    launcherRef.current?.focus();
  };

  const content = panelOpen ? <ChatPanel onClose={closePanel} /> : (
    <>
      {teaserOpen && (
        /* Deliberately NOT role="alert"/aria-live: an unprompted promotional
           bubble must not interrupt a screen reader or steal focus. It sits in
           DOM order before the launcher so it is still reachable by keyboard.
           No transition class, so prefers-reduced-motion has nothing to honour —
           the bubble simply appears.
           Offsets are derived, not guessed, and the dark-mode ring counts: it is
           a box-shadow drawn 2px OUTSIDE the box, so it extends the visual edge
           without taking layout space (.floating-teaser in index.css).
             phone  — row 52px at B (= bar + 12px), ring to B+54px; the teaser
                      is at B+70px -> 16px clear.
             md     — row 56px at bottom-6: occupies 24-80px, ring to 82px,
                      so the teaser needs >=94px. 6.5rem = 104px -> 22px clear. */
        <div className="floating-teaser fixed right-3 z-50 w-[15rem] max-w-[calc(100vw-1.5rem)] rounded-2xl border border-border bg-background p-3 shadow-xl md:right-6">
          <button
            type="button"
            onClick={dismissTeaser}
            aria-label={t("chat.teaserDismiss")}
            className="absolute right-1.5 top-1.5 rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => openPanel("teaser")}
            className="block w-full pr-5 text-left text-sm leading-snug text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t("chat.teaser")}
          </button>
        </div>
      )}

      {/* ONE fixed container, two controls. Keeping both inside a single fixed
          element preserves the single footprint and z-index already validated at
          320-414px, instead of adding a second independently-positioned box. */}
      <div className="floating-launcher fixed right-4 z-50 flex items-center gap-2 md:right-6">
        <button
          ref={launcherRef}
          type="button"
          onClick={() => openPanel("launcher")}
          aria-label={t("chat.launcherAria")}
          /* Heights are explicit rather than derived from padding, so the row
             height used in the teaser arithmetic above is exact: 52px phone,
             56px from md up — matching the WhatsApp button at both breakpoints. */
          className={cn(
            "flex h-[52px] items-center gap-2 rounded-full px-5 text-white shadow-lg transition-transform duration-200 hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 max-md:px-4 md:h-14",
            // Phones, once collapsed: a 52px circle. The aria-label above still names it.
            collapsed && "max-md:w-[52px] max-md:justify-center max-md:px-0",
          )}
          style={{ backgroundColor: "#2563EB" }}
        >
          <MessageSquareText className="h-[22px] w-[22px] shrink-0" aria-hidden="true" />
          {/* Two labels rather than JS width detection: the short one shows at
              <=480px via Tailwind's max-[480px] variant, so there is no layout
              shift on resize and no hydration mismatch. */}
          <span className={cn("whitespace-nowrap text-base font-semibold md:text-[17px] max-[480px]:hidden", collapsed && "max-md:!hidden")}>
            {t("chat.launcherLabel")}
          </span>
          <span className={cn("hidden whitespace-nowrap text-base font-semibold md:text-[17px] max-[480px]:inline", collapsed && "max-md:!hidden")}>
            {t("chat.launcherLabelShort")}
          </span>
        </button>

        {/* One-tap WhatsApp, restored without a menu.
            52x52 phone / 56x56 md, matching the pill and well past the 44x44
            minimum target (WCAG 2.5.5). Fill #075E54 measures 7.67:1
            against the white glyph, and 7.37:1 against the light page
            background — but only 2.32:1 against the dark-mode background, which
            FAILS the 3:1 non-text minimum (WCAG 1.4.11). The dark-mode-only
            white ring restores separation at 17.81:1. */}
        <a
          href={WHATSAPP_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("chat.waLauncherAria")}
          data-analytics="wa-launcher"
          onClick={() => trackEvent("wa_launcher_click")}
          className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full md:h-14 md:w-14 text-white shadow-lg transition-transform duration-200 hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 dark:ring-2 dark:ring-white"
          style={{ backgroundColor: "#075E54" }}
        >
          <MessageCircle className="h-6 w-6" fill="white" aria-hidden="true" />
        </a>
      </div>
    </>
  );

  // Phones on checkout: hidden (display:none also hides the fixed children).
  // Desktop checkout: rendered exactly as on every other page. The wrapper is
  // always there, only its class changes, so moving to or from /checkout never
  // remounts an open chat panel. It has no box of its own (children are fixed).
  return <div className={onCheckout ? "max-md:hidden" : undefined}>{content}</div>;
};

export default ChatLauncher;
