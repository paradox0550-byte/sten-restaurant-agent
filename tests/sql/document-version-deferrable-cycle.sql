-- PostgreSQL integration test. Isolated disposable test DB only; never production.
-- The logical document points to its current version while the version points back
-- to the document. The deferred document->version FK must permit this insert order.
BEGIN;
SET CONSTRAINTS ALL DEFERRED;
INSERT INTO dumich_contract.documents
  (document_id,tenant_id,object_id,title,mime_type,classification,current_version_id,status,created_by,created_at,updated_at)
VALUES
  ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','cycle-test','text/plain','internal','40000000-0000-4000-8000-000000000001','active','50000000-0000-4000-8000-000000000001',now(),now());
INSERT INTO dumich_contract.document_versions
  (version_id,tenant_id,object_id,document_id,version_number,storage_key,checksum_sha256,byte_size,mime_type,change_reason,created_by,created_at)
VALUES
  ('40000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',1,'test-only/cycle.txt',repeat('a',64),0,'text/plain','deferrable-cycle-test','50000000-0000-4000-8000-000000000001',now());
-- Force all deferred constraints now; success proves the cycle is satisfiable.
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
