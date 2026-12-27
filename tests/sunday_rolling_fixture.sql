-- Disposable demo only: two existing fixed-date rules to exercise migration.
INSERT INTO income_optimizer.entry_reminders(person_id,label,kind,matching_note,cadence,first_due,record_category,skipped_through)
SELECT id,'Rolling migration fixture future','expense','Insurance','quarterly','2099-01-01','vehicle',NULL
FROM income_optimizer.people ORDER BY id LIMIT 1;
INSERT INTO income_optimizer.entry_reminders(person_id,label,kind,matching_note,cadence,first_due,record_category,skipped_through)
SELECT id,'Rolling migration fixture skipped','income','Paycheck','biweekly','2024-01-01','paycheck','2024-01-15'
FROM income_optimizer.people ORDER BY id LIMIT 1;
