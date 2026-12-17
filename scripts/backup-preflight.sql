-- Use the dedicated session. Fail closed on incomplete reads or expanded privileges.
WITH scope AS (
 SELECT oid,nspname FROM pg_namespace WHERE nspname IN
 ('public','neon_auth','dumich_business','dumich_connect','dumich_identity','dumich_org','dumich_tasks','dumich_telegram')
)
SELECT CASE WHEN current_user='dumich_backup_read' AND current_database()='neondb'
 AND current_setting('transaction_read_only')='on'
 AND EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolbypassrls AND rolcanlogin AND rolconnlimit=1
   AND NOT (rolsuper OR rolinherit OR rolcreaterole OR rolcreatedb OR rolreplication))
 AND NOT EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole OR (roleid=current_user::regrole AND (set_option OR inherit_option)))
 AND (SELECT count(*) FROM scope)=8 AND NOT EXISTS(SELECT FROM scope WHERE NOT has_schema_privilege(oid,'USAGE'))
 AND NOT EXISTS(SELECT FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND has_schema_privilege(oid,'CREATE'))
 AND NOT EXISTS(SELECT FROM pg_proc p JOIN scope s ON s.oid=p.pronamespace WHERE p.prosecdef AND has_function_privilege(p.oid,'EXECUTE'))
 AND NOT EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE c.relkind IN ('r','p','S') AND n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema'
   AND (n.oid NOT IN (SELECT oid FROM scope) OR c.relowner=current_user::regrole OR
    CASE WHEN c.relkind='S' THEN NOT has_sequence_privilege(c.oid,'SELECT') OR has_sequence_privilege(c.oid,'UPDATE,USAGE')
     ELSE NOT has_table_privilege(c.oid,'SELECT') OR has_table_privilege(c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
      OR has_any_column_privilege(c.oid,'INSERT,UPDATE,REFERENCES') END))
 THEN 'ok' ELSE 'denied' END;
