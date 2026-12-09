-- Run only against a disposable PostgreSQL database.
\set ON_ERROR_STOP on
DROP SCHEMA IF EXISTS dumich_contract CASCADE;
DROP ROLE IF EXISTS dumich_application;
CREATE ROLE dumich_application NOLOGIN;
CREATE SCHEMA dumich_contract;
CREATE TABLE dumich_contract.audit_events (event_id uuid PRIMARY KEY, payload text);
CREATE TABLE dumich_contract.document_versions (version_id uuid PRIMARY KEY, payload text);
INSERT INTO dumich_contract.audit_events VALUES ('00000000-0000-0000-0000-000000000001','seed');
INSERT INTO dumich_contract.document_versions VALUES ('00000000-0000-0000-0000-000000000002','seed');
GRANT USAGE ON SCHEMA dumich_contract TO dumich_application;
\ir ../../docs/integration/step-2a-document-access.contract.sql

DO $$
BEGIN
  IF NOT has_table_privilege('dumich_application','dumich_contract.audit_events','SELECT')
     OR NOT has_table_privilege('dumich_application','dumich_contract.audit_events','INSERT')
     OR has_table_privilege('dumich_application','dumich_contract.audit_events','UPDATE')
     OR has_table_privilege('dumich_application','dumich_contract.audit_events','DELETE') THEN
    RAISE EXCEPTION 'audit_events privilege boundary is incorrect';
  END IF;
  IF NOT has_table_privilege('dumich_application','dumich_contract.document_versions','SELECT')
     OR NOT has_table_privilege('dumich_application','dumich_contract.document_versions','INSERT')
     OR has_table_privilege('dumich_application','dumich_contract.document_versions','UPDATE')
     OR has_table_privilege('dumich_application','dumich_contract.document_versions','DELETE') THEN
    RAISE EXCEPTION 'document_versions privilege boundary is incorrect';
  END IF;
END $$;

SET ROLE dumich_application;
DO $$
BEGIN
  BEGIN
    UPDATE dumich_contract.audit_events SET payload='tampered';
    RAISE EXCEPTION 'UPDATE audit_events unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM dumich_contract.audit_events;
    RAISE EXCEPTION 'DELETE audit_events unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE dumich_contract.document_versions SET payload='tampered';
    RAISE EXCEPTION 'UPDATE document_versions unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM dumich_contract.document_versions;
    RAISE EXCEPTION 'DELETE document_versions unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
SELECT 'step-2a append-only privilege test passed' AS result;
