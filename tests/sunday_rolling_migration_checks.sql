-- Existing rules become weekly Sunday lookbacks without losing terms or dismissals.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM income_optimizer.entry_reminders WHERE label='Rolling migration fixture future'
      AND rolling AND record_category='vehicle' AND matching_note='Insurance' AND cadence='quarterly'
      AND EXTRACT(ISODOW FROM first_due)=7 AND first_due < '2099-01-01'
  ) OR NOT EXISTS (
    SELECT FROM income_optimizer.entry_reminders WHERE label='Rolling migration fixture skipped'
      AND rolling AND record_category='paycheck' AND matching_note='Paycheck' AND cadence='biweekly'
      AND skipped_through='2024-01-15'
  ) THEN RAISE EXCEPTION 'Existing expectations were not preserved in Sunday rollout'; END IF;
END $$;
DELETE FROM income_optimizer.entry_reminders
WHERE label IN ('Rolling migration fixture future','Rolling migration fixture skipped');
