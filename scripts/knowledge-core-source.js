import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";

const defaultRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const digest=value=>createHash("sha256").update(value).digest("hex");
const fail=message=>{throw Error("Knowledge core: "+message);};
const specs=[
 {kind:"process",pattern:/^docs\/STAGE_11\/PROCESS_CARDS\/\d{2}_.+\.md$/,expected:77},
 {kind:"skill",pattern:/^providers\/chatgpt\/plugin-source\/skills\/[^/]+\/SKILL\.md$/,expected:28},
 {kind:"project",pattern:/^providers\/chatgpt\/project-skills\/\d{2}-.+\.md$/,expected:11},
 {kind:"knowledge",pattern:/^providers\/chatgpt\/knowledge-pack\/\d{2}-.+\.md$/,expected:9}
];
export function buildKnowledgeCore(root=defaultRoot){
 const manifest=JSON.parse(fs.readFileSync(path.join(root,"package-manifest.json"),"utf8"));
 const files=manifest.files;
 const read=p=>fs.readFileSync(path.join(root,p),"utf8");
 const catalog=read("providers/chatgpt/plugin-source/skills/SKILLS_CATALOG.md");
 const skillTitles=new Map([...catalog.matchAll(/^\|\s*\d+\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|/gm)].map(m=>[m[1].trim(),m[2].trim()]));
 const docs=[];
 for(const {kind,pattern,expected} of specs){
  const paths=files.filter(p=>pattern.test(p)).sort();
  if(paths.length!==expected||new Set(paths).size!==expected)fail(kind+" expected "+expected+" unique source files, found "+paths.length);
  for(const p of paths){
   const raw=read(p);
   if(!raw.trim())fail("empty source "+p);
   const filename=path.basename(p,".md");
   const title=raw.match(/^#\s+(.+)$/m)?.[1]?.trim()||filename;
   const sourceId=kind==="process"?raw.match(/\*\*ID(?: процесса)?:\*\*\s*\x60([^\x60]+)\x60/)?.[1]:kind==="skill"?path.basename(path.dirname(p)):filename;
   if(!sourceId)fail("missing ID in "+p);
   if(kind==="process"&&filename.slice(3)!==sourceId)fail("process ID mismatch in "+p);
   // Stage 11 is explicitly non-approved; retain the unknown definition block.
   // Historical client examples are not needed in a shared methodology.
   const content=kind==="process"&&sourceId==="horeca.a.1-4"?raw.split(/^### Дополнительная проверка исходных материалов/m)[0].trimEnd()+"\n":raw;
   const domain=kind==="process"?(raw.match(/\*\*Доказательный домен:\*\* ([^.]+)\./)?.[1]??null):null;
   const id=kind+":"+sourceId;
   docs.push({id,kind,sourceId,title:kind==="skill"?(skillTitles.get(sourceId)||title):title,domain,sourcePath:p,sourceHash:digest(raw),contentHash:digest(content),redacted:content!==raw,
    maturity:kind==="process"?(sourceId==="horeca.a.1-4"?"blocked_unknown_definition":"C"):"reference_requires_context",
    applicability:{determination:"profile_required"},content});
  }
 }
 const taxonomyPath="knowledge/taxonomy/restaurant-management-domains.json";
 const taxonomyText=read(taxonomyPath),taxonomy=JSON.parse(taxonomyText);
 if(taxonomy.domains?.length!==36)fail("expected 36 restaurant domains");
 for(const d of taxonomy.domains){
  if(!d.id||!d.name||!d.description)fail("incomplete domain");
  const content=d.name+"\n"+d.description;
  docs.push({id:"domain:"+d.id,kind:"domain",sourceId:d.id,title:d.name,domain:d.id,sourcePath:taxonomyPath,sourceHash:digest(taxonomyText),contentHash:digest(content),redacted:false,maturity:"taxonomy_not_source_claim",applicability:{determination:"profile_required"},content});
 }
 if(new Set(docs.map(d=>d.id)).size!==docs.length)fail("duplicate record IDs");
 const counts=Object.fromEntries([...specs.map(s=>s.kind),"domain"].map(k=>[k,docs.filter(d=>d.kind===k).length]));
 const registryPath="knowledge/evidence/registry.json",registryText=read(registryPath),registry=JSON.parse(registryText);
 if(!Array.isArray(registry.records)||new Set(registry.records.map(r=>r.id)).size!==registry.records.length)fail("invalid evidence registry");
 const registryHash=digest(registryText);
 const revision=digest(JSON.stringify({records:docs.map(({id,sourceHash,contentHash,maturity})=>({id,sourceHash,contentHash,maturity})),registryHash}));
 return {schemaVersion:1,revision,counts,documents:docs,registry,registryHash};
}
export function knowledgeCoreManifest(core){
 return {schemaVersion:core.schemaVersion,revision:core.revision,counts:core.counts,records:core.documents.map(({content,applicability,...d})=>d),evidenceRegistry:{path:"knowledge/evidence/registry.json",sha256:core.registryHash,records:core.registry.records.length},methodologyApproval:false};
}
export function writeKnowledgeCore(root=defaultRoot){
 const core=buildKnowledgeCore(root);
 const out=path.join(root,"dist");
 fs.mkdirSync(out,{recursive:true});
 fs.writeFileSync(path.join(out,"knowledge-core.mjs"),"// Generated from canonical repository sources. Do not edit.\nexport default "+JSON.stringify(core)+";\n");
 fs.writeFileSync(path.join(out,"knowledge-core-manifest.json"),JSON.stringify(knowledgeCoreManifest(core),null,2)+"\n");
 console.log("Knowledge core "+core.revision.slice(0,12)+": "+JSON.stringify(core.counts));
 return core;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))writeKnowledgeCore();
