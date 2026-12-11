-- Hosted only. Run after sunday_reminder_check.sql. Mountain time, including DST.
CREATE EXTENSION IF NOT EXISTS pg_cron;
SELECT cron.schedule(
    'income-optimizer-sunday-reminders',
    '0 15,16 * * 0',
    $check$
      SELECT income_optimizer.run_sunday_reminder_check(local_time::date)
      FROM (SELECT statement_timestamp() AT TIME ZONE 'America/Denver' AS local_time) clock
      WHERE EXTRACT(ISODOW FROM local_time)=7 AND EXTRACT(HOUR FROM local_time)=9;
    $check$
);
