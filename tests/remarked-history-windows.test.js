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
