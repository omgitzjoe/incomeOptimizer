-- Cloud only, additive and idempotent. Apply after all current cloud migrations.
-- No accounts or existing ledger records are deleted by applying this file.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS income_optimizer.account_deletion_requests (
    user_id uuid PRIMARY KEY,
    requested_at timestamptz NOT NULL DEFAULT now()
);
-- Even a request authenticated just before Auth identity removal must not be
-- able to recreate the deleted ledger. Retain a pseudonymous anti-recreation
-- marker, not the raw UUID, email, financial records, or request content.
CREATE TABLE IF NOT EXISTS income_optimizer.account_deletion_tombstones (
    account_hash bytea PRIMARY KEY CHECK (octet_length(account_hash) = 32),
    completed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE income_optimizer.account_deletion_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE income_optimizer.account_deletion_tombstones ENABLE ROW LEVEL SECURITY;
ALTER TABLE income_optimizer.account_deletion_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE income_optimizer.account_deletion_tombstones FORCE ROW LEVEL SECURITY;
REVOKE ALL ON income_optimizer.account_deletion_requests,
              income_optimizer.account_deletion_tombstones FROM PUBLIC, anon, authenticated, income_cloud;
GRANT SELECT ON income_optimizer.account_deletion_requests,
                income_optimizer.account_deletion_tombstones TO income_cloud;
GRANT INSERT (user_id) ON income_optimizer.account_deletion_requests TO income_cloud;

DROP POLICY IF EXISTS deletion_own_read ON income_optimizer.account_deletion_requests;
CREATE POLICY deletion_own_read ON income_optimizer.account_deletion_requests
    FOR SELECT TO income_cloud
    USING (user_id = (SELECT nullif(current_setting('income.user_id', true), '')::uuid));
DROP POLICY IF EXISTS deletion_own_tombstone ON income_optimizer.account_deletion_tombstones;
CREATE POLICY deletion_own_tombstone ON income_optimizer.account_deletion_tombstones
    FOR SELECT TO income_cloud
    USING (account_hash = (SELECT sha256(convert_to(nullif(current_setting('income.user_id', true), '')::uuid::text, 'UTF8'))));
-- Each owner is serialized with their deletion request and eventual purge.
-- VOLATILE gives the status reads a fresh READ COMMITTED snapshot after
-- acquiring the advisory transaction lock, even in older API deployments.
-- Higher transaction isolation would use a stale snapshot; reject it rather
-- than allow a request racing deletion to recreate data. The app uses the
-- PostgreSQL default READ COMMITTED transaction isolation.
CREATE OR REPLACE FUNCTION income_optimizer.current_account_deletion_status()
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
    account uuid := nullif(current_setting('income.user_id', true), '')::uuid;
BEGIN
    IF account IS NULL OR current_setting('transaction_isolation') <> 'read committed' THEN
        RETURN 'blocked';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(account::text, 6198371));
    IF EXISTS (SELECT 1 FROM income_optimizer.account_deletion_tombstones
        WHERE account_hash = sha256(convert_to(account::text, 'UTF8'))) THEN
        RETURN 'completed';
    END IF;
    IF EXISTS (SELECT 1 FROM income_optimizer.account_deletion_requests WHERE user_id = account) THEN
        RETURN 'pending';
    END IF;
    RETURN 'none';
END $$;
REVOKE ALL ON FUNCTION income_optimizer.current_account_deletion_status() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION income_optimizer.current_account_deletion_status() TO income_cloud;

DROP POLICY IF EXISTS deletion_own_insert ON income_optimizer.account_deletion_requests;
CREATE POLICY deletion_own_insert ON income_optimizer.account_deletion_requests
    FOR INSERT TO income_cloud WITH CHECK (
        user_id = (SELECT nullif(current_setting('income.user_id', true), '')::uuid)
        AND (SELECT income_optimizer.current_account_deletion_status()) = 'none'
    );


-- Permit no personal data access once deletion is queued or completed.
-- Restrictive policies augment the existing ownership policies, never widen
-- them. The uncorrelated subquery checks/locks once per policy evaluation.
DO $$
DECLARE
    target text;
