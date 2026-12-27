-- Apply after expected_entry_matching.sql and income_source_backfill.sql.
-- Explicit historical tags and structured expense expectations are reusable
-- source choices. Leave historic free-form descriptions and all ledger rows
-- intact; sensitive receipt notes must not become new source names.
BEGIN;
INSERT INTO income_optimizer.expense_tags (household_id, category, name)
SELECT DISTINCT ON (p.household_id, e.kind, lower(btrim(e.tag)))
    p.household_id, e.kind, btrim(e.tag)
FROM income_optimizer.expense_entries e
JOIN income_optimizer.people p ON p.id=e.person_id
WHERE char_length(btrim(e.tag)) BETWEEN 1 AND 120
ORDER BY p.household_id, e.kind, lower(btrim(e.tag)), e.id
ON CONFLICT (household_id, category, lower(name)) DO NOTHING;

INSERT INTO income_optimizer.expense_tags (household_id, category, name)
SELECT DISTINCT ON (p.household_id, r.record_category, lower(btrim(r.matching_note)))
    p.household_id, r.record_category, btrim(r.matching_note)
FROM income_optimizer.entry_reminders r
JOIN income_optimizer.people p ON p.id=r.person_id
WHERE r.kind='expense' AND r.record_category IN ('vehicle','work')
  AND char_length(btrim(r.matching_note)) BETWEEN 1 AND 120
ORDER BY p.household_id, r.record_category, lower(btrim(r.matching_note)), r.id
ON CONFLICT (household_id, category, lower(name)) DO NOTHING;

-- Immutable older builds must not bypass saved-source validation. Keep
-- administrative imports available and respect the caller's existing RLS.
CREATE OR REPLACE FUNCTION income_optimizer.enforce_saved_expense_source()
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
    JOIN income_optimizer.expense_tags s ON s.household_id=p.household_id
    WHERE p.id=NEW.person_id AND s.category=NEW.kind
      AND lower(s.name)=lower(btrim(NEW.tag));
    IF saved_name IS NULL THEN
        RAISE EXCEPTION USING ERRCODE='23514',
          MESSAGE='Choose a saved expense source or add it to your source list first.';
    END IF;
    NEW.tag := saved_name;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION income_optimizer.enforce_saved_expense_source() FROM PUBLIC;
CREATE OR REPLACE TRIGGER enforce_saved_expense_source
BEFORE INSERT OR UPDATE ON income_optimizer.expense_entries
FOR EACH ROW EXECUTE FUNCTION income_optimizer.enforce_saved_expense_source();

CREATE OR REPLACE FUNCTION income_optimizer.enforce_saved_expense_expectation()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, income_optimizer
AS $$
DECLARE saved_name text;
BEGIN
    IF current_user <> 'income_cloud' OR NEW.kind <> 'expense'
       OR NEW.record_category IS NULL THEN
        RETURN NEW;
    END IF;
    SELECT s.name INTO saved_name
    FROM income_optimizer.people p
    JOIN income_optimizer.expense_tags s ON s.household_id=p.household_id
    WHERE p.id=NEW.person_id AND s.category=NEW.record_category
      AND lower(s.name)=lower(btrim(NEW.matching_note));
    IF saved_name IS NULL THEN
        RAISE EXCEPTION USING ERRCODE='23514',
          MESSAGE='Choose a saved expense source or add it to your source list first.';
    END IF;
    NEW.matching_note := saved_name;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION income_optimizer.enforce_saved_expense_expectation() FROM PUBLIC;
CREATE OR REPLACE TRIGGER enforce_saved_expense_expectation
BEFORE INSERT OR UPDATE OF person_id, kind, record_category, matching_note ON income_optimizer.entry_reminders
FOR EACH ROW EXECUTE FUNCTION income_optimizer.enforce_saved_expense_expectation();
COMMIT;
