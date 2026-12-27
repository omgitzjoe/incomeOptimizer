-- Preserve historical source names as reusable choices before requiring a
-- saved source for new or edited income records. Existing preferred spelling
-- is retained by the case-insensitive unique index. No ledger rows are changed.
BEGIN;
INSERT INTO income_optimizer.income_sources (household_id, category, name)
SELECT DISTINCT ON (p.household_id, e.kind, lower(btrim(e.source)))
    p.household_id, e.kind, btrim(e.source)
FROM income_optimizer.income_entries e
JOIN income_optimizer.people p ON p.id = e.person_id
WHERE char_length(btrim(e.source)) BETWEEN 1 AND 120
ORDER BY p.household_id, e.kind, lower(btrim(e.source)), e.id
ON CONFLICT (household_id, category, lower(name)) DO NOTHING;
-- Older APKs point to immutable preview builds. Enforce the same rule for
-- their restricted runtime role too, while retaining administrative imports.
CREATE OR REPLACE FUNCTION income_optimizer.enforce_saved_income_source()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, income_optimizer
AS $$
DECLARE saved_name text;
BEGIN
    IF current_user <> 'income_cloud' THEN
        RETURN NEW;
    END IF;
    SELECT s.name INTO saved_name
    FROM income_optimizer.people p
    JOIN income_optimizer.income_sources s ON s.household_id=p.household_id
    WHERE p.id=NEW.person_id AND s.category=NEW.kind
      AND lower(s.name)=lower(btrim(NEW.source));
    IF saved_name IS NULL THEN
        RAISE EXCEPTION USING ERRCODE='23514',
            MESSAGE='Choose a saved income source or add it to your source list first.';
    END IF;
    NEW.source := saved_name;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION income_optimizer.enforce_saved_income_source() FROM PUBLIC;
CREATE OR REPLACE TRIGGER enforce_saved_income_source
BEFORE INSERT OR UPDATE OF person_id, kind, source ON income_optimizer.income_entries
FOR EACH ROW EXECUTE FUNCTION income_optimizer.enforce_saved_income_source();
COMMIT;
