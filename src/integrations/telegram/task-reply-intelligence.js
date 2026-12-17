// Staged transport-independent task reply policy and encryption.
// Do not mount before the server-side consent/binding repository and SQL ACL are accepted.
// The context must come from verified webhook + current database rows, NEVER from a request/model.
import {createCipheriv,createDecipheriv,randomBytes} from "node:crypto";
export const TELEGRAM_READ_SCOPE="dumich.telegram.read";
const DAY=86400000;
const positive=v=>Number.isSafeInteger(v)&&v>0;
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const opaque=v=>typeof v==="string"&&v.length>0&&v.length<=256&&!/[\x00-\x1f]/.test(v);
const chat=v=>typeof v==="string"&&/^-[1-9][0-9]{0,19}$/.test(v);
const user=v=>typeof v==="string"&&/^[1-9][0-9]{0,19}$/.test(v);
const date=v=>typeof v==="string"&&Number.isFinite(Date.parse(v))?Date.parse(v):NaN;
const fail=()=>Object.assign(Error("Task reply unavailable"),{code:"reply_denied"});
function scope(c){
 if(!c||!opaque(c.tenantId)||![c.objectId,c.connectionId,c.boardId,c.taskId,c.consentId].every(uuid)||!chat(c.chatId)||
 !opaque(c.assigneeId)||!user(c.assigneeTelegramId)||!user(c.botId)||!user(c.cardMessageId)||!Number.isSafeInteger(c.connectionRevision)||c.connectionRevision<1||
 !Number.isSafeInteger(c.consentRevision)||c.consentRevision<1||!Number.isSafeInteger(c.assignmentEpoch)||c.assignmentEpoch<0)throw fail();
 return [c.tenantId,c.objectId,c.connectionId,c.connectionRevision,c.chatId,c.boardId,c.taskId,c.assigneeId,c.assigneeTelegramId,c.botId,c.cardMessageId,c.assignmentEpoch,c.consentId,c.consentRevision];
}
function current(c,now){
 scope(c);
 if(!Number.isFinite(now)||c.webhookVerified!==true||c.connectionActive!==true||c.bindingCurrent!==true||c.objectActive!==true||
 c.groupNoticeConfirmed!==true||c.groupReplyCollectionAllowed!==true||c.assigneeActive!==true||c.assigneeOnBoard!==true||
 c.assigneeReplyOptIn!==true||c.recipientBindingCurrent!==true||c.dispatchCurrent!==true||
 !["new","in_progress","review","done"].includes(c.taskStatus)||!Number.isInteger(c.retentionDays)||c.retentionDays<1||c.retentionDays>30||
 !Number.isFinite(date(c.consentFrom))||!Number.isFinite(date(c.consentUntil))||date(c.consentFrom)>now||date(c.consentUntil)<=now||
 !Number.isFinite(date(c.sentAt))||date(c.sentAt)>now)throw fail();
}
function normalize(update,c,now){
 current(c,now);
 const m=update?.message,reply=m?.reply_to_message;
 if(!Number.isSafeInteger(update?.update_id)||update.update_id<0||!m||!reply||
 !["group","supergroup"].includes(m.chat?.type)||!Number.isSafeInteger(m.chat.id)||String(m.chat.id)!==c.chatId||
 !positive(m.message_id)||!positive(reply.message_id)||String(reply.message_id)!==c.cardMessageId||m.message_id===reply.message_id||
 m.from?.is_bot!==false||!positive(m.from.id)||String(m.from.id)!==c.assigneeTelegramId||reply.from?.is_bot!==true||
 !positive(reply.from.id)||String(reply.from.id)!==c.botId||m.sender_chat||m.forward_origin||m.forward_from||m.forward_from_chat||
 m.external_reply||m.via_bot||m.is_automatic_forward||reply.chat?.id!==m.chat.id||
 !positive(m.date)||typeof m.text!=="string"||!m.text.trim()||Buffer.byteLength(m.text,"utf8")>2048)return null;
 const sent=m.date*1000;
 if(sent<Math.max(date(c.consentFrom),date(c.sentAt),now-DAY)||sent>now||sent>=date(c.consentUntil))return null;
 const expires=Math.min(sent+c.retentionDays*DAY,date(c.consentUntil));
 if(expires<=now)return null;
 // Only the direct task reply; never copy quoted text, captions, photos, names or contacts.
 return {messageId:String(m.message_id),receivedAt:new Date(sent).toISOString(),expiresAt:new Date(expires).toISOString(),text:m.text.trim()};
}
const b64=(value,max)=>{
 if(typeof value!=="string"||!value.length||value.length>max||!/^[A-Za-z0-9+/]+={0,2}$/.test(value))throw fail();
 const b=Buffer.from(value,"base64");if(b.toString("base64")!==value)throw fail();return b;
};
const aad=(c,record,version)=>Buffer.from(JSON.stringify(["dumich.task-reply.v1",...scope(c),record.messageId,record.receivedAt,record.expiresAt,version]));
export function createTaskReplyIntelligence({keys,activeVersion}){
 // Dedicated message keys, not bot tokens, credential vault keys or OAuth signing keys.
 const keyFor=v=>{if(!opaque(v)||!Buffer.isBuffer(keys?.get(v))||keys.get(v).length!==32)throw fail();return keys.get(v);};
 keyFor(activeVersion);
 return Object.freeze({
  seal(update,context,{now=Date.now()}={}){
   const item=normalize(update,context,now);
   if(!item)return null;
   const record={messageId:item.messageId,receivedAt:item.receivedAt,expiresAt:item.expiresAt};
   const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",keyFor(activeVersion),iv);
   cipher.setAAD(aad(context,record,activeVersion));
   const plaintext=Buffer.from(item.text,"utf8");
   try{
    const ciphertext=Buffer.concat([cipher.update(plaintext),cipher.final()]);
    return Object.freeze({...record,keyVersion:activeVersion,iv:iv.toString("base64"),ciphertext:ciphertext.toString("base64"),tag:cipher.getAuthTag().toString("base64")});
   }finally{plaintext.fill(0);}
  },
  open(record,context,access,{now=Date.now()}={}){
   current(context,now);
   // All access attributes must originate from server-verified token, pairing, object grant and board membership.
   if(access?.telegramRead!==true||access?.businessRead!==true||access?.linked!==true||
    !["owner","admin"].includes(access?.role)||access?.tenantId!==context.tenantId||access?.objectId!==context.objectId||
    access?.boardId!==context.boardId||access?.boardMember!==true||access?.communicationsGrant!==true||
    access?.tasksGrant!==true||!opaque(access?.actorId)||!Number.isFinite(date(access?.grantExpiresAt))||date(access.grantExpiresAt)<=now||
    !user(record?.messageId)||!Number.isFinite(date(record.receivedAt))||!Number.isFinite(date(record.expiresAt))||
    date(record.receivedAt)<Math.max(date(context.consentFrom),date(context.sentAt))||date(record.receivedAt)>now||
    date(record.expiresAt)>Math.min(date(record.receivedAt)+context.retentionDays*DAY,date(context.consentUntil))||
    date(record.expiresAt)<=now)throw fail();
   try{
    const iv=b64(record.iv,16),tag=b64(record.tag,24),ciphertext=b64(record.ciphertext,2732);
    if(iv.length!==12||tag.length!==16||ciphertext.length>2048)throw fail();
    const d=createDecipheriv("aes-256-gcm",keyFor(record.keyVersion),iv);
    d.setAAD(aad(context,record,record.keyVersion));d.setAuthTag(tag);
    const plaintext=Buffer.concat([d.update(ciphertext),d.final()]);
    try{return Object.freeze({taskId:context.taskId,receivedAt:record.receivedAt,kind:"verified_assignee_reply",untrustedText:plaintext.toString("utf8"),resultAccepted:false,evidenceVerified:false});}
    finally{plaintext.fill(0);}
   }catch{throw fail();}
  }
 });
}
