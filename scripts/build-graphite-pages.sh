#!/usr/bin/env bash
set -euo pipefail
rm -rf _site
mkdir -p _site/{frontend,vendor,src/finance,design-system}
cp frontend/{index.html,app.js,styles.css,404.html} _site/
cp frontend/finance-input.js _site/frontend/
cp node_modules/exceljs/dist/exceljs.min.js _site/vendor/
cp node_modules/exceljs/LICENSE _site/vendor/exceljs.LICENSE
cp src/finance/{normalize,iiko-olap-profiles,investment-model,pnl}.js _site/src/finance/
cp design-system/{tokens,components,responsive}.css _site/design-system/
test -s _site/vendor/exceljs.min.js
test -s _site/frontend/finance-input.js
node --check _site/app.js
sed -i 's|__BASE_PATH__|/|g' _site/404.html
cp CNAME _site/CNAME
