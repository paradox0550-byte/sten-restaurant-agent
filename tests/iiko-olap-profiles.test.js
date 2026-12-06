import test from "node:test";
import assert from "node:assert/strict";
import { IIKO_OLAP_PROFILES, normalizeIikoOlapExport } from "../src/finance/iiko-olap-profiles.js";

test("registers five iiko OLAP import profiles", () => {
  assert.deepEqual(Object.keys(IIKO_OLAP_PROFILES), ["sales_revenue", "cost_prices", "incoming_invoices", "labor_payroll", "pnl_expenses"]);
});

test("maps the actual iiko bar special report as sales with food-cost measures", () => {
  const result = normalizeIikoOlapExport({
    profileId: "sales_revenue",
    source: { fileName: "bar.xlsx", sheetName: "Специальный отчет по бару", reportPeriod: "01.09.2025–30.09.2025", restaurantName: "Ресторан Черная Лисичка" },
    rows: [
      { "Со склада": "Бар", "Группа блюда": "Бар доставка", "Блюдо": "Д Апероль спритц ба", "Количество блюд": 1, "Средняя сумма заказа, р.": 800, "Сумма со скидкой, р.": 800, "Себестоимость единицы, р.": 236.7, "Себестоимость, р.": 236.7, "Себестоимость(%)": 0.2959, "Наценка(%)": 2.3798 },
      { "Со склада": null, "Группа блюда": "Бар доставка всего", "Блюдо": null, "Количество блюд": 5, "Средняя сумма заказа, р.": 1850, "Сумма со скидкой, р.": 3700, "Себестоимость единицы, р.": 141.92, "Себестоимость, р.": 709.58, "Себестоимость(%)": 0.1918, "Наценка(%)": 4.2144 },
      { "Со склада": "Бар всего", "Количество блюд": 2389.75, "Сумма со скидкой, р.": 1083536.42, "Себестоимость, р.": 206942.315 }
    ]
  });
  assert.equal(result.status, "normalized");
  assert.equal(result.detailRows.length, 1);
  assert.equal(result.totalRows.length, 2);
  assert.equal(result.detailRows[0].measures.netSales.value, 800);
  assert.equal(result.detailRows[0].measures.totalCost.value, 236.7);
  assert.equal(result.detailRows[0].measures.costPercent.value, 0.2959);
  assert.equal(result.rows[0].sourceRef.restaurantName, "Ресторан Черная Лисичка");
});

test("maps actual purchase-price report and carries down grouped product identity", () => {
  const result = normalizeIikoOlapExport({
    profileId: "cost_prices",
    source: { fileName: "purchase-prices.xlsx", sheetName: "Отчет о закупочных ценах", reportPeriod: "01.09.2025–30.09.2025" },
    rows: [
      { "Товар": "Авокадо", "Артикул": "00123", "Дата и время": "2025-09-01 09:00", "Поставщик": "ИП Минасян А А", "Номер документа": "1209", "Цена с НДС, р.": 550, "Фасовка": "кг", "Цена за ед. с НДС, р.": 550, "Цена по прайс-листу, р.": 677.46, "Отклонение цены, р.": -127.46, "Отклонение цены, %": -0.19, "Сумма, р.": 440, "Количество": 0.8 },
      { "Дата и время": "2025-09-05 09:00", "Поставщик": "ИП Минасян А А", "Номер документа": "1217", "Цена с НДС, р.": 550, "Фасовка": "кг", "Цена за ед. с НДС, р.": 550, "Цена по прайс-листу, р.": 677.46, "Отклонение цены, р.": -127.46, "Отклонение цены, %": -0.19, "Сумма, р.": 495, "Количество": 0.9 },
      { "Артикул": "00123 Авокадо Всего", "Сумма, р.": 935, "Количество": 1.7 }
    ]
  });
  assert.equal(result.status, "normalized");
  assert.equal(result.detailRows.length, 2);
  assert.equal(result.totalRows.length, 1);
  assert.equal(result.detailRows[1].dimensions.product, "Авокадо");
  assert.equal(result.detailRows[1].dimensions.sku, "00123");
  assert.equal(result.detailRows[0].measures.purchasePrice.value, 550);
  assert.equal(result.detailRows[0].measures.priceList.value, 677.46);
});

test("maps actual incoming-invoice register without inventing line-item quantities", () => {
  const result = normalizeIikoOlapExport({
    profileId: "incoming_invoices",
    source: { fileName: "incoming.xlsx", sheetName: "Приходные накладные", reportPeriod: "01.09.2025–30.09.2025" },
    rows: [
      { "Тип накладной": "Приходная", "Тип": "Р", "Дата": "30.09.2025 9:00", "Поставщик/Покупатель": "ООО АС Групп", "№  документа": "1279", "Доп. информация": "Ткемали, Крупа гречневая", "Сумма, р.": 14074, "Проведена": "Да", "Концепция": "Без концепции", "Склад": "Кухня", "Сумма НДС, р.": 0, "Сумма без НДС, р.": 14074, "Входящий номер": "92", "Расхождения с прайс-листом": "Нет расхождений", "Расхождения по количеству": "Нет расхождений" },
      { "№  документа": 86, "Сумма, р.": 778822.66, "Сумма без НДС, р.": 778822.66 }
    ]
  });
  assert.equal(result.status, "normalized");
  assert.equal(result.detailRows.length, 1);
  assert.equal(result.totalRows.length, 1);
  assert.equal(result.detailRows[0].dimensions.documentNumber, "1279");
  assert.equal(result.detailRows[0].dimensions.warehouse, "Кухня");
  assert.equal(result.detailRows[0].measures.documentTotal.value, 14074);
  assert.equal(result.detailRows[0].dimensions.additionalInfo, "Ткемали, Крупа гречневая");
  assert.equal(result.detailRows[0].measures.quantity, undefined);
});

test("keeps plan and actual as separate measures in P&L profile", () => {
  const result = normalizeIikoOlapExport({
    profileId: "pnl_expenses",
    rows: [{ "Период": "2026-09", "Статья": "Аренда", "План": "100", "Факт": "120" }]
  });
  assert.equal(result.rows[0].measures.plan.value, 100);
  assert.equal(result.rows[0].measures.actual.value, 120);
});