BEGIN
    FOREACH target IN ARRAY ARRAY[
        'households', 'household_members', 'people', 'income_entries', 'expense_entries',
        'mileage_weeks', 'entry_reminders', 'income_sources', 'expense_tags',
        'reminder_sunday_checks', 'preview_acknowledgments', 'benefits_household_setup',
        'record_request_receipts'
    ] LOOP
        EXECUTE format('DROP POLICY IF EXISTS deletion_active_account ON income_optimizer.%I', target);
        EXECUTE format(
            'CREATE POLICY deletion_active_account ON income_optimizer.%I AS RESTRICTIVE FOR ALL TO income_cloud
             USING ((SELECT income_optimizer.current_account_deletion_status()) = ''none'')
             WITH CHECK ((SELECT income_optimizer.current_account_deletion_status()) = ''none'')', target);
    END LOOP;
END $$;

-- Operator only, SECURITY INVOKER, with no credentials or privileged
-- permissions added to the app. This can be called only *after* the verified
-- request's legacy vault objects and Supabase Auth identity are removed using
-- supported Supabase admin APIs/dashboard. See docs/account-deletion-operations.md.
CREATE OR REPLACE FUNCTION income_optimizer.fulfill_account_deletion(target_user uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
    remaining boolean;
    target_hash bytea;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
        RAISE EXCEPTION 'Account removal requires a trusted database operator';
    END IF;
    IF target_user IS NULL THEN
        RAISE EXCEPTION 'A specific account deletion request is required';
    END IF;
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'Account removal requires READ COMMITTED';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(target_user::text, 6198371));
    target_hash := sha256(convert_to(target_user::text, 'UTF8'));
    -- Idempotent success for a completed request. No unrelated data touched.
    IF EXISTS (SELECT 1 FROM income_optimizer.account_deletion_tombstones WHERE account_hash = target_hash)
       AND NOT EXISTS (SELECT 1 FROM income_optimizer.account_deletion_requests WHERE user_id = target_user) THEN
        RETURN true;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM income_optimizer.account_deletion_requests WHERE user_id = target_user) THEN
        RAISE EXCEPTION 'No confirmed deletion request exists for this account';
    END IF;
    IF to_regclass('auth.users') IS NULL THEN
        RAISE EXCEPTION 'Cannot verify the account was removed from Supabase Auth';
    END IF;
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM auth.users WHERE id = $1)' INTO remaining USING target_user;
    IF remaining THEN
        RAISE EXCEPTION 'Supabase Auth identity still exists; no app records were removed';
    END IF;
    IF to_regclass('auth.identities') IS NOT NULL THEN
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM auth.identities WHERE user_id = $1)' INTO remaining USING target_user;
        IF remaining THEN
            RAISE EXCEPTION 'Supabase Auth identities still exist; no app records were removed';
        END IF;
    END IF;
    IF to_regclass('auth.sessions') IS NOT NULL THEN
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM auth.sessions WHERE user_id = $1)' INTO remaining USING target_user;
        IF remaining THEN
            RAISE EXCEPTION 'Supabase Auth sessions still exist; no app records were removed';
        END IF;
    END IF;
    -- Never DELETE storage.objects in SQL: that only deletes metadata. Refuse
    -- to proceed until the operator removes actual files via the Storage API.
    IF to_regclass('storage.objects') IS NOT NULL THEN
        EXECUTE 'SELECT EXISTS (
            SELECT 1 FROM storage.objects
            WHERE bucket_id = ''benefits-verification-documents''
            AND (owner_id::text = $1::text OR split_part(name,''/'',1) = $1::text)
        )' INTO remaining USING target_user;
        IF remaining THEN
            RAISE EXCEPTION 'Retired vault objects still exist; no app records were removed';
        END IF;
    END IF;
    IF to_regclass('income_benefits_private.document_owners') IS NOT NULL THEN
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM income_benefits_private.document_owners WHERE user_id = $1)'
            INTO remaining USING target_user;
        IF remaining THEN
            RAISE EXCEPTION 'Retired vault allowlist still contains this account';
        END IF;
    END IF;

    -- Ordinary ledger writes of this user have already stopped. Explicitly
    -- delete the non-cascading relationships; cascading FKs cover reminders,
    -- sources, tags, receipts, Sunday check and membership of deleted household.
    -- A new unexpected FK or trigger aborts the complete transaction.
    DELETE FROM income_optimizer.income_entries WHERE person_id IN (
        SELECT p.id FROM income_optimizer.people p
        JOIN income_optimizer.households h ON h.id = p.household_id
        WHERE h.owner_id = target_user
    );
    DELETE FROM income_optimizer.expense_entries WHERE person_id IN (
        SELECT p.id FROM income_optimizer.people p
        JOIN income_optimizer.households h ON h.id = p.household_id
        WHERE h.owner_id = target_user
    );
    DELETE FROM income_optimizer.mileage_weeks WHERE person_id IN (
        SELECT p.id FROM income_optimizer.people p
        JOIN income_optimizer.households h ON h.id = p.household_id
        WHERE h.owner_id = target_user
    );
    DELETE FROM income_optimizer.people WHERE household_id IN (
        SELECT id FROM income_optimizer.households WHERE owner_id = target_user
    );
    DELETE FROM income_optimizer.household_members WHERE user_id = target_user;
    DELETE FROM income_optimizer.households WHERE owner_id = target_user;
    DELETE FROM income_optimizer.preview_acknowledgments WHERE user_id = target_user;
    DELETE FROM income_optimizer.benefits_household_setup WHERE user_id = target_user;

    IF EXISTS (SELECT 1 FROM income_optimizer.households WHERE owner_id = target_user)
       OR EXISTS (SELECT 1 FROM income_optimizer.household_members WHERE user_id = target_user)
       OR EXISTS (SELECT 1 FROM income_optimizer.preview_acknowledgments WHERE user_id = target_user)
       OR EXISTS (SELECT 1 FROM income_optimizer.benefits_household_setup WHERE user_id = target_user) THEN
        RAISE EXCEPTION 'Account data removal could not be verified';
    END IF;
    INSERT INTO income_optimizer.account_deletion_tombstones(account_hash)
        VALUES (target_hash) ON CONFLICT DO NOTHING;
    DELETE FROM income_optimizer.account_deletion_requests WHERE user_id = target_user;
    RETURN true;
END $$;
REVOKE ALL ON FUNCTION income_optimizer.fulfill_account_deletion(uuid) FROM PUBLIC, anon, authenticated, income_cloud;
COMMIT;
