import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {buildKnowledgeCore,knowledgeCoreManifest} from "./knowledge-core-source.js";
import {createHash} from "node:crypto";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "providers/chatgpt/plugin-source");
const dist = path.join(root, "dist");
const packageDir = path.join(dist, "chatgpt-plugin");
const archive = path.join(dist, "dumich-ai-chatgpt-plugin.tar.gz");

function fail(message) {
  console.error("ChatGPT plugin build failed: " + message);
  process.exit(1);
}

for (const required of ["plugin.json", ".codex-plugin/plugin.json", "README.md", "skills/SKILLS_CATALOG.md"]) {
  if (!fs.existsSync(path.join(source, required))) fail("missing required source file: " + required);
}

const manifest = JSON.parse(fs.readFileSync(path.join(source, "plugin.json"), "utf8"));
if (manifest.skills !== "./skills") fail('plugin.json must point to "./skills"');

const skillRoot = path.join(source, "skills");
const skillFiles = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.isFile() && entry.name === "SKILL.md" && !full.includes(path.sep + "references" + path.sep)) skillFiles.push(full);
  }
}
walk(skillRoot);
const coreSkillFiles = skillFiles;
if (coreSkillFiles.length !== 28) fail("expected 28 core skill files, found " + coreSkillFiles.length);

const catalog = fs.readFileSync(path.join(skillRoot, "SKILLS_CATALOG.md"), "utf8");
if (!catalog.includes("28 навыков")) fail("skills catalog must declare the verified count of 28 skills");
for (const file of skillFiles) {
  const content = fs.readFileSync(file, "utf8");
  if (!content.trim()) fail("empty skill file: " + path.relative(source, file));
}

