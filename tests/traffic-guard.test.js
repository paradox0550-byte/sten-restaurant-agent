import test from "node:test";
import assert from "node:assert/strict";
import {trafficGuard} from "../src/api/traffic-guard.js";
const req=(token="a")=>new Request("https://example.test/v1/me",{headers:{authorization:token}});
test("bursts are isolated and refill without an external store",async()=>{
 let time=0;
 const run=trafficGuard(()=>new Response(),{clock:()=>time});
 for(let i=0;i<48;i++)assert.equal((await run(req())).status,200);
 const limited=await run(req());
 assert.equal(limited.status,429);
 assert.equal(limited.headers.get("retry-after"),"2");
 assert.equal((await run(req("b"))).status,200);
 time=1000;assert.equal((await run(req())).status,200);
});
test("busy slots released on failure and oversized requests stopped before dispatch",async()=>{
 let release;
 const run=trafficGuard(()=>new Promise((_,reject)=>{release=reject}),{maxActive:1});
 const first=run(req());
 assert.equal((await run(req())).status,429);
 release(Error("fixture"));await assert.rejects(first);
 const second=run(req());release(Error("again"));await assert.rejects(second,/again/);
 assert.equal((await run(new Request("https://example.test",{headers:{"content-length":"40000000"}}))).status,413);
});
