import test from "node:test";
import assert from "node:assert/strict";
import { normalizeFinanceCategory, normalizeFinanceDataset, parseFinanceAmount } from "../src/finance/normalize.js";
import { calculateRestaurantPnl } from "../src/finance/pnl.js";

const defaults = { currency: "RUB", scope: "restaurant-1", period: "2026-10", taxBasis: "accrual" };
const source = { provider: "iiko_olap", fileName: "pnl-october.xlsx", sheetName: "Лист1", sourceId: "file-77", importedAt: "2026-11-01T10:00:00+03:00" };

test("parses numeric values and unambiguous locale formats", () => {
  assert.deepEqual(parseFinanceAmount(123.45), { status: "parsed", value: 123.45 });
  assert.equal(parseFinanceAmount("1 234,56").value, 1234.56);
  assert.equal(parseFinanceAmount("1.234,56").value, 1234.56);
  assert.equal(parseFinanceAmount("(250,50)").value, -250.5);
  assert.equal(parseFinanceAmount("1,234").status, "ambiguous");
  assert.equal(parseFinanceAmount("1,234", { decimalSeparator: ",", groupSeparator: "." }).value, 1.234);
  assert.equal(parseFinanceAmount("1.234", { decimalSeparator: ",", groupSeparator: "." }).value, 1234);
});

test("normalizes Russian finance article aliases without changing signs by default", () => {
  assert.equal(normalizeFinanceCategory("ФОТ"), "labor");
  const result = normalizeFinanceDataset({
    rows: [{ id: "r1", article: "Выручка", amount: "1 000,00" }, { id: "r2", article: "Себестоимость", amount: "300,00" }],
    defaults, source
  });
  assert.equal(result.status, "normalized");
  assert.equal(result.lines[0].amount, 1000);
  assert.equal(result.lines[1].amount, 300);
  assert.equal(result.lines[0].sourceRef.sheetName, "Лист1");
  assert.equal(result.lines[0].sourceRef.rowNumber, 1);
});

test("applies explicit P&L sign convention and preserves raw source amount", () => {
  const result = normalizeFinanceDataset({
    rows: [{ id: "1", article: "Выручка", amount: "-1000" }, { id: "2", article: "ФОТ", amount: "250" }],
    defaults, source, signConvention: "revenue_positive_expenses_negative"
  });
  assert.equal(result.lines[0].amount, 1000);
  assert.equal(result.lines[1].amount, -250);
  assert.equal(result.lines[1].rawAmount, 250);
});

test("rejects unknown categories, missing context, invalid amounts and duplicate source ids", () => {
  const result = normalizeFinanceDataset({
    rows: [
      { id: "1", article: "Неизвестная статья", amount: "100" },
      { id: "2", article: "ФОТ", amount: "1,234" },
      { id: "3", article: "Выручка", amount: "200" },
      { id: "3", article: "Выручка", amount: "300" }
    ],
    defaults, source
  });
  assert.equal(result.status, "normalized_with_rejections");
  assert.equal(result.lines.length, 1);
  assert.equal(result.rejected.length, 3);
  assert.ok(result.rejected[0].errors.some(x => x.reason === "unmapped_or_missing_category"));
  assert.ok(result.rejected[1].errors.some(x => x.reason === "separator_could_be_decimal_or_grouping"));
});

test("requires explicit currency, scope, period and tax basis", () => {
  const result = normalizeFinanceDataset({
    rows: [{ id: "1", category: "revenue", amount: 100 }],
    defaults: { currency: "RUB", scope: "r1", period: "2026-10" }, source
  });
  assert.equal(result.rejected.length, 1);
  assert.ok(result.rejected[0].errors.some(x => x.field === "taxBasis"));
});

test("allows explicit field mapping for OLAP and spreadsheet column headers", () => {
  const result = normalizeFinanceDataset({
    rows: [{ "Номенклатурная группа": "Выручка", "Сумма, руб.": "1500,25", "Код строки": "line-1" }],
    fields: { article: "Номенклатурная группа", amount: "Сумма, руб.", id: "Код строки" },
    defaults, source
  });
  assert.equal(result.lines[0].amount, 1500.25);
  assert.equal(result.lines[0].category, "revenue");
});


