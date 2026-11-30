-- alert_digest_pending(): say which job each pg_net failure came from.
--
-- WHY: on 27 and 29 Nov 2026 the alert email reported a pg_net timeout without
-- naming the job (it was daily-digest-email, which had in fact finished).
--
-- pg_net does not keep the request URL: net._http_response has no URL column
-- and net.http_request_queue rows are deleted as soon as the request is picked
-- up. So the URL is INFERRED from cron.job_run_details.command: the net.http_post
-- runs that started in the 30 s before the response was recorded (timeouts are
-- 20 s). Runs that queued nothing ("0 rows" — the abandoned-cart job most hours)
-- are skipped. Normally that leaves one URL; if two jobs fired together (e.g.
-- Sunday 18:00 UTC) request_urls lists both, and [] means no cron job matched.
--
-- Only change from 20261113000000_app_errors.sql: 'request_urls' in http_failures.

CREATE OR REPLACE FUNCTION public.alert_digest_pending(p_until timestamptz DEFAULT now())
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_since timestamptz;
BEGIN
  SELECT last_checked_at INTO v_since FROM public.alert_state WHERE id = 1;

  RETURN jsonb_build_object(
    'since', v_since,
    'until', p_until,
    'errors', coalesce((
      SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at)
      FROM (
        SELECT id, created_at, source, severity, message, context
        FROM public.app_errors
        WHERE notified_at IS NULL AND created_at <= p_until
        ORDER BY created_at
        LIMIT 500
      ) e
    ), '[]'::jsonb),
    'cron_failures', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'jobname', coalesce(j.jobname, 'job ' || d.jobid),
               'status', d.status,
               'start_time', d.start_time,
               'message', left(coalesce(d.return_message, ''), 300)
             ) ORDER BY d.start_time)
      FROM cron.job_run_details d
      LEFT JOIN cron.job j ON j.jobid = d.jobid
      WHERE d.start_time > v_since AND d.start_time <= p_until
        AND d.status = 'failed'
    ), '[]'::jsonb),
    'http_failures', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', r.id,
               'created', r.created,
               'status_code', r.status_code,
               'timed_out', r.timed_out,
               'message', left(coalesce(r.error_msg, r.content, ''), 300),
               'request_urls', coalesce((
                 SELECT jsonb_agg(DISTINCT u.url)
                 FROM (
                   SELECT substring(d.command FROM 'url\s*:=\s*''([^'']+)''') AS url
                   FROM cron.job_run_details d
                   WHERE d.command LIKE '%net.http_post%'
                     AND d.start_time BETWEEN r.created - interval '30 seconds' AND r.created
                     AND coalesce(d.status, '') <> 'failed'
                     AND coalesce(d.return_message, '') !~ '^(SELECT )?0( rows?)?$'
                 ) u
                 WHERE u.url IS NOT NULL
               ), '[]'::jsonb)
             ) ORDER BY r.created)
      FROM net._http_response r
      WHERE r.created > v_since AND r.created <= p_until
        AND (r.status_code >= 400 OR r.timed_out OR r.error_msg IS NOT NULL)
    ), '[]'::jsonb)
  );
END;
$function$;

-- Unchanged by CREATE OR REPLACE; restated so this file stands on its own.
REVOKE ALL ON FUNCTION public.alert_digest_pending(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alert_digest_pending(timestamptz) TO service_role;
