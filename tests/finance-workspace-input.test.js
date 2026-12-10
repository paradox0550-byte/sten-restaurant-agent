import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import {parseCsv,matrixToRows,readFinanceFile,financeContext} from "../frontend/finance-input.js";
test("CSV BOM, quoted delimiters and explicit zero",()=>assert.deepEqual(parseCsv('\uFEFFcategory;amount\r\n"food;bar";0\r\n'),[{category:"food;bar",amount:"0"}]));
test("CSV rejects malformed or duplicate headers",()=>{assert.throws(()=>parseCsv('a;a\n1;2'));assert.throws(()=>parseCsv('a;b\n"1;2'));assert.throws(()=>matrixToRows([["__proto__"],[1]]));});
test("XLSX reads selected sheet without coercing missing to zero",async()=>{const w=new ExcelJS.Workbook();w.addWorksheet("unused");const s=w.addWorksheet("data");s.addRow(["category","amount"]);s.addRow(["revenue",0]);s.addRow(["labor",null]);const b=await w.xlsx.writeBuffer();const rows=await readFinanceFile({name:"test.xlsx",size:b.length,arrayBuffer:async()=>b},{sheet:2,ExcelJS});assert.deepEqual(rows,[{category:"revenue",amount:0},{category:"labor",amount:null}]);});
test("ALEX context excludes raw rows and retains missing",()=>{const draft=financeContext("actual_pnl",{status:"calculated_with_gaps",metrics:{revenue:{value:0,status:"calculated"},ebitda:{value:null,status:"unavailable"}},missingData:["labor"],rows:[{secret:"DO_NOT_SHARE"}]});assert.ok(!draft.includes("DO_NOT_SHARE"));assert.ok(draft.includes('"value": null'));assert.ok(draft.includes('"value": 0'));});

import {mapIikoActual} from "../frontend/finance-input.js";
const context={scope:"TED",period:"2026-12",currency:"RUB",taxBasis:"net"};
const row=(article,value)=>({dimensions:{article,period:"2026-12",department:"TED",scenario:"actual"},measures:{actual:{status:"parsed",value}}});
const report={profile:{id:"pnl_expenses"},status:"normalized",detailRows:[row("Sales",100),row("Labor",30),row("Labor",0)],totalRows:[row("Sales",100)]};
test("iiko mapping sums details only, converts signs explicitly",()=>assert.deepEqual(mapIikoActual(report,{Sales:"revenue",Labor:"labor"},context,"expense_positive"),{revenue:100,labor:-30}));
test("iiko mapping rejects unmapped and cross-period data",()=>{assert.throws(()=>mapIikoActual(report,{Sales:"revenue"},context,"expense_positive"));assert.throws(()=>mapIikoActual(report,{Sales:"revenue",Labor:"labor"},{...context,period:"2026-11"},"expense_positive"));});
