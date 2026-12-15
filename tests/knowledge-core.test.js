import test from "node:test";
import assert from "node:assert/strict";
import {buildKnowledgeCore,knowledgeCoreManifest} from "../scripts/knowledge-core-source.js";
import {selectKnowledge,knowledgeSummary} from "../src/retrieval/knowledge-core.js";
const core=buildKnowledgeCore();
test("canonical knowledge is complete, unique and reproducible",()=>{
 assert.deepEqual(core.counts,{process:77,skill:28,project:11,knowledge:9,domain:36});
 assert.equal(core.documents.length,161);
 assert.equal(core.revision,buildKnowledgeCore().revision);
 assert.equal(new Set(core.documents.map(d=>d.id)).size,161);
 assert.equal(knowledgeCoreManifest(core).methodologyApproval,false);
 assert.equal(knowledgeCoreManifest(core).records.some(r=>Object.hasOwn(r,"content")),false);
});
test("all exact routes reach their canonical record; maturity is never promoted",()=>{
 for(const d of core.documents){
  const r=selectKnowledge(core,d.id);
  assert.equal(r.sources[0]?.id,d.id,d.id);
  assert.equal(r.sources[0].maturity,d.maturity);
  assert.ok(r.context.length<=11000);
 }
 const blocked=core.documents.find(d=>d.sourceId==="horeca.a.1-4");
 assert.equal(blocked.maturity,"blocked_unknown_definition");
 assert.ok(!blocked.content.includes("Дополнительная проверка исходных материалов"));
 assert.equal(core.documents.filter(d=>d.kind==="process"&&d.maturity==="C").length,76);
});
test("natural restaurant requests retrieve multiple layers without exposing full corpus",()=>{
 for(const q of ["Контроль себестоимости Food Cost","Маркетинговая стратегия RFM повторные визиты","Подбор персонала","Пожарная безопасность","Сверка финансовых отчётов"]){
  const r=selectKnowledge(core,q);
  assert.equal(r.status,"ok");
  assert.ok(r.sources.length>1);
  assert.ok(r.sources.some(d=>d.kind==="skill"));
  assert.ok(r.sources.some(d=>d.kind==="process"));
  assert.ok(!Object.hasOwn(knowledgeSummary(r),"context"));
 }
 assert.equal(selectKnowledge(null,"Food Cost").status,"unavailable");
 assert.equal(selectKnowledge(core,"").status,"unavailable");
});
