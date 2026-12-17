import test from "node:test";
import assert from "node:assert/strict";
import {nextHistoryWindow} from "../src/integrations/loyalty/history-windows.js";
test("plans oldest missing closed days and stops at known coverage",()=>{
 const args={closedThrough:"2026-12-14",historyDays:5,maxDays:2};
 assert.deepEqual(nextHistoryWindow(args),{start:"2026-12-10",end:"2026-12-11"});
 assert.deepEqual(nextHistoryWindow({...args,covered:["2026-12-10","2026-12-12"]}),{start:"2026-12-11",end:"2026-12-11"});
 assert.equal(nextHistoryWindow({...args,covered:["2026-12-10","2026-12-11","2026-12-12","2026-12-13","2026-12-14"]}),null);
 assert.throws(()=>nextHistoryWindow({...args,maxDays:32}));
});

import {planScheduledHistory} from "../src/integrations/loyalty/history-windows.js";
const daysBetween=(start,end)=>Array.from({length:1+(Date.parse(end)-Date.parse(start))/86400000},(_,i)=>new Date(Date.parse(start)+i*86400000).toISOString().slice(0,10));
test("only opted-in imports expand the batch and fill the live month before archival gaps",async()=>{
 const options={closedThrough:"2026-12-14",historyDays:30,coverage:async()=>daysBetween("2026-11-15","2026-11-21")};
 assert.deepEqual(await planScheduledHistory(options),{start:"2026-11-22",end:"2026-11-28"});
 assert.deepEqual(await planScheduledHistory({...options,backfillFrom:"2024-01-01"}),{start:"2026-11-22",end:"2026-12-14"});
 await assert.rejects(planScheduledHistory({...options,backfillFrom:"2023-12-31"}));
 await assert.rejects(planScheduledHistory({...options,coverage:async()=>null}));
});
test("archive scans include leap day, stop before covered days and respect SQL limits",async()=>{
 const options={closedThrough:"2026-12-14",historyDays:30,backfillFrom:"2024-01-01"};
 const coverage=async({start,end})=>{const days=daysBetween(start,end);assert.ok(days.length<=365);return days;};
 assert.deepEqual(await planScheduledHistory({...options,coverage:async w=>(await coverage(w)).filter(d=>d!=="2024-02-29")}),{start:"2024-02-29",end:"2024-02-29"});
 assert.deepEqual(await planScheduledHistory({...options,coverage}),{start:"2026-12-14",end:"2026-12-14"});
 assert.deepEqual(await planScheduledHistory({...options,coverage:async w=>w.end===options.closedThrough?coverage(w):[]}),{start:"2024-01-01",end:"2024-01-30"});
});
test("an uncertain onboarding date changes order only, retaining earlier history and recent priority",async()=>{
 const args={closedThrough:"2026-03-31",historyDays:30,backfillFrom:"2024-01-01",priorityFrom:"2025-08-03"};
 const coverage=async w=>daysBetween(w.start,w.end).filter(d=>d>=args.priorityFrom);
 assert.deepEqual(await planScheduledHistory({...args,coverage}),{start:"2024-01-01",end:"2024-01-30"});
 assert.deepEqual(await planScheduledHistory({...args,coverage:async w=>w.end===args.closedThrough?coverage(w):[]}),{start:"2025-08-03",end:"2025-09-01"});
 assert.deepEqual(await planScheduledHistory({...args,coverage:async()=>[]}),{start:"2026-03-02",end:"2026-03-31"});
});
