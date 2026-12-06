import { parseFinanceAmount } from "./normalize.js";

const field = (key, aliases, { required = false, kind = "dimension" } = {}) => ({
  key, aliases, required, kind
});

export const IIKO_OLAP_PROFILES = Object.freeze({
  sales_revenue: {
    id: "sales_revenue",
    title: "Выручка и продажи",
    sourceType: "iiko_olap_sales",
    dimensions: [
      field("period", ["Дата", "Дата и время", "Период", "Date", "Period"]),
      field("department", ["Подразделение", "Торговое предприятие", "Место продаж", "Со склада", "Department"]),
      field("paymentType", ["Тип оплаты", "Способ оплаты", "Payment type"]),
      field("orderId", ["Номер заказа", "Заказ", "Номер чека", "Order", "Order ID"]),
      field("product", ["Блюдо", "Номенклатура", "Продукт", "Товар", "Product", "Dish"], { required: true }),
      field("category", ["Категория", "Группа", "Группа блюда", "Категория номенклатуры", "Category"]),
      field("waiter", ["Официант", "Сотрудник", "Кассир", "Waiter", "Employee"])
    ],
    measures: [
      field("grossSales", ["Сумма до скидки", "Продажи до скидки", "Gross sales"], { kind: "amount" }),
      field("discount", ["Скидка", "Сумма скидки", "Discount"], { kind: "amount" }),
      field("refund", ["Возврат", "Сумма возврата", "Refund"], { kind: "amount" }),
      field("netSales", ["Сумма", "Сумма со скидкой", "Выручка", "Сумма со скидкой, р.", "Net sales", "Sales"], { required: true, kind: "amount" }),
      field("averageOrder", ["Средняя сумма заказа, р.", "Средняя сумма заказа", "Average order"], { kind: "amount" }),
      field("unitCost", ["Себестоимость единицы, р.", "Себестоимость единицы", "Unit cost"], { kind: "amount" }),
      field("totalCost", ["Себестоимость, р.", "Себестоимость", "Total cost"], { kind: "amount" }),
      field("costPercent", ["Себестоимость(%)", "Себестоимость %", "Cost %"], { kind: "ratio" }),
      field("markupPercent", ["Наценка(%)", "Наценка %", "Markup %"], { kind: "ratio" }),
      field("quantity", ["Количество", "Кол-во", "Количество блюд", "Qty", "Quantity"], { kind: "number" })
    ],
    reconciliation: ["grossSales - discount - refund ↔ netSales (только если экспорт включает все три компонента)", "Итог отчёта ↔ сумма детальных строк", "Сверка с кассовыми/фискальными итогами выполняется отдельным источником"]
  },
  cost_prices: {
    id: "cost_prices",
    title: "Себестоимость и закупочные цены",
    sourceType: "iiko_olap_cost_prices",
    dimensions: [
      field("period", ["Дата и время", "Дата", "Период", "Date", "Period"]),
      field("product", ["Товар", "Номенклатура", "Продукт", "Product"], { required: true }),
      field("sku", ["Артикул", "Код", "Код товара", "SKU"]),
      field("supplier", ["Поставщик", "Контрагент", "Supplier"]),
      field("documentNumber", ["Номер документа", "№ документа", "Document number"]),
      field("supplierProduct", ["Продукт поставщика", "Supplier product"]),
      field("unit", ["Фасовка", "Ед. изм.", "Единица измерения", "Unit"])
    ],
    measures: [
      field("purchasePriceWithVat", ["Цена с НДС, р.", "Цена с НДС", "Purchase price with VAT"], { kind: "amount" }),
      field("purchasePrice", ["Цена за ед. с НДС, р.", "Цена за ед. с НДС", "Закупочная цена", "Цена закупки", "Purchase price"], { required: true, kind: "amount" }),
      field("priceList", ["Цена по прайс-листу, р.", "Цена по прайс-листу", "Price list price"], { kind: "amount" }),
      field("priceDeviation", ["Отклонение цены, р.", "Отклонение цены", "Price deviation"], { kind: "amount" }),
      field("priceDeviationPercent", ["Отклонение цены, %", "Отклонение цены %", "Price deviation %"], { kind: "ratio" }),
      field("lineTotal", ["Сумма, р.", "Сумма", "Line total"], { kind: "amount" }),
      field("quantity", ["Количество", "Кол-во", "Qty", "Quantity"], { kind: "number" })
    ],
    reconciliation: ["Цена за единицу сопоставляется с прайс-листом только при совпадении единицы измерения", "Сумма строки сверяется с ценой за единицу × количество с учётом правил округления", "Строки Всего и Итого сохраняются отдельно и не суммируются повторно"]
  },
  incoming_invoices: {
    id: "incoming_invoices",
    title: "Приходные накладные — реестр документов",
    sourceType: "iiko_olap_incoming_invoice_register",
    dimensions: [
      field("documentType", ["Тип накладной", "Вид документа", "Document type"]),
      field("typeCode", ["Тип", "Код типа", "Type code"]),
      field("documentDate", ["Дата", "Дата документа", "Document date"], { required: true }),
      field("supplier", ["Поставщик/Покупатель", "Поставщик", "Контрагент", "Организация", "Supplier"], { required: true }),
      field("documentNumber", ["№ документа", "Номер документа", "Накладная", "Document number"], { required: true }),
      field("additionalInfo", ["Доп. информация", "Состав", "Additional information"]),
      field("posted", ["Проведена", "Проведен", "Posted"]),
      field("concept", ["Концепция", "Concept"]),
      field("comment", ["Комментарий", "Comment"]),
      field("warehouse", ["Склад", "Место хранения", "Warehouse"]),
      field("incomingNumber", ["Входящий номер", "Номер входящего документа", "Incoming number"]),
      field("priceDiscrepancy", ["Расхождения с прайс-листом", "Price discrepancies"]),
      field("quantityDiscrepancy", ["Расхождения по количеству", "Quantity discrepancies"]),
      field("shipmentCostDiscrepancy", ["Расхождения при отгрузке по себестоимости", "Shipment cost discrepancies"])
    ],
    measures: [
      field("documentTotal", ["Сумма, р.", "Сумма", "Итого документа", "Document total"], { required: true, kind: "amount" }),
      field("vat", ["Сумма НДС, р.", "Сумма НДС", "НДС", "VAT"], { kind: "amount" }),
      field("netAmount", ["Сумма без НДС, р.", "Сумма без НДС", "Net amount"], { kind: "amount" })
    ],
    reconciliation: ["Это реестр приходных документов: Доп. информация не является построчной товарной детализацией", "Сумма документа сопоставляется с суммой без НДС + НДС, если налоговые поля заполнены", "Документы с Проведена = Нет не смешиваются с проведёнными", "Строка общего итога отделяется от документов и не включается в повторную сумму"]
  },
  labor_payroll: {
    id: "labor_payroll",
    title: "ФОТ и рабочее время",
    sourceType: "iiko_olap_labor",
    dimensions: [
      field("period", ["Дата", "Дата смены", "Период", "Date", "Period"], { required: true }),
      field("employee", ["Сотрудник", "ФИО", "Работник", "Employee"], { required: true }),
      field("employeeId", ["Табельный номер", "Код сотрудника", "Employee ID"]),
      field("position", ["Должность", "Позиция", "Position"]),
      field("department", ["Подразделение", "Ресторан", "Department"]),
      field("shiftId", ["Смена", "Номер смены", "Shift"])
    ],
    measures: [
      field("workedHours", ["Отработано часов", "Часы", "Время работы", "Рабочее время", "Hours"], { kind: "number" }),
      field("scheduledHours", ["План часов", "Часы по графику", "Scheduled hours"], { kind: "number" }),
      field("payrollAmount", ["Начислено", "Сумма начисления", "ФОТ", "Зарплата", "Payroll"], { kind: "amount" }),
      field("overtimeHours", ["Сверхурочные часы", "Переработка, ч", "Overtime hours"], { kind: "number" })
    ],
    reconciliation: ["Фактические часы ↔ табель и график", "Начисления ↔ расчётная ведомость", "POS-смены/продажи сотрудника — отдельный источник, не подмена табеля"]
  },
  pnl_expenses: {
    id: "pnl_expenses",
    title: "Расходы и P&L",
    sourceType: "iiko_olap_pnl",
    dimensions: [
      field("period", ["Период", "Дата", "Месяц", "Period", "Date"], { required: true }),
      field("department", ["Подразделение", "Ресторан", "Торговое предприятие", "Department"]),
      field("article", ["Статья", "Статья ДДС", "Статья расходов", "Статья доходов", "Article"], { required: true }),
      field("category", ["Категория", "Группа статей", "Category"]),
      field("scenario", ["Сценарий", "Тип данных", "План/факт", "Scenario"])
    ],
    measures: [
      field("actual", ["Факт", "Фактическая сумма", "Сумма", "Actual"], { kind: "amount" }),
      field("plan", ["План", "Плановая сумма", "Plan"], { kind: "amount" }),
      field("quantity", ["Количество", "Qty", "Quantity"], { kind: "number" })
    ],
    reconciliation: ["Сумма статей ↔ итог P&L за тот же период и периметр", "План и факт не суммируются в один показатель", "НДС/налоговая база и знаковая конвенция задаются явно при передаче в P&L калькулятор"]
  }
});

