-- Apply to local ledgers or after cloud_auth.sql on hosted ledgers.
BEGIN;
CREATE TABLE IF NOT EXISTS income_optimizer.entry_reminders (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    person_id bigint NOT NULL REFERENCES income_optimizer.people (id) ON DELETE CASCADE,
    label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80),
    kind text NOT NULL CHECK (kind IN ('income', 'expense', 'mileage')),
    matching_note text NOT NULL DEFAULT '' CHECK (
        char_length(matching_note) <= 120 AND (kind <> 'mileage' OR matching_note = '')
    ),
    cadence text NOT NULL CHECK (cadence IN ('weekly','biweekly','monthly')),
    first_due date NOT NULL CHECK (first_due BETWEEN '2000-01-01' AND '2099-12-31'),
    skipped_through date,
    CHECK (skipped_through IS NULL OR skipped_through >= first_due)
);
CREATE INDEX IF NOT EXISTS entry_reminders_person_idx ON income_optimizer.entry_reminders(person_id);
ALTER TABLE income_optimizer.entry_reminders ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF EXISTS (SELECT FROM information_schema.columns WHERE table_schema='income_optimizer'
                AND table_name='households' AND column_name='owner_id') THEN
        DROP POLICY IF EXISTS reminder_owner ON income_optimizer.entry_reminders;
        CREATE POLICY reminder_owner ON income_optimizer.entry_reminders
            FOR ALL TO income_cloud
            USING (person_id IN (
                SELECT p.id FROM income_optimizer.people p
                JOIN income_optimizer.households h ON h.id=p.household_id
                WHERE h.owner_id=(SELECT nullif(current_setting('income.user_id',true),'')::uuid)
            ))
            WITH CHECK (person_id IN (
                SELECT p.id FROM income_optimizer.people p
                JOIN income_optimizer.households h ON h.id=p.household_id
                WHERE h.owner_id=(SELECT nullif(current_setting('income.user_id',true),'')::uuid)
            ));
        GRANT SELECT, DELETE ON income_optimizer.entry_reminders TO income_cloud;
        GRANT INSERT (person_id,label,kind,matching_note,cadence,first_due)
            ON income_optimizer.entry_reminders TO income_cloud;
        GRANT UPDATE (skipped_through) ON income_optimizer.entry_reminders TO income_cloud;
        GRANT USAGE ON SEQUENCE income_optimizer.entry_reminders_id_seq TO income_cloud;
    END IF;
END $$;
COMMIT;
