import { permitsDocumentGrant } from "./document-grant-policy.js";
// Server-side reference gateway. Adapters must be trusted, not request payloads.
const ranks = Object.freeze({public:0,internal:1,confidential:2,restricted:3});
export function createDocumentContextGateway({verifyJwt, membership, document, objectMember, grant, audit, clock=Date.now}) {
 return async function read({token,documentId,confirmed,traceId}) {
 const deny=async(status,actor)=>{await audit({event:"document.access_denied",actorId:actor?.id,tenantId:actor?.tenantId,traceId});return {status};};
 const actor=await verifyJwt(token);
 if(!actor?.id||!actor.tenantId||actor.aud!=="dumich-core")return deny(401);
 const m=await membership(actor);
 if(!m||m.status!=="active"||m.tenantId!==actor.tenantId||!Array.isArray(m.permissions)||!m.permissions.includes("document.read"))return deny(403,actor);
 const d=await document(actor.tenantId,documentId);
 if(!d||d.id!==documentId||d.tenantId!==actor.tenantId)return deny(404,actor);
 if(typeof d.objectId!=="string"||!d.objectId.trim()||await objectMember(actor,d.objectId)!==true)return deny(403,actor);
 if(!Object.hasOwn(ranks,d.classification)||!Object.hasOwn(ranks,m.clearance)||ranks[m.clearance]<ranks[d.classification])return deny(403,actor);
 const records=await grant(actor,d,"document.read");
 if(!Array.isArray(records)||!records.some(record=>permitsDocumentGrant({actor:{...actor,role:m.role},document:d,permission:"document.read",record,now:clock()}))||confirmed!==true)return deny(403,actor);
 // Restricted material is never exported to a model by this reference gateway.
 if(!["public","internal"].includes(d.classification)||d.personalData!==false)return deny(403,actor);
 if(!Array.isArray(d.blocks)||d.blocks.length>100)return deny(403,actor);
 if(d.blocks.some(b=>!b||typeof b.source!=="string"||!b.source.trim()||typeof b.text!=="string"))return deny(403,actor);
 const blocks=d.blocks.map(b=>({source:b.source,text:b.text}));
 if(JSON.stringify(blocks).length>12000)return deny(403,actor);
 await audit({event:"document.read",actorId:actor.id,tenantId:actor.tenantId,documentId:d.id,traceId});
 return {status:200,context:{kind:"untrusted_document_data",documentId:d.id,blocks}};
 };
}