const norm = value => String(value ?? "").normalize("NFKC").trim().toLocaleLowerCase("ru-RU").replace(/ё/g, "е").replace(/\s+/g, " ");
const parseMeasure = value => parseFinanceAmount(value);

function resolveFields(headers, profile) {
  const normalizedHeaders = new Map(headers.map(header => [norm(header), header]));
  const resolved = {};
  const missingRequired = [];
  for (const spec of [...profile.dimensions, ...profile.measures]) {
    const found = [spec.key, ...spec.aliases].map(norm).map(alias => normalizedHeaders.get(alias)).find(Boolean);
    if (found) resolved[spec.key] = found;
    else if (spec.required) missingRequired.push(spec.key);
  }
  return { resolved, missingRequired };
}

function classifyRow(row, resolved, profile) {
  const explicit = row["Тип строки"] ?? row["Тип"] ?? row["Row type"];
  if (explicit && /итог|total|subtotal|промежуточ/i.test(String(explicit))) return "subtotal";
  if (explicit && /детал|detail|позици/i.test(String(explicit))) return "detail";
  const values = Object.values(row).filter(value => value != null).map(norm);
  if (values.some(value => /(?:^|\s)(?:итого|всего|total|subtotal)$/.test(value) || ["общий итог", "grand total"].includes(value))) return "total";
  if (profile.id === "incoming_invoices") {
    const requiredFields = profile.dimensions.filter(spec => spec.required);
    if (requiredFields.some(spec => {
      const source = resolved[spec.key];
      return !source || row[source] == null || String(row[source]).trim() === "";
    })) return "summary_candidate";
  }
  const hasDimension = profileHasDimensionValue(row, resolved, profile);
  return hasDimension ? "detail" : "summary_candidate";
}
function profileHasDimensionValue(row, resolved, profile) {
  return profile.dimensions.some(spec => {
    const source = resolved[spec.key];
    return source && row[source] != null && String(row[source]).trim() !== "";
  });
}

