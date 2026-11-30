-- site-events-retention — deletes site_events rows older than 90 days.
--
-- Same shape as sql/chat_retention_cron.sql: local SQL, no HTTP call and no key,
-- so no Vault. 02:30 UTC daily, after the other retention jobs.
-- Needs supabase/migrations/20261202000000_site_events.sql first.
--
-- To (re)create:  run this file in the SQL Editor.
-- To remove:      SELECT cron.unschedule('site-events-retention');

CREATE OR REPLACE FUNCTION public.purge_old_site_events(retention_days integer DEFAULT 90)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  deleted integer;
BEGIN
  DELETE FROM public.site_events
  WHERE created_at < now() - make_interval(days => retention_days);

  GET DIAGNOSTICS deleted = ROW_COUNT;
  RETURN deleted;
END;
$function$;

REVOKE ALL ON FUNCTION public.purge_old_site_events(integer) FROM PUBLIC, anon, authenticated;

SELECT cron.schedule(
  'site-events-retention',
  '30 2 * * *',
  $$ SELECT public.purge_old_site_events(90); $$
);
