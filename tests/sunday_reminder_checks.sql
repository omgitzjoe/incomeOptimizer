-- Disposable fixtures; rollback leaves the demo data untouched.
BEGIN;
INSERT INTO income_optimizer.entry_reminders(person_id,label,kind,matching_note,cadence,first_due,skipped_through) VALUES
    (1,'Weekly missing','income','Fixture employer','weekly','2026-02-28',NULL),
    (1,'Monthly matched','income','month END','monthly','2026-01-31',NULL),
    (1,'Sunday due, not overdue','income','unmatched','weekly','2026-03-01',NULL),
    (1,'Skipped','mileage','','weekly','2026-02-28','2026-02-28'),
    (5,'Second household all clear','expense','Fixture supplies','biweekly','2026-02-28',NULL);
INSERT INTO income_optimizer.income_entries(person_id,received_on,kind,amount,source)
    VALUES (1,'2026-02-28','paycheck',10,'Month End'),(1,'2026-03-01','paycheck',10,'Fixture employer');
INSERT INTO income_optimizer.expense_entries(person_id,paid_on,kind,amount,description)
    VALUES (5,'2026-02-28','work',10,'Fixture supplies');
SELECT income_optimizer.run_sunday_reminder_check('2026-02-28');
DO $$
BEGIN
    IF EXISTS (SELECT FROM income_optimizer.reminder_sunday_checks) THEN
        RAISE EXCEPTION 'non-Sunday should not write a summary';
    END IF;
END $$;
SELECT income_optimizer.run_sunday_reminder_check('2026-03-01');
DO $$
BEGIN
    IF (SELECT missing_count FROM income_optimizer.reminder_sunday_checks WHERE household_id=1) IS DISTINCT FROM 1
        OR (SELECT missing_count FROM income_optimizer.reminder_sunday_checks WHERE household_id=2) IS DISTINCT FROM 0 THEN
        RAISE EXCEPTION 'expected counts 1 and 0';
    END IF;
END $$;
INSERT INTO income_optimizer.income_entries(person_id,received_on,kind,amount,source)
    VALUES (1,'2026-02-28','paycheck',10,'Fixture employer');
SELECT income_optimizer.run_sunday_reminder_check('2026-03-01');
DO $$
BEGIN
    IF (SELECT missing_count FROM income_optimizer.reminder_sunday_checks WHERE household_id=1) IS DISTINCT FROM 1
       OR (SELECT count(*) FROM income_optimizer.reminder_sunday_checks) <> 2 THEN
        RAISE EXCEPTION 'same Sunday must not duplicate or change its snapshot';
    END IF;
END $$;
ROLLBACK;