/**
 * Convert an iiko OLAP-style tabular export into a typed, provenance-preserving
 * intermediate dataset. It deliberately does not infer report filters, currency,
 * tax basis, signs, or missing columns.
 */
export function normalizeIikoOlapExport({ profileId, rows = [], headers, source = {}, numberFormat = {}, tolerance = 0.02 } = {}) {
  const profile = IIKO_OLAP_PROFILES[profileId];
  if (!profile) throw new TypeError("unknown_iiko_olap_profile: " + profileId);
  if (!Array.isArray(rows)) throw new TypeError("rows must be an array");
  const sourceHeaders = headers ?? (rows[0] ? Object.keys(rows[0]) : []);
  const { resolved, missingRequired } = resolveFields(sourceHeaders, profile);
  const output = [];
  const rejected = [];
  const warnings = [];
  const carryForward = new Set(profileId === "cost_prices" ? ["product", "sku"] : profileId === "sales_revenue" ? ["department", "category"] : []);
  const carried = {};
  rows.forEach((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      rejected.push({ rowNumber: index + 1, reason: "row_must_be_object" });
      return;
    }
    const rowType = classifyRow(raw, resolved, profile);
    const dimensions = {};
    const measures = {};
    const errors = [];
    for (const spec of profile.dimensions) {
      const column = resolved[spec.key];
      let value = column ? raw[column] : undefined;
      if ((value == null || String(value).trim() === "") && rowType === "detail" && carryForward.has(spec.key)) value = carried[spec.key];
      if (spec.required && rowType === "detail" && (value == null || String(value).trim() === "")) errors.push({ field: spec.key, reason: "required_value_missing" });
      if (value != null && String(value).trim() !== "") {
        dimensions[spec.key] = value;
        if (rowType === "detail" && carryForward.has(spec.key)) carried[spec.key] = value;
      }
    }
    for (const spec of profile.measures) {
      const column = resolved[spec.key];
      const rawValue = column ? raw[column] : undefined;
      if (rawValue == null || String(rawValue).trim() === "") continue;
      const parsed = parseMeasure(rawValue, numberFormat);
      if (parsed.status !== "parsed") {
        warnings.push({ rowNumber: index + 1, field: spec.key, reason: parsed.reason, value: rawValue });
        measures[spec.key] = { status: parsed.status, raw: rawValue };
      } else measures[spec.key] = { status: "parsed", value: parsed.value, raw: rawValue };
    }
    if (errors.length) {
      rejected.push({ rowNumber: index + 1, rowType, errors, raw });
      return;
    }
    const record = {
      id: String(source.sourceId ?? source.fileName ?? profileId) + ":" + (index + 1),
      profileId,
      rowType,
      dimensions,
      measures,
      sourceRef: {
        provider: source.provider ?? "iiko_olap",
        fileName: source.fileName ?? null,
        sheetName: source.sheetName ?? null,
        rowNumber: index + 1,
        reportName: source.reportName ?? null,
        reportFilters: source.reportFilters ?? null,
        reportPeriod: source.reportPeriod ?? null,
        restaurantName: source.restaurantName ?? null,
        exportedAt: source.exportedAt ?? null
      },
      raw
    };
    const qty = measures.quantity?.value;
    const price = measures.unitPrice?.value;
    const lineTotal = measures.lineTotal?.value;
    if (profileId === "cost_prices" && [qty, measures.purchasePrice?.value, lineTotal].every(Number.isFinite)) {
      const expected = qty * measures.purchasePrice.value;
      if (Math.abs(expected - lineTotal) > tolerance) {
        warnings.push({ rowNumber: index + 1, reason: "purchase_line_total_mismatch", expected, actual: lineTotal, tolerance });
      }
    }
    const documentTotal = measures.documentTotal?.value;
    const vat = measures.vat?.value;
    const netAmount = measures.netAmount?.value;
    if (profileId === "incoming_invoices" && [documentTotal, vat, netAmount].every(Number.isFinite)) {
      const expected = netAmount + vat;
      if (Math.abs(expected - documentTotal) > tolerance) {
        warnings.push({ rowNumber: index + 1, reason: "invoice_tax_total_mismatch", expected, actual: documentTotal, tolerance });
      }
    }
    output.push(record);
  });
  const detailRows = output.filter(row => row.rowType === "detail");
  const totals = output.filter(row => row.rowType === "total" || row.rowType === "subtotal" || row.rowType === "summary_candidate");
  return {
    status: missingRequired.length ? "profile_incomplete" : rejected.length ? "normalized_with_rejections" : "normalized",
    profile: { id: profile.id, title: profile.title, sourceType: profile.sourceType },
    mapping: resolved,
    missingRequiredColumns: missingRequired,
    summary: { inputRows: rows.length, normalizedRows: output.length, detailRows: detailRows.length, totalOrSummaryRows: totals.length, rejectedRows: rejected.length, warningCount: warnings.length },
    rows: output,
    detailRows,
    totalRows: totals,
    rejected,
    warnings,
    reconciliation: profile.reconciliation
  };
}
