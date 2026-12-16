import test from "node:test";
import assert from "node:assert/strict";
import {validateAccessUpdate,handleChatgptAccess} from "../src/api/chatgpt-access.js";
const objectId="10000000-0000-4000-8000-000000000001";
const body={objectId,sections:["finance"],days:7,confirm:true};
test("permission changes require explicit confirmation, known sections and bounded lifetime",()=>{
 assert.deepEqual(validateAccessUpdate(body),{objectId,sections:["finance"],days:7});
 for(const x of [{...body,confirm:false},{...body,tenantId:"foreign"},{...body,actorId:"other"},{...body,sections:["finance","finance"]},{...body,sections:["unknown"]},{...body,days:365}])assert.throws(()=>validateAccessUpdate(x));
});
test("permission settings reject lower roles and disabled flag before database access",async()=>{
 const request=new Request("https://fixture.test/v1/chatgpt/access",{method:"POST",body:JSON.stringify(body)});
 const input={request,path:"/v1/chatgpt/access",pool:{connect(){throw Error("unexpected DB");}},actor:{id:"alice",tenantId:"a",role:"manager"},env:{DUMICH_DEPLOYMENT_ENV:"dev",DUMICH_MCP_ACCESS_ENABLED:"true"},json:(x,status=200)=>new Response(JSON.stringify(x),{status}),readJson:r=>r.json()};
 assert.equal((await handleChatgptAccess(input)).status,403);
 assert.equal((await handleChatgptAccess({...input,actor:{...input.actor,role:"owner"},env:{...input.env,DUMICH_MCP_ACCESS_ENABLED:"false"}})).status,503);
});

test("write access is separately selected and requires task read",()=>{
 assert.throws(()=>validateAccessUpdate({...body,sections:["tasks_write"]}));
 assert.throws(()=>validateAccessUpdate({...body,sections:["tasks","calendar_sync"]}));
 assert.deepEqual(validateAccessUpdate({...body,sections:["tasks","tasks_write","integrations","calendar_sync"]}).sections,["tasks","tasks_write","integrations","calendar_sync"]);
});
