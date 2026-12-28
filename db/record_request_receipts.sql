-- Receipt and ledger mutation commit in the same transaction.
-- No raw request content is stored, only an operation fingerprint.
BEGIN;
CREATE TABLE IF NOT EXISTS income_optimizer.record_request_receipts (
    household_id bigint NOT NULL REFERENCES income_optimizer.households(id) ON DELETE CASCADE,
    operation_key text NOT NULL CHECK (operation_key ~ '^[A-Za-z0-9._:-]{1,128}$'),
    operation_hash text NOT NULL CHECK (operation_hash ~ '^[0-9a-f]{64}$'),
    PRIMARY KEY (household_id, operation_key)
);
REVOKE ALL ON income_optimizer.record_request_receipts FROM PUBLIC;
DO $$
DECLARE untrusted text;
BEGIN
    FOREACH untrusted IN ARRAY ARRAY['anon','authenticated'] LOOP
        IF EXISTS (SELECT FROM pg_roles WHERE rolname=untrusted) THEN
            EXECUTE format('REVOKE ALL ON income_optimizer.record_request_receipts FROM %I', untrusted);
        END IF;
    END LOOP;
    -- The local demo schema deliberately has no owner identity.
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='income_optimizer'
               AND table_name='households' AND column_name='owner_id') THEN
        ALTER TABLE income_optimizer.record_request_receipts ENABLE ROW LEVEL SECURITY;
        DROP POLICY IF EXISTS owner_receipts ON income_optimizer.record_request_receipts;
        CREATE POLICY owner_receipts ON income_optimizer.record_request_receipts FOR ALL TO income_cloud
          USING (EXISTS (SELECT 1 FROM income_optimizer.households h
                 WHERE h.id=household_id AND h.owner_id=nullif(current_setting('income.user_id',true),'')::uuid))
          WITH CHECK (EXISTS (SELECT 1 FROM income_optimizer.households h
                 WHERE h.id=household_id AND h.owner_id=nullif(current_setting('income.user_id',true),'')::uuid));
        GRANT SELECT, INSERT ON income_optimizer.record_request_receipts TO income_cloud;
    END IF;
END $$;
COMMIT;
