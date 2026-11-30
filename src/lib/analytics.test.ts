import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deviceType, funnelEventForLink, funnelPath, trackEvent } from "./analytics";

const setLocation = (hostname: string, pathname: string) =>
  vi.stubGlobal("location", { hostname, pathname, origin: `https://${hostname}` });

describe("trackEvent", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset().mockResolvedValue({});
    vi.stubGlobal("fetch", fetchMock);
    window.gtag = undefined;
  });
  afterEach(() => vi.unstubAllGlobals());

  it("logs funnel events without consent, with no token, query or booking number", () => {
    setLocation("www.movability.gr", "/booking/confirmation/MOV-123");
    trackEvent("whatsapp_click");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/rest\/v1\/rpc\/log_site_event$/);
    expect(init.keepalive).toBe(true);
    expect(JSON.parse(init.body)).toEqual({
      p_event: "whatsapp_click", p_path: "/booking/confirmation", p_device: "desktop",
    });
  });
  it("does not log other events, admin pages or non-production hosts", () => {
    setLocation("www.movability.gr", "/cart");
    trackEvent("add_to_cart");
    setLocation("www.movability.gr", "/admin/bookings");
    trackEvent("whatsapp_click");
    setLocation("localhost", "/");
    trackEvent("whatsapp_click");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("sends GA only when gtag is loaded, for any event outside admin", () => {
    setLocation("www.movability.gr", "/");
    window.gtag = vi.fn();
    trackEvent("add_to_cart", { value: 1 });
    trackEvent("book_now_click");
    expect(window.gtag).toHaveBeenCalledTimes(2);
  });
  it("never throws", () => {
    setLocation("www.movability.gr", "/");
    fetchMock.mockImplementation(() => { throw new Error("blocked"); });
    expect(() => trackEvent("product_open")).not.toThrow();
  });
});

describe("funnelEventForLink", () => {
  beforeEach(() => setLocation("www.movability.gr", "/"));
  afterEach(() => vi.unstubAllGlobals());
  it.each([
    ["/equipment", "/", "view_equipment_click"],
    ["/equipment/wheelchairs", "/", "view_equipment_click"],
    ["/equipment", "/about", null],
    ["/equipment/wheelchairs", "/equipment", null],
    ["/equipment/wheelchairs/manual", "/", "product_open"],
    ["/equipment/wheelchairs/manual", "/equipment", "product_open"],
    ["/equipment/wheelchairs/manual", "/equipment/wheelchairs", "product_open"],
    ["/equipment/wheelchairs/manual", "/equipment/scooters/x", null],
    ["/equipment/wheelchairs/manual", "/cart", null],
    ["https://wa.me/306974633697?text=Hi", "/contact", "whatsapp_click"],
    ["https://example.com/equipment", "/", null],
    ["/accessible-athens", "/", null],
  ])("%s from %s → %s", (href, from, expected) => {
    expect(funnelEventForLink(href, from)).toBe(expected);
  });
});

describe("helpers", () => {
  it("classifies devices", () => {
    expect(deviceType("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Mobile/15E148")).toBe("mobile");
    expect(deviceType("Mozilla/5.0 (Linux; Android 15; Pixel) Mobile Safari")).toBe("mobile");
    expect(deviceType("Mozilla/5.0 (Linux; Android 15; SM-X900) Safari")).toBe("tablet");
    expect(deviceType("Mozilla/5.0 (Macintosh; Intel Mac OS X)", 5)).toBe("tablet");
    expect(deviceType("Mozilla/5.0 (Macintosh; Intel Mac OS X)", 0)).toBe("desktop");
  });
  it("caps the path", () => expect(funnelPath("/" + "a".repeat(300))).toHaveLength(200));
});
