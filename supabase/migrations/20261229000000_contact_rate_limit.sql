-- Rate limit for send-contact-notification, which is public (the contact and
-- partner forms call it without a key).
--
-- ip_hash is a salted SHA-256 (CHAT_IP_SALT, as in claude-chat), never a raw IP.
-- Rows older than 24 hours are deleted on each call, so no cron job is needed.
--
-- Apply BEFORE deploying the new send-contact-notification.

CREATE TABLE IF NOT EXISTS public.contact_notification_log (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ip_hash    text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS contact_notification_log_created_at_idx
  ON public.contact_notification_log (created_at);

-- Service role only: RLS on with no policies, and no table grants.
ALTER TABLE public.contact_notification_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contact_notification_log FROM anon, authenticated;

COMMENT ON TABLE public.contact_notification_log IS
  'Emails sent by send-contact-notification in the last 24h, for rate limiting. ip_hash is a salted hash, never a raw IP.';

-- Takes one slot and returns 'ok', or returns 'ip_limit' / 'global_limit'
-- without taking one. Refused calls are not stored, so one noisy client cannot
-- use up the global limit.
CREATE OR REPLACE FUNCTION public.take_contact_notification_slot(p_ip_hash text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_since timestamptz := now() - interval '1 hour';
BEGIN
  -- One caller at a time, so parallel requests cannot all pass the count.
  PERFORM pg_advisory_xact_lock(hashtext('contact_notification_log'));

  DELETE FROM public.contact_notification_log WHERE created_at < now() - interval '24 hours';

  -- 10 per hour: hotel guests share one public IP.
  IF (SELECT count(*) FROM public.contact_notification_log
      WHERE ip_hash = p_ip_hash AND created_at > v_since) >= 10 THEN
    RETURN 'ip_limit';
  END IF;

  -- Backstop against many IPs, or a spoofed forwarded-for header.
  IF (SELECT count(*) FROM public.contact_notification_log
      WHERE created_at > v_since) >= 60 THEN
    RETURN 'global_limit';
  END IF;

  INSERT INTO public.contact_notification_log (ip_hash) VALUES (p_ip_hash);
  RETURN 'ok';
END;
$$;

REVOKE ALL ON FUNCTION public.take_contact_notification_slot(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.take_contact_notification_slot(text) TO service_role;
