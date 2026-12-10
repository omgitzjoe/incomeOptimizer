-- Explicit owner-preview bootstrap only. Run only once, in a disposable Supabase
-- project first; never run from the app or from the generic Postgres demo suite.
-- No live bucket or owners are provisioned by merging this source file.
BEGIN;

CREATE SCHEMA income_benefits_private;
REVOKE ALL ON SCHEMA income_benefits_private FROM PUBLIC;
GRANT USAGE ON SCHEMA income_benefits_private TO authenticated;
CREATE TABLE income_benefits_private.document_owners (
    user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE
);
ALTER TABLE income_benefits_private.document_owners ENABLE ROW LEVEL SECURITY;
ALTER TABLE income_benefits_private.document_owners FORCE ROW LEVEL SECURITY;
REVOKE ALL ON income_benefits_private.document_owners FROM PUBLIC, anon, authenticated;
GRANT SELECT ON income_benefits_private.document_owners TO authenticated;
CREATE POLICY verification_read_own_allowlist
    ON income_benefits_private.document_owners
    FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

DO $$
BEGIN
    IF to_regprocedure('storage.allow_any_operation(text[])') IS NULL
        OR NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                      WHERE n.nspname = 'storage' AND c.relname = 'objects' AND c.relrowsecurity)
    THEN
        RAISE EXCEPTION 'The document vault requires operation-aware Supabase Storage with RLS active';
    END IF;
END
$$;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'benefits-verification-documents', 'benefits-verification-documents', false,
    3145728, ARRAY['application/pdf', 'image/jpeg', 'image/png']
);

-- Restrictive policies also protect this bucket if another permissive bucket
-- policy exists in the project. All rules leave unrelated buckets unchanged.
CREATE POLICY verification_no_anonymous_access ON storage.objects
    AS RESTRICTIVE FOR ALL TO anon
    USING (bucket_id <> 'benefits-verification-documents')
    WITH CHECK (bucket_id <> 'benefits-verification-documents');

CREATE POLICY verification_require_owner ON storage.objects
    AS RESTRICTIVE FOR ALL TO authenticated
    USING (bucket_id <> 'benefits-verification-documents' OR (
        owner_id = (SELECT auth.uid())::text
        AND name ~ ('^' || (SELECT auth.uid())::text ||
                    '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
        AND EXISTS (SELECT 1 FROM income_benefits_private.document_owners AS allowed
                    WHERE allowed.user_id = (SELECT auth.uid()))
    ))
    WITH CHECK (bucket_id <> 'benefits-verification-documents' OR (
        owner_id = (SELECT auth.uid())::text
        AND name ~ ('^' || (SELECT auth.uid())::text ||
                    '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
        AND EXISTS (SELECT 1 FROM income_benefits_private.document_owners AS allowed
                    WHERE allowed.user_id = (SELECT auth.uid()))
    ));

CREATE POLICY verification_read_operations ON storage.objects
    AS RESTRICTIVE FOR SELECT TO authenticated
    USING (bucket_id <> 'benefits-verification-documents' OR
           storage.allow_any_operation(ARRAY['object.get_authenticated', 'object.get_authenticated_info', 'object.list', 'object.delete_many']));
CREATE POLICY verification_insert_operations ON storage.objects
    AS RESTRICTIVE FOR INSERT TO authenticated
    WITH CHECK (bucket_id <> 'benefits-verification-documents' OR
                storage.allow_any_operation(ARRAY['object.upload']));
CREATE POLICY verification_delete_operations ON storage.objects
    AS RESTRICTIVE FOR DELETE TO authenticated
    USING (bucket_id <> 'benefits-verification-documents' OR
           storage.allow_any_operation(ARRAY['object.delete_many']));
CREATE POLICY verification_no_updates ON storage.objects
    AS RESTRICTIVE FOR UPDATE TO authenticated
    USING (bucket_id <> 'benefits-verification-documents')
    WITH CHECK (bucket_id <> 'benefits-verification-documents');

CREATE POLICY verification_read ON storage.objects
    FOR SELECT TO authenticated USING (bucket_id = 'benefits-verification-documents');
CREATE POLICY verification_create ON storage.objects
    FOR INSERT TO authenticated WITH CHECK (bucket_id = 'benefits-verification-documents');
CREATE POLICY verification_delete ON storage.objects
    FOR DELETE TO authenticated USING (bucket_id = 'benefits-verification-documents');

COMMIT;
