import { permitsDocumentGrant } from "./document-grant-policy.js";
const ranks={public:0,internal:1,confidential:2,restricted:3};
const millis=v=>v===null?null:new Date(v).getTime();
export function createPostgresDocumentRepository({pool,actor,clock=Date.now}){
 if(!pool?.query||!actor?.id||!actor.tenantId||!["viewer","analyst","manager","admin","owner"].includes(actor.role))throw Error("Trusted document context required");
 const {id,tenantId,role}=actor;
 async function candidates(documentId,permission){
 const result=await pool.query(`SELECT d.document_id AS id,d.tenant_id AS "tenantId",d.object_id AS "objectId",d.title,d.classification,d.personal_data AS "personalData",c.clearance,
 COALESCE(jsonb_agg(jsonb_build_object('tenantId',g.tenant_id,'scope',g.scope,'objectId',g.object_id,'documentId',g.document_id,'principalType',g.principal_type,'principalId',g.principal_id,'permission',g.permission,'classificationMax',g.classification_max,'createdAt',g.created_at,'expiresAt',g.expires_at,'revokedAt',g.revoked_at)) FILTER (WHERE g.grant_id IS NOT NULL),'[]'::jsonb) AS grants
 FROM dumich_contract.documents d
 JOIN dumich_contract.object_memberships m ON m.tenant_id=d.tenant_id AND m.object_id=d.object_id AND m.actor_id=$2 AND m.active
 JOIN dumich_contract.document_clearances c ON c.tenant_id=d.tenant_id AND c.actor_id=$2
 JOIN public.dumrauf_auth_memberships am ON am.tenant_id=d.tenant_id AND am.auth_user_id=$2 AND am.status='active' AND am.role=$3
 LEFT JOIN dumich_contract.document_access_grants g ON g.tenant_id=d.tenant_id AND g.permission=$4 AND ((g.principal_type='user' AND g.principal_id=$2) OR (g.principal_type='role' AND g.principal_id=$3)) AND (g.scope='tenant' OR (g.object_id=d.object_id AND (g.scope='object' OR g.document_id=d.document_id))) AND g.revoked_at IS NULL
 WHERE d.tenant_id=$1 AND ($5::uuid IS NULL OR d.document_id=$5::uuid)
 GROUP BY d.tenant_id,d.document_id,c.clearance ORDER BY d.document_id LIMIT 100`,[tenantId,id,role,permission,documentId]);
 return result.rows;
 }
 function allowed(d,permission){
 return d.tenantId===tenantId && d.personalData===false && Object.hasOwn(ranks,d.clearance)&&Object.hasOwn(ranks,d.classification)&&ranks[d.clearance]>=ranks[d.classification]&&Array.isArray(d.grants)&&d.grants.some(g=>permitsDocumentGrant({actor:{id,tenantId,role},document:d,permission,record:{...g,createdAt:millis(g.createdAt),expiresAt:millis(g.expiresAt),revokedAt:millis(g.revokedAt)},now:clock()}));
 }
 const metadata=d=>({id:d.id,title:d.title,objectId:d.objectId,classification:d.classification});
 return {async list(){return (await candidates(null,"document.list")).filter(d=>allowed(d,"document.list")).map(metadata);},async read(documentId){const d=(await candidates(documentId,"document.read")).find(d=>d.id===documentId);return d&&allowed(d,"document.read")?metadata(d):null;}};
}
