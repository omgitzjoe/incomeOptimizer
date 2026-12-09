-- Apply once to a database created with the pre-breakdown schema.
-- Existing amounts are deliberately not reclassified as gross or deposits.
BEGIN;
ALTER TABLE income_optimizer.income_entries
    ADD COLUMN gig_gross numeric(14,2),
    ADD COLUMN platform_fee numeric(14,2),
    DROP CONSTRAINT income_entries_amount_check,
    ADD CONSTRAINT income_entries_amount_check CHECK (
        amount <> 'NaN'::numeric AND (amount <> 0 OR gig_gross IS NOT NULL)
    ),
    ADD CONSTRAINT income_entries_gig_breakdown_check CHECK (
        (gig_gross IS NULL AND platform_fee IS NULL) OR (
            kind = 'gig' AND gig_gross IS NOT NULL AND platform_fee IS NOT NULL
            AND gig_gross <> 'NaN'::numeric AND platform_fee <> 'NaN'::numeric
            AND gig_gross > 0 AND platform_fee >= 0 AND platform_fee <= gig_gross
            AND amount = gig_gross - platform_fee
        )
    );
COMMIT;
