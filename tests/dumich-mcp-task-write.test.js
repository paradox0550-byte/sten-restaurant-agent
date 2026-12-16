import test from "node:test";
import assert from "node:assert/strict";
import {validateTaskWrite,runTaskWrite} from "../src/api/dumich-mcp-task-write.js";
const objectId="10000000-0000-4000-8000-000000000001",boardId="60000000-0000-4000-8000-000000000001",requestId="90000000-0000-4000-8000-000000000001";
const create={objectId,boardId,requestId,title:"Проверить меню",dueDate:"2026-12-17",dueTime:"13:00",criterion:"Меню сверено",priority:"normal",confirm:true};
test("task writes require explicit confirmation and exact validated arguments",()=>{
 assert.deepEqual(validateTaskWrite("dumich_create_task",create),create);
 for(const x of [{...create,confirm:false},{...create,dueDate:"2026-02-31"},{...create,dueTime:"25:00"},{...create,tenantId:"foreign"},{...create,requestId:"bad"}])assert.throws(()=>validateTaskWrite("dumich_create_task",x));
 assert.throws(()=>validateTaskWrite("dumich_update_task",{...create,taskId:requestId,revision:1}));
});
test("calendar preview cannot mutate and apply requires one mapping per occurrence",()=>{
 const preview={phase:"preview",objectId,connectionId:requestId,revision:1,alias:"work"};
 assert.deepEqual(validateTaskWrite("dumich_calendar_sync",preview),preview);
 const m={eventKey:"a".repeat(64),objectId,boardId};
 for(const x of [{...preview,confirm:true},{...preview,phase:"apply",confirm:false,snapshot:"b".repeat(64),mappings:[m]},{...preview,phase:"apply",confirm:true,snapshot:"b".repeat(64),mappings:[m,m]}])assert.throws(()=>validateTaskWrite("dumich_calendar_sync",x));
});
test("writes fail closed without linked owner or explicit object grant",async()=>{
 const actor={id:"alice",tenantId:"tenant-a",role:"owner"},env={DUMICH_DEPLOYMENT_ENV:"dev",DUMICH_MCP_TASK_WRITE_ENABLED:"true"};
 const pool={connect:async()=>({query:async sql=>sql.includes("chatgpt_permissions")?{rows:[{result:[{objectId,sections:["tasks"]}]}]}:{rows:[]},release(){}})};
 await assert.rejects(runTaskWrite({name:"dumich_create_task",args:create,actor,pool,env,stillLinked:async()=>true}),{code:"forbidden"});
 await assert.rejects(runTaskWrite({name:"dumich_create_task",args:create,actor,pool,env,stillLinked:async()=>false}),{code:"forbidden"});
});
