-- Disable uploads from older preview builds without deleting any stored files.
-- Run only in an existing project that provisioned the retired preview bucket.
BEGIN;
DROP POLICY IF EXISTS verification_retired_no_insert ON storage.objects;
CREATE POLICY verification_retired_no_insert ON storage.objects
    AS RESTRICTIVE FOR INSERT TO anon, authenticated
    WITH CHECK (bucket_id <> 'benefits-verification-documents');
DROP POLICY IF EXISTS verification_retired_no_update ON storage.objects;
CREATE POLICY verification_retired_no_update ON storage.objects
    AS RESTRICTIVE FOR UPDATE TO anon, authenticated
    USING (bucket_id <> 'benefits-verification-documents')
    WITH CHECK (bucket_id <> 'benefits-verification-documents');
COMMIT;
