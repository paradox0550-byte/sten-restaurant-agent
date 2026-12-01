import fs from "node:fs";

const fail = (message) => {
  console.error("ChatGPT Project pack validation failed: " + message);
  process.exitCode = 1;
};
const read = (path) => {
  try { return fs.readFileSync(path, "utf8"); }
  catch (error) { fail(path + " is unavailable: " + error.message); return ""; }
};
const manifest = JSON.parse(read("package-manifest.json"));
const core = Array.from({ length: 9 }, (_, i) =>
  `providers/chatgpt/knowledge-pack/0${i + 1}-${[
    "core-rules-and-evidence",
    "restaurant-management-and-shift",
    "guest-service-and-recovery",
    "food-safety-haccp-marking",
    "iiko-stock-and-calculator-audit",
    "menu-engineering-and-kitchen-workforce",
    "finance-payroll-and-labor",
    "operational-audit-and-checklists",
    "stage-11-scope-and-validation"
  ][i]}.md`
);
const skills = [
  "01-director-daily-control.md",
  "02-opening-and-shift.md",
  "03-cash-and-reconciliation.md",
  "04-stock-and-writeoffs.md",
  "05-finance-and-pnl.md",
  "06-labor-and-discipline.md",
  "07-food-safety-and-sanitation.md",
  "08-service-and-guest-recovery.md",
  "09-menu-and-kitchen-workload.md",
  "10-marketing-strategy-and-customer-loyalty.md",
  "11-loyalty-economics-and-guest-lifecycle.md"
].map((name) => "providers/chatgpt/project-skills/" + name);
const workflow = "providers/chatgpt/CHATGPT_WORKFLOWS_RU.md";
const instructions = "providers/chatgpt/project-instructions-ru.md";
const projectSources = [...core, ...skills, workflow];
const distribution = manifest.tenant_distribution?.files ?? [];

if (projectSources.length !== 21) fail("expected exactly 21 Project Sources");
for (const path of [...projectSources, instructions, "providers/chatgpt/CHATGPT_PROJECT_INSTALL_RU.md"]) {
  if (!fs.existsSync(path)) fail("required file missing: " + path);
}
if (new Set(projectSources).size !== projectSources.length) fail("duplicate Project Source path");
for (const path of projectSources) {
  if (!distribution.includes(path)) fail("Project Source missing from tenant distribution: " + path);
  if (!manifest.files?.includes(path)) fail("Project Source missing from source manifest: " + path);
}
if (!distribution.includes(instructions)) fail("Project instructions copy missing from tenant distribution");
const instructionText = read(instructions);
if (instructionText.length > 8000) fail("Project instructions exceed the 8,000-character design budget");
for (const required of ["Нет источника — нет факта", "Отсутствует — не значит ноль", "iiko", "CHATGPT_WORKFLOWS_RU.md"]) {
  if (!instructionText.includes(required)) fail("Project instructions missing required guardrail/reference: " + required);
}
for (const path of skills) {
  const content = read(path);
  for (const required of ["## Когда применять", "## Ограничения"]) {
    if (!content.includes(required)) fail(path + " missing section: " + required);
  }
  if (content.length < 500) fail(path + " is unexpectedly short");
}
const workflowText = read(workflow);
const scenarioCount = (workflowText.match(/^## \d+\./gm) ?? []).length;
if (scenarioCount !== 14) fail("expected 14 workflow scenarios, found " + scenarioCount);
if (!workflowText.includes("Универсальная карточка проблемы")) fail("workflow library missing universal issue card");
if (!manifest.files?.includes("scripts/validate-chatgpt-project-pack.js")) fail("validator is missing from package manifest");
if (!process.exitCode) {
  console.log("ChatGPT Project pack verified: 9 knowledge files + 11 skills + 1 workflow library = 21 Sources; separate instructions " + instructionText.length + " chars; 14 scenarios.");
}
