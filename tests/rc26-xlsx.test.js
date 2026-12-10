import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import {guardXlsx,readFinanceFile} from "../frontend/finance-input.js";
test("generated workbook round trip and truncated archive rejection",async()=>{
 const w=new ExcelJS.Workbook();w.addWorksheet("Data").addRows([["name","value"],["food",27]]);
 const bytes=Uint8Array.from(await w.xlsx.writeBuffer());
 const file={name:"test.xlsx",size:bytes.length,arrayBuffer:async()=>bytes.buffer};
 assert.deepEqual(await readFinanceFile(file,{ExcelJS}),[{name:"food",value:27}]);
 await assert.rejects(guardXlsx(bytes.slice(0,-10).buffer));
 const bad=bytes.slice();bad[0]=0;await assert.rejects(guardXlsx(bad.buffer));
 const forged=bytes.slice(),v=new DataView(forged.buffer);const e=forged.length-22,p=v.getUint32(e+16,true),o=v.getUint32(p+42,true);
 v.setUint32(p+24,16000001,true);v.setUint32(o+22,16000001,true);
 await assert.rejects(guardXlsx(forged.buffer));
});