test("normalized rows feed the existing P&L calculator without field translation", () => {
  const result = normalizeFinanceDataset({
    rows: [
      { id: "rev", article: "Выручка", amount: "1 000,00" },
      { id: "disc", article: "Скидки", amount: "50,00" },
      { id: "cogs", article: "Себестоимость", amount: "300,00" },
      { id: "food-rev", article: "Выручка кухни", amount: "700,00" },
      { id: "food-cogs", article: "Себестоимость кухни", amount: "210,00" },
      { id: "labor", article: "ФОТ", amount: "200,00" },
      { id: "ot", article: "Переработки", amount: "10,00" },
      { id: "opex", article: "Операционные расходы", amount: "100,00" },
      { id: "dep", article: "Амортизация", amount: "20,00" },
      { id: "interest", article: "Проценты", amount: "5,00" },
      { id: "tax", article: "Налоги", amount: "15,00" }
    ],
    defaults, source, signConvention: "revenue_positive_expenses_negative"
  });
  assert.equal(result.status, "normalized");
  const pnl = calculateRestaurantPnl({
    ...defaults, lines: result.lines
  });
  assert.equal(pnl.status, "calculated");
  assert.equal(pnl.metrics.netRevenue.value, 950);
  assert.equal(pnl.metrics.grossProfit.value, 650);
  assert.equal(pnl.metrics.ebitda.value, 340);
  assert.equal(pnl.metrics.netProfit.value, 300);
});


test("P&L rejects mixed scope, period, currency or tax basis and duplicate line ids", () => {
  const valid = { id: "same", category: "revenue", amount: 100, ...defaults };
  const mixed = calculateRestaurantPnl({
    ...defaults,
    lines: [valid, { ...valid, id: "other", scope: "another-restaurant" }]
  });
  assert.equal(mixed.status, "invalid");
  assert.ok(mixed.errors.some(x => x.code === "line_context_mismatch"));

  const duplicate = calculateRestaurantPnl({
    ...defaults,
    lines: [valid, { ...valid, category: "opex", amount: -10 }]
  });
  assert.equal(duplicate.status, "invalid");
  assert.ok(duplicate.errors.some(x => x.code === "duplicate_line_id"));
});


test("P&L exposes EBIT, profit before tax and margins and rejects sign-convention violations", () => {
  const valid = calculateRestaurantPnl({
    ...defaults,
    lines: [
      { id: "r", category: "revenue", amount: 1000 },
      { id: "d", category: "discounts_refunds", amount: -50 },
      { id: "c", category: "cogs", amount: -300 },
      { id: "l", category: "labor", amount: -200 },
      { id: "ot", category: "overtime", amount: -10 },
      { id: "o", category: "opex", amount: -100 },
      { id: "dep", category: "depreciation", amount: -20 },
      { id: "i", category: "interest", amount: -5 },
      { id: "t", category: "tax", amount: -15 }
    ]
  });
  assert.equal(valid.status, "calculated_with_gaps");
  assert.equal(valid.metrics.ebit.value, 320);
  assert.equal(valid.metrics.profitBeforeTax.value, 315);
  assert.equal(valid.metrics.netProfit.value, 300);
  assert.equal(valid.metrics.netProfitMargin.value, 31.57894736842105);

  const invalid = calculateRestaurantPnl({
    ...defaults,
    lines: [{ id: "bad-cost", category: "cogs", amount: 300 }]
  });
  assert.equal(invalid.status, "invalid");
  assert.ok(invalid.errors.some(x => x.code === "expense_must_be_non_positive"));
});


test("P&L rejects unsupported category, currency and period formats", () => {
  const result = calculateRestaurantPnl({
    ...defaults,
    currency: "RUBLES",
    period: "October 2026",
    lines: [{ id: "x", category: "miscellaneous", amount: 10 }]
  });
  assert.equal(result.status, "invalid");
  assert.ok(result.errors.some(x => x.code === "unknown_pnl_category"));
  assert.ok(result.errors.some(x => x.code === "iso_4217_currency_required"));
  assert.ok(result.errors.some(x => x.code === "supported_period_format_required"));
});
