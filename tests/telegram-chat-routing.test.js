import test from "node:test";
import assert from "node:assert/strict";
import {resolveTelegramChat} from "../src/integrations/telegram/chat-routing.js";
test("dynamic chat routing isolates organizations and rejects ambiguous bindings",()=>{
 const a={botId:"123",chatId:"-1001",tenantId:"tenant-a",objectId:"object-a",connectionId:"connection-a",enabled:true,verified:true,analyze:true,publish:false};
 const b={...a,chatId:"-1002",tenantId:"tenant-b",objectId:"object-b"};
 const route=(chatId,bindings=[a,b])=>resolveTelegramChat({botId:"123",chatId,bindings});
 assert.equal(route("-1001").objectId,"object-a");
 assert.equal(route("-1002").tenantId,"tenant-b");
 assert.equal(route("-1001").publish,false);
 assert.equal(route("-9999"),null);
 assert.equal(route("-1001",[a,{...b,chatId:"-1001"}]),null);
 assert.equal(route("-1001",[{...a,verified:false}]),null);
 assert.equal(route("-1001",[{...a,enabled:false}]),null);
});
