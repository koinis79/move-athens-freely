import { useEffect } from "react";
import { funnelEventForLink, trackEvent } from "@/lib/analytics";

/**
 * Counts clicks on WhatsApp, equipment and product-card links, wherever they
 * are on the site (header, footer, chat, articles…) and in either language.
 *
 * Capture phase, so the page path is read before react-router navigates.
 * auxclick covers middle-click "open in new tab". Renders nothing.
 */
const FunnelTracker = () => {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.type === "auxclick" && e.button !== 1) return;
      const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link) return;
      const event = funnelEventForLink(link.href, window.location.pathname);
      if (event) trackEvent(event);
    };
    document.addEventListener("click", onClick, true);
    document.addEventListener("auxclick", onClick, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("auxclick", onClick, true);
    };
  }, []);

  return null;
};

export default FunnelTracker;
