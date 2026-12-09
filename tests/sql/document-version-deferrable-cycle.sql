-- PostgreSQL integration test. Isolated disposable test DB only; never production.
BEGIN; SET CONSTRAINTS ALL DEFERRED;
DO $$
DECLARE t uuid:='10000000-0000-4000-8000-000000000001'; o uuid:='20000000-0000-4000-8000-000000000001'; d uuid:='30000000-0000-4000-8000-000000000001'; v uuid:='40000000-0000-4000-8000-000000000001'; u uuid:='50000000-0000-4000-8000-000000000001';
BEGIN
 INSERT INTO dumich_contract.documents(document_id,tenant_id,object_id,title,mime_type,classification,current_version_id,status,created_by,created_at,updated_at) VALUES(d,t,o,'cycle-test','text/plain','internal',v,'active',u,now(),now());
 INSERT INTO dumich_contract.document_versions(version_id,tenant_id,object_id,document_id,version_number,storage_key,checksum_sha256,byte_size,mime_type,change_reason,created_by,created_at) VALUES(v,t,o,d,1,'test-only/cycle.txt',repeat('a',64),0,'text/plain','deferrable-cycle-test',u,now());
 SET CONSTRAINTS documents_current_version_fk IMMEDIATE;
END $$;
ROLLBACK;
