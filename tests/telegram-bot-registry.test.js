import test from "node:test";
import assert from "node:assert/strict";
import {createBotRegistry} from "../src/integrations/telegram/bot-registry.js";
function fixture({botId=123,member="administrator",privacy=false}={}){
 let calls=0;
 const runtime={withActiveConnection:async(id,provider,work)=>work({row:{tenant_id:"tenant-a",revision:2},credentials:{token:"123456:"+"a".repeat(32)},assertCurrent:async()=>{}})};
 const fetchImpl=async(url)=>{calls++;return new Response(JSON.stringify({ok:true,result:url.endsWith("/getMe")?{id:botId,is_bot:true,can_read_all_group_messages:privacy}:{status:member}}),{headers:{"content-type":"application/json"}})};
 return {registry:createBotRegistry({runtime,fetchImpl}),calls:()=>calls};
}
const args={registryConnectionId:"registry",chatId:"-1001",expectedBotId:"123"};
test("shared registry verifies multiple chats without accepting a new token",async()=>{
 const f=fixture();
 for(const chatId of ["-1001","-1002"]){const result=await f.registry.verifyChat({...args,chatId});assert.equal(result.chatId,chatId);assert.equal(result.tenantId,"tenant-a");assert.equal(result.verified,true);assert.equal("token" in result,false);}
 assert.equal(f.calls(),4);
});
test("registry rejects mismatched bot and inaccessible chats",async()=>{
 await assert.rejects(fixture({botId:456}).registry.verifyChat(args),{code:"bot_identity_mismatch"});
 await assert.rejects(fixture({member:"left"}).registry.verifyChat(args),{code:"chat_access_unverified"});
 await assert.rejects(fixture({member:"member"}).registry.verifyChat(args),{code:"chat_access_unverified"});
 await assert.rejects(fixture().registry.verifyChat({...args,chatId:"123"}),{code:"invalid_chat_binding"});
});
