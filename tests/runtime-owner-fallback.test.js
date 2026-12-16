import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
test("runtime uses only dedicated connection, never injected owner URL",()=>{
 const source=readFileSync(new URL("../functions/dumrauf-api.mjs",import.meta.url),"utf8").replace(/^import .*;\s*$/gm,"").replace(/export default handler;/,"");
 for(const dedicated of [undefined,"postgres://fixture-app"]){
 let pools=[],received;
 vm.runInNewContext(source,{trafficGuard:next=>next,knowledgeCore:{schemaVersion:1},process:{env:{DATABASE_URL:"postgres://fixture-owner",DUMRAUF_DATABASE_URL:dedicated}},Pool:class{constructor(options){pools.push(options.connectionString)}on(){}},attachDatabasePool(){},createMcpOAuthResource(){return null},createDumraufApiHandler({pool}){received=pool;return ()=>{}},console});
 assert.deepEqual(pools,dedicated?[dedicated]:[]);
 assert.equal(received===null,!dedicated);
 }
});