fs.rmSync(packageDir, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });
fs.cpSync(source, packageDir, { recursive: true });
// Remove the legacy internal skill folder from the assembled package; its active replacement is DUMICH AI.
fs.rmSync(path.join(packageDir, "skills/sten-core-knowledge"), { recursive: true, force: true });
// Assemble the plugin's reference bundle from the canonical provider knowledge sources.
const referenceOutput = path.join(packageDir, "skills/dumrauf-core-knowledge/references");
fs.mkdirSync(referenceOutput, { recursive: true });
const knowledgeNames = [
  "01-core-rules-and-evidence.md",
  "02-restaurant-management-and-shift.md",
  "03-guest-service-and-recovery.md",
  "04-food-safety-haccp-marking.md",
  "05-iiko-stock-and-calculator-audit.md",
  "06-menu-engineering-and-kitchen-workforce.md",
  "07-finance-payroll-and-labor.md",
  "08-operational-audit-and-checklists.md",
  "09-stage-11-scope-and-validation.md"
];
for (const name of knowledgeNames) {
  const canonical = path.join(root, "providers/chatgpt/knowledge-pack", name);
  if (!fs.existsSync(canonical)) fail("missing canonical knowledge source: " + name);
  fs.copyFileSync(canonical, path.join(referenceOutput, name));
}
const extraReferences = [
  ["providers/chatgpt/knowledge-pack/README.md", "knowledge-pack-README.md"],
  ["providers/chatgpt/knowledge-pack/CALCULATION_TEST_CASES.csv", "calculation-test-cases.csv"],
  ["providers/chatgpt/knowledge-pack/DUMRAUF_STAGE11_MASTER_AUDIT_REGISTER.md", "stage-11-master-audit-register.md"],
  ["providers/chatgpt/knowledge-pack/EVIDENCE_REGISTER.csv", "evidence-register.csv"],
  ["providers/chatgpt/knowledge-pack/KNOWLEDGE_MATURITY_REGISTER.csv", "knowledge-maturity-register.csv"],
  ["providers/chatgpt/knowledge-pack/manifest.json", "knowledge-pack-manifest.json"],
  ["providers/chatgpt/knowledge-pack/EVIDENCE_BASE_1.0_README.md", "evidence-base-1.0-readme.md"],
  ["providers/chatgpt/knowledge-pack/EVIDENCE_BASE_1.0_SOURCE_CATALOG.csv", "evidence-base-1.0-source-catalog.csv"],
  ["providers/chatgpt/knowledge-pack/EVIDENCE_BASE_1.0_DOMAIN_MAP.md", "evidence-base-1.0-domain-map.md"],
  ["providers/chatgpt/knowledge-pack/EVIDENCE_BASE_1.0_REVIEW_PROTOCOL.md", "evidence-base-1.0-review-protocol.md"],
  ["providers/chatgpt/knowledge-pack/EVIDENCE_CLAIM_REGISTER.csv", "evidence-claim-register.csv"],
  ["providers/chatgpt/project-instructions-ru.md", "project-instructions-ru.md"],
  ["docs/STAGE_11/GITHUB_COVERAGE_MAP.md", "github-coverage-map.md"]
];
for (const [relativeSource, outputName] of extraReferences) {
  const canonical = path.join(root, relativeSource);
  if (!fs.existsSync(canonical)) fail("missing canonical adapter reference: " + relativeSource);
  fs.copyFileSync(canonical, path.join(referenceOutput, outputName));
}
// Assemble the full expert coverage from the same canonical source as ALEX.
const core=buildKnowledgeCore(root);
const refRelative="skills/dumrauf-core-knowledge/references/";
const manifestCore=knowledgeCoreManifest(core);
const safeOutput=(relative,content)=>{
 const target=path.resolve(packageDir,relative);
 if(!target.startsWith(packageDir+path.sep))fail("invalid knowledge destination");
 fs.mkdirSync(path.dirname(target),{recursive:true});
 fs.writeFileSync(target,content);
};
const canonicalCopy=(relative,destination)=>safeOutput(destination,fs.readFileSync(path.join(root,relative),"utf8"));
for(const record of manifestCore.records){
 const doc=core.documents.find(d=>d.id===record.id);
 const basename=path.basename(doc.sourcePath);
 let relative;
 if(doc.kind==="skill")relative=doc.sourcePath.replace("providers/chatgpt/plugin-source/","");
 else if(doc.kind==="knowledge")relative=refRelative+basename;
 else if(doc.kind==="process")relative=refRelative+"STAGE_11/PROCESS_CARDS/"+basename;
 else if(doc.kind==="project")relative=refRelative+"project-skills/"+basename;
 else if(doc.kind==="domain")relative=refRelative+"restaurant-management-domains.json";
 if(!relative)fail("unknown knowledge kind");
 if(doc.kind==="process"||doc.kind==="project")safeOutput(relative,doc.content);
 else if(doc.kind==="domain")canonicalCopy(doc.sourcePath,relative);
 record.pluginPath=relative;
 const assembled=fs.readFileSync(path.join(packageDir,relative),"utf8");
 if(doc.kind!=="domain"&&createHash("sha256").update(assembled).digest("hex")!==doc.contentHash)fail("assembled content mismatch: "+record.id);
 if(doc.kind==="domain"&&createHash("sha256").update(assembled).digest("hex")!==doc.sourceHash)fail("taxonomy hash mismatch");
}
// Omit the historic client-specific context of the unresolved MBP entry from the shared archive.
const stageRegister=fs.readFileSync(path.join(root,"docs/STAGE_11/MASTER_REGISTER_77.md"),"utf8").replace(/^В исходных материалах обнаружены только косвенные упоминания:.*$/gm,"В исходных материалах есть только косвенные упоминания. Они не подтверждают определение МБП. Карточка 04 остаётся заблокированной до получения исходного отчёта, шаблона или подтверждения владельца процесса.");
safeOutput(refRelative+"STAGE_11/MASTER_REGISTER_77.md",stageRegister);
canonicalCopy("docs/STAGE_11/FINAL_ARCHITECTURE_AND_QUALITY_GATE_RU.md",refRelative+"STAGE_11/FINAL_ARCHITECTURE_AND_QUALITY_GATE_RU.md");
canonicalCopy("docs/STAGE_11_77_INDIVIDUAL_EVIDENCE_CARDS_RU.md",refRelative+"STAGE_11/STAGE_11_77_INDIVIDUAL_EVIDENCE_CARDS_RU.md");
canonicalCopy("knowledge/evidence/registry.json",refRelative+"evidence-registry.json");
safeOutput(refRelative+"knowledge-core-manifest.json",JSON.stringify(manifestCore,null,2)+"\n");
console.log("Shared knowledge revision "+core.revision+"; "+JSON.stringify(core.counts));
let revision = process.env.GITHUB_SHA || "unknown";
if (revision === "unknown") {
  try { revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(); }
  catch { /* local source archive may not be inside a Git checkout */ }
}
fs.writeFileSync(path.join(packageDir, "SOURCE_REVISION.txt"), "Repository: paradox0550-byte/sten-restaurant-agent\nRevision: " + revision + "\n", "utf8");
fs.rmSync(archive, { force: true });
execFileSync("tar", ["-czf", archive, "-C", packageDir, "."], { stdio: "inherit" });
if (!fs.existsSync(archive) || fs.statSync(archive).size === 0) fail("archive was not created");
console.log("Built " + path.relative(root, archive) + " from " + revision + "; " + coreSkillFiles.length + " core skills validated.");