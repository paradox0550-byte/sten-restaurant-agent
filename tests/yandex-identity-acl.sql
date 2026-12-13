-- Disposable database fixture; no live identities.
BEGIN;
SET LOCAL ROLE dumich_app_dev;
DO $$ DECLARE r jsonb;BEGIN
 IF has_function_privilege(current_user,'dumich_identity.approve_link(uuid,text,text)','EXECUTE') THEN RAISE EXCEPTION 'app may approve identity'; END IF;
 IF has_table_privilege(current_user,'dumich_identity.links','SELECT') OR has_table_privilege(current_user,'dumich_identity.links','INSERT') THEN RAISE EXCEPTION 'direct identity access'; END IF;
 PERFORM dumich_identity.begin_attempt(repeat('1',64),repeat('2',64),repeat('3',64),repeat('a',43));
 IF EXISTS(SELECT 1 FROM dumich_identity.consume_attempt(repeat('1',64),repeat('9',64))) THEN RAISE EXCEPTION 'wrong browser accepted';END IF;
 IF NOT EXISTS(SELECT 1 FROM dumich_identity.consume_attempt(repeat('1',64),repeat('2',64))) THEN RAISE EXCEPTION 'valid attempt missing';END IF;
 IF EXISTS(SELECT 1 FROM dumich_identity.consume_attempt(repeat('1',64),repeat('2',64))) THEN RAISE EXCEPTION 'attempt replay';END IF;
 PERFORM dumich_identity.create_exchange(repeat('4',64),repeat('3',64),repeat('5',64));
 IF dumich_identity.redeem(repeat('4',64),repeat('9',64),repeat('6',64)) IS NOT NULL THEN RAISE EXCEPTION 'wrong exchange browser accepted';END IF;
 r:=dumich_identity.redeem(repeat('4',64),repeat('3',64),repeat('6',64));
 IF r->>'status' IS DISTINCT FROM 'link_required' OR r ? 'authUserId' OR dumich_identity.resolve_session(repeat('6',64)) IS NOT NULL THEN RAISE EXCEPTION 'unlinked identity issued session';END IF;
 IF dumich_identity.redeem(repeat('4',64),repeat('3',64),repeat('7',64)) IS NOT NULL THEN RAISE EXCEPTION 'exchange replay';END IF;
END $$;
RESET ROLE;
INSERT INTO dumich_identity.links(subject_hash,auth_user_id) VALUES(repeat('5',64),'fixture-user');
SET LOCAL ROLE dumich_app_dev;
DO $$ DECLARE r jsonb;BEGIN
 PERFORM dumich_identity.create_exchange(repeat('8',64),repeat('3',64),repeat('5',64));
 r:=dumich_identity.redeem(repeat('8',64),repeat('3',64),repeat('6',64));
 IF r->>'authUserId' IS DISTINCT FROM 'fixture-user' OR dumich_identity.resolve_session(repeat('6',64)) IS DISTINCT FROM 'fixture-user' THEN RAISE EXCEPTION 'linked session missing';END IF;
 PERFORM dumich_identity.revoke_session(repeat('6',64));
 IF dumich_identity.resolve_session(repeat('6',64)) IS NOT NULL THEN RAISE EXCEPTION 'revoked session accepted';END IF;
END $$;
ROLLBACK;
