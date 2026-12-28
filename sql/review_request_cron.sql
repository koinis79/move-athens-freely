-- review-request-daily — pg_cron job for the send-review-request edge function.
-- Applied by supabase/migrations/20261228000000_review_request_cron.sql; keep the
-- two in sync.
--
-- Sends the review request for bookings that were marked "completed" before
-- their rental_end (admin sends nothing at that moment), and retries sends that
-- failed. Runs daily at 15:00 UTC (17:00 Athens in winter, 18:00 in summer).
--
-- "Send once" is guarded by review_requested_at, here and in the edge function.
-- The 14-day limit keeps the job from emailing customers of old completed
-- bookings that never got a request (4 such rows on 28 Dec 2026, all ended
-- by 9 Oct 2026).
--
-- The bearer token is read from Vault (internal_api_key), never inlined.
--
-- To (re)create:  run this file in the SQL Editor.
-- To remove:      SELECT cron.unschedule('review-request-daily');

SELECT cron.schedule(
  'review-request-daily',
  '0 15 * * *',
  $$
  SELECT net.http_post(
    url := 'https://lmgpuqgwkiapgpdsxvmb.supabase.co/functions/v1/send-review-request',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'internal_api_key')
    ),
    body := jsonb_build_object('booking_id', b.id),
    timeout_milliseconds := 20000
  )
  FROM public.bookings b
  WHERE b.status = 'completed'
    AND b.review_requested_at IS NULL
    AND b.rental_end <= (now() AT TIME ZONE 'Europe/Athens')::date
    AND b.rental_end >= (now() AT TIME ZONE 'Europe/Athens')::date - 14;
  $$
);
