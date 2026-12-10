import {randomUUID} from "node:crypto";
import {createPostgresDocumentRepository} from "../core/security/postgres-document-repository.js";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function handleDocumentRequest({request,path,actor,pool,audit,clock,json}){
 const traceId=randomUUID();
 if(request.method!=="GET")return json({error:"method_not_allowed",trace_id:traceId},405);
 const list=path==="/v1/documents",id=list?null:path.slice("/v1/documents/".length).toLowerCase();
 const repo=createPostgresDocumentRepository({pool,actor});
 const result=list?await repo.list():uuid.test(id)?await repo.read(id):null;
 const allowed=list||result!==null;
 await audit.write({tenantId:actor.tenantId,actor:actor.id,type:allowed?(list?"document.list":"document.read"):"document.access_denied",at:clock(),outcome:allowed?"success":"denied",metadata:{trace_id:traceId,...(id&&uuid.test(id)?{document_id:id}:{})}});
 return allowed?json(list?{documents:result,trace_id:traceId}:{document:result,trace_id:traceId}):json({error:"not_found",trace_id:traceId},404);
}
