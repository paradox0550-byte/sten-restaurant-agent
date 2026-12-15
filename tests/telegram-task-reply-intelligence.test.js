import test from "node:test";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {createTaskReplyIntelligence,TELEGRAM_READ_SCOPE} from "../src/integrations/telegram/task-reply-intelligence.js";
const now=Date.parse("2026-12-15T12:00:00Z");
const uid=n=>"10000000-0000-4000-8000-"+String(n).padStart(12,"0");
const c={tenantId:"tenant-fixture",objectId:uid(1),connectionId:uid(2),boardId:uid(3),taskId:uid(4),consentId:uid(5),connectionRevision:3,consentRevision:1,assignmentEpoch:1,
 chatId:"-123",assigneeId:"fixture-employee",assigneeTelegramId:"456",botId:"789",cardMessageId:"100",
 webhookVerified:true,connectionActive:true,bindingCurrent:true,objectActive:true,groupNoticeConfirmed:true,groupReplyCollectionAllowed:true,assigneeActive:true,assigneeOnBoard:true,assigneeReplyOptIn:true,recipientBindingCurrent:true,dispatchCurrent:true,taskStatus:"in_progress",retentionDays:3,
 consentFrom:"2026-12-15T09:00:00Z",consentUntil:"2026-12-20T09:00:00Z",sentAt:"2026-12-15T10:00:00Z"};
const access={actorId:"fixture-owner",tenantId:c.tenantId,objectId:c.objectId,boardId:c.boardId,role:"owner",telegramRead:true,businessRead:true,linked:true,boardMember:true,communicationsGrant:true,tasksGrant:true,grantExpiresAt:"2026-12-16T00:00:00Z"};
const update=()=>({update_id:77,message:{message_id:101,date:Math.floor((now-1000)/1000),chat:{id:-123,type:"supergroup"},from:{id:456,is_bot:false,first_name:"PRIVATE_NAME"},text:"Готово. PRIVATE_FIXTURE",reply_to_message:{message_id:100,chat:{id:-123},from:{id:789,is_bot:true},text:"PRIVATE_QUOTE"}}});
const keys=new Map([["fixture-v1",randomBytes(32)],["fixture-v2",randomBytes(32)]]);
const v=createTaskReplyIntelligence({keys,activeVersion:"fixture-v1"});
test("task reply uses separate scope, encrypts only explicit reply, preserves evidence boundary",()=>{
 assert.equal(TELEGRAM_READ_SCOPE,"dumich.telegram.read");
 const r=v.seal(update(),c,{now});
 assert.ok(r);assert.equal(JSON.stringify(r).includes("PRIVATE_"),false);
 assert.notEqual(v.seal(update(),c,{now}).iv,r.iv);
 const response=v.open(r,c,access,{now});
 assert.equal(response.untrustedText,"Готово. PRIVATE_FIXTURE");assert.equal(response.kind,"verified_assignee_reply");
 assert.equal(response.resultAccepted,false);assert.equal(response.evidenceVerified,false);
 assert.equal(JSON.stringify(response).includes("PRIVATE_NAME"),false);assert.equal(JSON.stringify(response).includes("PRIVATE_QUOTE"),false);
 assert.equal(createTaskReplyIntelligence({keys,activeVersion:"fixture-v2"}).open(r,c,access,{now}).untrustedText,response.untrustedText);
 assert.throws(()=>createTaskReplyIntelligence({keys:new Map(),activeVersion:"missing"}));
});
test("reject private, forwarded, bot, wrong sender, wrong card, foreign chat, old or oversized message",()=>{
 for(const patch of [{chat:{id:456,type:"private"}},{chat:{id:-987,type:"group"}},{from:{id:555,is_bot:false}},{from:{id:456,is_bot:true}},{sender_chat:{id:-123}},{forward_origin:{}},{external_reply:{}},{via_bot:{}},{reply_to_message:null},{reply_to_message:{...update().message.reply_to_message,message_id:99}},{reply_to_message:{...update().message.reply_to_message,from:{id:790,is_bot:true}}},{date:Math.floor(Date.parse("2026-12-15T08:00:00Z")/1000)},{date:Math.floor((now+1000)/1000)},{text:"x".repeat(2049)},{text:"   "}]) {
  const u=update();Object.assign(u.message,patch);assert.equal(v.seal(u,c,{now}),null);
 }
});
test("fail closed for missing current chat/employee consent or revoked binding, and reject scope escalation",()=>{
 for(const k of ["webhookVerified","connectionActive","bindingCurrent","objectActive","groupNoticeConfirmed","groupReplyCollectionAllowed","assigneeActive","assigneeOnBoard","assigneeReplyOptIn","recipientBindingCurrent","dispatchCurrent"])assert.throws(()=>v.seal(update(),{...c,[k]:false},{now}));
 const r=v.seal(update(),c,{now});
 for(const k of ["telegramRead","businessRead","linked","boardMember","communicationsGrant","tasksGrant"])assert.throws(()=>v.open(r,c,{...access,[k]:false},{now}));
 for(const a of [{role:"manager"},{tenantId:"other"},{objectId:uid(7)},{boardId:uid(8)},{grantExpiresAt:"2026-12-15T11:00:00Z"}])assert.throws(()=>v.open(r,c,{...access,...a},{now}));
 assert.throws(()=>v.open(r,{...c,assigneeReplyOptIn:false},access,{now}));
 assert.throws(()=>v.open(r,c,{...access,grantExpiresAt:"2026-12-21T00:00:00Z"},{now:now+4*86400000}));
});
test("ciphertext is bound to consent revision, assignment, task, chat, identity, timestamps and key",()=>{
 const r=v.seal(update(),c,{now});
 for(const patch of [{taskId:uid(9)},{chatId:"-321"},{connectionRevision:4},{assignmentEpoch:2},{consentRevision:2},{assigneeId:"different"},{consentId:uid(10)},{assigneeTelegramId:"999"}])assert.throws(()=>v.open(r,{...c,...patch},access,{now}));
 for(const patch of [{messageId:"102"},{receivedAt:"2026-12-15T11:59:58Z"},{expiresAt:"2026-12-17T00:00:00Z"},{keyVersion:"fixture-v2"},{tag:Buffer.alloc(16).toString("base64")}])assert.throws(()=>v.open({...r,...patch},c,access,{now}));
});

test("30-day maximum with exact elapsed hours and consent cutoff",()=>{
 const long={...c,retentionDays:30,consentUntil:new Date(now+30*86400000).toISOString()};
 const r=v.seal(update(),long,{now});
 assert.equal(Date.parse(r.expiresAt)-Date.parse(r.receivedAt),30*86400000);
 assert.throws(()=>v.seal(update(),{...long,retentionDays:31},{now}));
 const cutoff={...long,consentUntil:new Date(now+10*86400000).toISOString()};
 assert.equal(v.seal(update(),cutoff,{now}).expiresAt,cutoff.consentUntil);
 assert.throws(()=>v.open(r,long,{...access,grantExpiresAt:new Date(now+31*86400000).toISOString()},{now:Date.parse(r.expiresAt)}));
});
