import test from "node:test";
import assert from "node:assert/strict";
import {addBoardMember,requireBoardAccess,moveBoardTask} from "../src/core/task-board-policy.js";
const ctx={tenantId:"t",actorId:"a"};
const board={id:"b",tenantId:"t",members:[{actorId:"a",role:"owner"},...["b","c","d","e"].map(actorId=>({actorId,role:"editor"}))]};
test("sixth member denied",()=>assert.throws(()=>addBoardMember(ctx,board,{actorId:"f",role:"editor"}),/пяти/));
test("cross tenant and nonmember denied",()=>{
 assert.throws(()=>requireBoardAccess({...ctx,tenantId:"other"},board));
 assert.throws(()=>requireBoardAccess({...ctx,actorId:"other"},board));
});
test("viewer cannot move task",()=>{
 const b={...board,members:[{actorId:"a",role:"owner"},{actorId:"v",role:"viewer"}]};
 assert.throws(()=>moveBoardTask({...ctx,actorId:"v"},b,{boardId:"b",tenantId:"t"},"done"));
});
test("task move validates scope and status",()=>{
 assert.equal(moveBoardTask(ctx,board,{boardId:"b",tenantId:"t"},"done").status,"done");
 assert.throws(()=>moveBoardTask(ctx,board,{boardId:"other",tenantId:"t"},"done"));
 assert.throws(()=>moveBoardTask(ctx,board,{boardId:"b",tenantId:"t"},"unknown"));
});
