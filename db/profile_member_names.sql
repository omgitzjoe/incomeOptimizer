-- Run after household_person_archive.sql. Reuse its owner-only UPDATE policy.
BEGIN;
DO $$
BEGIN
    IF EXISTS (SELECT FROM information_schema.columns WHERE table_schema='income_optimizer'
        AND table_name='households' AND column_name='owner_id') THEN
        GRANT UPDATE (name) ON income_optimizer.people TO income_cloud;
    END IF;
END $$;
COMMIT;
