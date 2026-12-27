import { useCallback, useRef } from "react";

/** CSS variable holding the height of the sticky bottom bar on the current page. */
export const STICKY_BAR_VAR = "--mobile-sticky-bar";

/**
 * Ref callback for a phone-only sticky bottom bar (product booking bar, article
 * CTA). It publishes the bar's real height, safe-area padding included, as
 * --mobile-sticky-bar on <html>, so the floating chat/WhatsApp buttons sit just
 * above it instead of at a guessed offset. A guessed bottom-24 (96px) overlapped
 * the booking bar on iPhones, whose home-indicator inset makes the bar ~111px.
 * The bar is display:none from md up, so it measures 0 there. Cleared on unmount.
 */
export function useMobileStickyBar() {
  const observer = useRef<ResizeObserver | null>(null);
  return useCallback((el: HTMLElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    const root = document.documentElement;
    if (!el) {
      root.style.removeProperty(STICKY_BAR_VAR);
      return;
    }
    const publish = () => root.style.setProperty(STICKY_BAR_VAR, `${el.offsetHeight}px`);
    publish();
    if (typeof ResizeObserver !== "undefined") {
      observer.current = new ResizeObserver(publish);
      observer.current.observe(el);
    }
  }, []);
}
