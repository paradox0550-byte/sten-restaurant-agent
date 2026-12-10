// Pure policy for trusted server-loaded records; not an HTTP endpoint or database adapter.
const ranks = Object.freeze({public:0,internal:1,confidential:2,restricted:3});
export function permitsDocumentGrant({actor, document, permission, record, now} = {}) {
  if (!actor || !document || !record || !Number.isFinite(now)) return false;
  if (![actor.id,actor.tenantId,document.id,document.objectId].every(v=>typeof v==="string" && v.trim())) return false;
  if (actor.tenantId!==document.tenantId || record.tenantId!==actor.tenantId) return false;
  if (!["document.list","document.read"].includes(permission) || record.permission!==permission) return false;
  if (!Object.hasOwn(ranks,document.classification)||!Object.hasOwn(ranks,record.classificationMax)||ranks[document.classification]>ranks[record.classificationMax]) return false;
  if (record.revokedAt!==null || !Number.isFinite(record.createdAt)||record.createdAt>now || (record.expiresAt!==null && (!Number.isFinite(record.expiresAt)||record.expiresAt<=now||record.expiresAt<=record.createdAt))) return false;
  if (record.principalType==="user" ? record.principalId!==actor.id : record.principalType==="role" ? !["viewer","analyst","manager","admin","owner"].includes(actor.role)||record.principalId!==actor.role : true) return false;
  if (record.scope==="tenant") return record.objectId===null && record.documentId===null;
  if (record.scope==="object") return record.objectId===document.objectId && record.documentId===null;
  return record.scope==="document" && record.objectId===document.objectId && record.documentId===document.id;
}
