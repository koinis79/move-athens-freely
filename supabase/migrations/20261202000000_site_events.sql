-- site_events — anonymous funnel counts (which button, which page, device type).
--
-- Vercel custom events need the Pro plan, so the counts live here.
--
-- NO personal data, by design: no IP, user id, email, cookie or storage id, and
-- nothing that links two rows to the same visitor. That is why it runs without
-- consent — do not add an identifier here without revisiting that (and section 8
-- of the privacy policy). Booking numbers can appear in a URL, so
-- log_site_event() collapses /booking/... paths and drops query strings.
--
-- No API role touches the table: writes go through log_site_event(), reads
-- through get_site_funnel() (is_admin() only). Rows are deleted after 90 days by
-- sql/site_events_retention_cron.sql.

CREATE TABLE IF NOT EXISTS public.site_events (
  id          bigserial PRIMARY KEY,
  created_at  timestamptz NOT NULL DEFAULT now(),
  event       text NOT NULL,
  path        text NOT NULL,
  device      text NOT NULL CHECK (device IN ('desktop', 'mobile', 'tablet'))
);

-- Rate limit, retention and the admin window all filter on created_at.
CREATE INDEX IF NOT EXISTS site_events_created_at_idx ON public.site_events (created_at);

ALTER TABLE public.site_events ENABLE ROW LEVEL SECURITY;
-- No policies on purpose; and no leftover default privileges either.
REVOKE ALL ON public.site_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.site_events_id_seq FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.site_events IS
  'Anonymous funnel clicks: event, page path, device type. No personal data or visitor identifier. Write via log_site_event(), read via get_site_funnel(). Kept 90 days.';


-- ── Write: log_site_event() — callable by anyone, accepts only known events ──
-- Anything invalid or over the limit is silently ignored: the caller is
-- fire-and-forget and must not learn or care.
CREATE OR REPLACE FUNCTION public.log_site_event(p_event text, p_path text, p_device text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_path text;
BEGIN
  IF p_event IS NULL OR p_event NOT IN (
    'view_equipment_click', 'product_open', 'book_now_click',
    'whatsapp_click', 'checkout_started', 'payment_page_opened'
  ) THEN
    RETURN;
  END IF;

  IF p_device IS NULL OR p_device NOT IN ('desktop', 'mobile', 'tablet') THEN
    RETURN;
  END IF;

  -- Path only: no query string or hash, nothing but plain URL characters.
  v_path := left(split_part(split_part(trim(coalesce(p_path, '')), '?', 1), '#', 1), 200);
  IF v_path ~ '^/admin(/|$)' THEN
    RETURN;
  END IF;
  IF v_path ~ '^/booking(/|$)' THEN
    v_path := '/booking/confirmation';  -- the URL carries the booking number
  ELSIF v_path !~ '^/[A-Za-z0-9/_-]*$' THEN
    v_path := '/other';
  END IF;

  -- Global cap, so this cannot be used to fill the database.
  IF (SELECT count(*) FROM public.site_events
      WHERE created_at > now() - interval '1 minute') >= 300 THEN
    RETURN;
  END IF;

  INSERT INTO public.site_events (event, path, device) VALUES (p_event, v_path, p_device);
END;
$function$;

REVOKE ALL ON FUNCTION public.log_site_event(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.log_site_event(text, text, text) TO anon, authenticated;


-- ── Read: get_site_funnel() — admins only, aggregated ──────────────────────
CREATE OR REPLACE FUNCTION public.get_site_funnel(p_days integer DEFAULT 7)
RETURNS TABLE (event text, total bigint, desktop bigint, mobile bigint, tablet bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT coalesce(public.is_admin(), false) THEN
    RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT e.event,
         count(*),
         count(*) FILTER (WHERE e.device = 'desktop'),
         count(*) FILTER (WHERE e.device = 'mobile'),
         count(*) FILTER (WHERE e.device = 'tablet')
  FROM public.site_events e
  WHERE e.created_at > now() - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 90))
  GROUP BY e.event;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_site_funnel(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_site_funnel(integer) TO authenticated;
