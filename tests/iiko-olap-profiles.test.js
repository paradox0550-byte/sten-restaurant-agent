import test from "node:test";
import assert from "node:assert/strict";
import { IIKO_OLAP_PROFILES, normalizeIikoOlapExport } from "../src/finance/iiko-olap-profiles.js";

test("registers five iiko OLAP import profiles", () => {
  assert.deepEqual(Object.keys(IIKO_OLAP_PROFILES), ["sales_revenue", "cost_prices", "incoming_invoices", "labor_payroll", "pnl_expenses"]);
});

test("maps sales export columns and preserves dimensions, totals and provenance", () => {
  const result = normalizeIikoOlapExport({
    profileId: "sales_revenue",
    source: { fileName: "sales.xlsx", sheetName: "Отчет", reportFilters: { department: "Зал" } },
    rows: [
      { "Дата": "2026-09-01", "Подразделение": "Ресторан", "Блюдо": "Бургер", "Сумма": "1 200,50", "Количество": "2" },
      { "Дата": "Итого", "Подразделение": "", "Блюдо": "", "Сумма": "1 200,50", "Количество": "2" }
    ]
  });
  assert.equal(result.status, "normalized");
  assert.equal(result.detailRows.length, 1);
  assert.equal(result.totalRows.length, 1);
  assert.equal(result.totalRows[0].rowType, "total");
  assert.equal(result.detailRows[0].measures.netSales.value, 1200.5);
  assert.equal(result.detailRows[0].dimensions.product, "Бургер");
  assert.equal(result.rows[0].sourceRef.reportFilters.department, "Зал");
});

test("checks invoice arithmetic without silently dropping discrepant lines", () => {
  const result = normalizeIikoOlapExport({
    profileId: "incoming_invoices",
    rows: [{ "Дата": "2026-09-01", "Поставщик": "Поставщик А", "Номенклатура": "Молоко", "Количество": "10", "Цена": "100", "Сумма": "990" }]
  });
  assert.equal(result.rows.length, 1);
  assert.ok(result.warnings.some(item => item.reason === "invoice_line_total_mismatch"));
});

test("reports missing required source columns and preserves ambiguous numeric values", () => {
  const result = normalizeIikoOlapExport({
    profileId: "cost_prices",
    rows: [{ "Номенклатура": "Кофе", "Цена": "1,234" }]
  });
  assert.equal(result.status, "profile_incomplete");
  assert.ok(result.missingRequiredColumns.includes("purchasePrice"));
  assert.equal(result.rows[0].measures.purchasePrice.status, "ambiguous");
});

test("keeps plan and actual as separate measures in P&L profile", () => {
  const result = normalizeIikoOlapExport({
    profileId: "pnl_expenses",
    rows: [{ "Период": "2026-09", "Статья": "Аренда", "План": "100", "Факт": "120" }]
  });
  assert.equal(result.rows[0].measures.plan.value, 100);
  assert.equal(result.rows[0].measures.actual.value, 120);
});
