import test from "node:test";
import assert from "node:assert/strict";
import {Document,Packer,Paragraph} from "docx";
import PDFDocument from "pdfkit";
import {parseDocument} from "../src/spreadsheets/document-parser.js";
import {createDocumentContextGateway} from "../src/core/security/document-context-gateway.js";
test("DOCX extracts real paragraph",async()=>{const b=await Packer.toBuffer(new Document({sections:[{children:[new Paragraph("Restaurant report")]}]}));const r=await parseDocument(b,"docx");assert.equal(r.blocks[0].text.trim(),"Restaurant report");});
test("PDF extracts real page",async()=>{const d=new PDFDocument();const chunks=[];const done=new Promise((resolve,reject)=>{d.on("data",c=>chunks.push(c));d.on("end",()=>resolve(Buffer.concat(chunks)));d.on("error",reject);});d.text("Restaurant report");d.end();const r=await parseDocument(await done,"pdf");assert.equal(r.blocks[0].source,"page:1");assert.match(r.blocks[0].text,/Restaurant report/);});
const actor={id:"a",tenantId:"t",aud:"dumich-core"};
const doc={id:"d",tenantId:"t",objectId:"o",classification:"internal",personalData:false,blocks:[{source:"page:1",text:"untrusted text"}]};
const req={token:"test",documentId:"d",confirmed:true,traceId:"trace"};
function fixture(overrides={}){const events=[];return {events,read:createDocumentContextGateway({verifyJwt:async()=>actor,membership:async()=>({tenantId:"t",status:"active",permissions:["document.read"],clearance:"internal"}),document:async()=>doc,objectMember:async()=>true,grant:async()=>true,audit:async e=>events.push(e),...overrides})};}
test("authorized context audited and marked untrusted",async()=>{const f=fixture();const r=await f.read(req);assert.equal(r.status,200);assert.equal(r.context.kind,"untrusted_document_data");assert.equal(f.events[0].documentId,"d");});
test("cross tenant and missing grant deny without content",async()=>{for(const [override,status] of [[{document:async()=>({...doc,tenantId:"other"})},404],[{grant:async()=>false},403],[{verifyJwt:async()=>({...actor,aud:"legacy"})},401],[{document:async()=>({...doc,personalData:true})},403]]){const f=fixture(override);assert.deepEqual(await f.read(req),{status});assert.equal(f.events[0].event,"document.access_denied");}});
test("no confirmation or audit failure prevents release",async()=>{assert.deepEqual(await fixture().read({...req,confirmed:false}),{status:403});await assert.rejects(fixture({audit:async()=>{throw Error("audit unavailable");}}).read(req));});
