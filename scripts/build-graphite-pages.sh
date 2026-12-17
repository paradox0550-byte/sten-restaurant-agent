#!/usr/bin/env bash
set -euo pipefail
rm -rf _site
mkdir -p _site/{frontend,vendor,src/finance,src/integrations/loyalty,design-system}
cp frontend/{index.html,app.js,styles.css,task-boards.css,graphite-v2.css,404.html} _site/
cp frontend/{finance-input,finance-periods,finance-periods-ui,management-overview,guest-analytics,premium-bonus-import,business-ui,business-workspaces,marketing-ui,product-identity}.js _site/frontend/
cp node_modules/exceljs/dist/exceljs.min.js _site/vendor/
cp node_modules/exceljs/LICENSE _site/vendor/exceljs.LICENSE
cp src/integrations/loyalty/{historical-analytics,marketing-planner}.js _site/src/integrations/loyalty/
cp src/finance/{normalize,iiko-olap-profiles,investment-model,pnl}.js _site/src/finance/
cp design-system/{tokens,components,responsive}.css _site/design-system/
test -s _site/task-boards.css
test -s _site/graphite-v2.css
test -s _site/vendor/exceljs.min.js
test -s _site/frontend/finance-input.js
node --check _site/app.js
# All static local ES module imports must exist in the deployed directory.
node --input-type=module <<'NODE'
import fs from 'node:fs';
import path from 'node:path';
const root=path.resolve('_site'),seen=new Set();
function check(file){
 if(seen.has(file))return;seen.add(file);
 const content=fs.readFileSync(file,'utf8');
 for(const m of content.matchAll(/(?:^|\n)\s*(?:import|export)\s+[^\n]*?\bfrom\s*["'](\.[^"']+)["']/g)){
  const target=path.resolve(path.dirname(file),m[1]);
  if(!target.startsWith(root+path.sep)||!fs.existsSync(target)||!fs.statSync(target).isFile())throw Error('Missing local module: '+m[1]);
  check(target);
 }
}
check(path.join(root,'app.js'));
const {execFileSync}=await import('node:child_process');
const revision=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
for(const file of seen){
 const source=fs.readFileSync(file,'utf8');
 fs.writeFileSync(file,source.replace(/((?:^|\n)\s*(?:import|export)\s+[^\n]*?\bfrom\s*["']\.[^"']+\.js)(["'])/g,(_,url,quote)=>url+'?v='+revision+quote));
}
NODE
for module in _site/frontend/*.js; do node --check "$module"; done
sed -i 's|__BASE_PATH__|/|g' _site/404.html
cp CNAME _site/CNAME
node --input-type=module <<'NODE'
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const sha = execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const {version} = JSON.parse(fs.readFileSync('package.json','utf8'));
const {PRODUCT}=await import('./frontend/product-identity.js');
if(!fs.readFileSync('_site/index.html','utf8').includes('<title>'+PRODUCT.workspace+' —'))throw Error('Incorrect workspace display name');
let html = fs.readFileSync('_site/index.html','utf8');
const auth = html.match(/neonAuthBaseUrl:\s*"([^"]+)"/)?.[1];
const api = html.match(/apiBaseUrl:\s*"([^"]+)"/)?.[1];
if (!/^[a-f0-9]{40}$/.test(sha) || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version) || !auth || !api) throw Error('Invalid build identity');
const marker = '<div id="build-identity" style="display:none">Версия '+version+' · '+sha.slice(0,12)+'</div>';
html = html.replace('src="/vendor/exceljs.min.js"','src="/vendor/exceljs.min.js?v='+sha+'"').replace(/(href="\.\/[^"\s]+\.css)"/g, (_,url)=>url+'?v='+sha+'"').replace('</body>',marker+'</body>').replace('src="./app.js"','src="./app.js?v='+sha+'"').replace('</head>','<meta name="dumich-build" content="'+sha+'"></head>');
fs.writeFileSync('_site/index.html',html);
// Pages serves a static shell per known route, including task links with fragments.
// Use the existing navigation registry and the same versioned JS/CSS everywhere.
const routes=[...fs.readFileSync('_site/app.js','utf8').matchAll(/"path"\s*:\s*"\/([a-z-]+)"/g)].map(m=>m[1]);
if(!['home','alex','tasks','integrations','settings'].every(r=>routes.includes(r)))throw Error('Missing Graphite route');
const shell=html.replace(/((?:href|src)=")\.\//g,'$1/');
for(const route of new Set(routes)){
 fs.mkdirSync('_site/'+route,{recursive:true});
 fs.writeFileSync('_site/'+route+'/index.html',shell);
}
fs.writeFileSync('_site/version.json',JSON.stringify({version,sha,product:PRODUCT.workspace,brand:PRODUCT.brand,neonAuthBaseUrl:auth,apiBaseUrl:api},null,2)+'\n');
NODE
