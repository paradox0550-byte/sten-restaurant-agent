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
      field("period", ["Дата", "Дата и время", "Период", "Date", "Period"], { required: true }),
      field("department", ["Подразделение", "Торговое предприятие", "Место продаж", "Department"]),
      field("paymentType", ["Тип оплаты", "Способ оплаты", "Payment type"]),
      field("orderId", ["Номер заказа", "Заказ", "Номер чека", "Order", "Order ID"]),
      field("product", ["Блюдо", "Номенклатура", "Продукт", "Product", "Dish"]),
      field("category", ["Категория", "Группа", "Категория номенклатуры", "Category"]),
      field("waiter", ["Официант", "Сотрудник", "Кассир", "Waiter", "Employee"])
    ],
    measures: [
      field("grossSales", ["Сумма до скидки", "Продажи до скидки", "Gross sales"], { kind: "amount" }),
      field("discount", ["Скидка", "Сумма скидки", "Discount"], { kind: "amount" }),
      field("refund", ["Возврат", "Сумма возврата", "Refund"], { kind: "amount" }),
      field("netSales", ["Сумма", "Сумма со скидкой", "Выручка", "Net sales", "Sales"], { required: true, kind: "amount" }),
      field("quantity", ["Количество", "Кол-во", "Qty", "Quantity"], { kind: "number" })
    ],
    reconciliation: ["grossSales - discount - refund ↔ netSales (только если экспорт включает все три компонента)", "Итог отчёта ↔ сумма детальных строк", "Сверка с кассовыми/фискальными итогами выполняется отдельным источником"]
  },
  cost_prices: {
    id: "cost_prices",
    title: "Себестоимость и закупочные цены",
    sourceType: "iiko_olap_cost_prices",
    dimensions: [
      field("period", ["Дата", "Период", "Date", "Period"]),
      field("product", ["Номенклатура", "Продукт", "Товар", "Блюдо", "Product"], { required: true }),
      field("sku", ["Артикул", "Код", "Код товара", "SKU"]),
      field("category", ["Категория", "Группа", "Группа номенклатуры", "Category"]),
      field("supplier", ["Поставщик", "Контрагент", "Supplier"]),
      field("unit", ["Ед. изм.", "Единица измерения", "Ед изм", "Unit"])
    ],
    measures: [
      field("purchasePrice", ["Закупочная цена", "Цена закупки", "Цена", "Стоимость единицы", "Purchase price"], { required: true, kind: "amount" }),
      field("previousPrice", ["Предыдущая цена", "Старая цена", "Previous price"], { kind: "amount" }),
      field("costPrice", ["Себестоимость", "Учетная цена", "Cost price"], { kind: "amount" }),
      field("quantity", ["Количество", "Кол-во", "Qty", "Quantity"], { kind: "number" })
    ],
    reconciliation: ["Сравнение цены только при совпадении номенклатуры, единицы измерения и сопоставимого периода", "Изменение цены не трактуется как изменение себестоимости без проверки рецептуры и выхода"]
  },
  incoming_invoices: {
    id: "incoming_invoices",
    title: "Приходные накладные",
    sourceType: "iiko_olap_incoming_invoices",
    dimensions: [
      field("documentDate", ["Дата", "Дата документа", "Проведено", "Document date"], { required: true }),
      field("documentNumber", ["Номер документа", "Накладная", "Номер накладной", "Document number"]),
      field("supplier", ["Поставщик", "Контрагент", "Организация", "Supplier"], { required: true }),
      field("product", ["Номенклатура", "Товар", "Продукт", "Product"], { required: true }),
      field("sku", ["Артикул", "Код", "Код товара", "SKU"]),
      field("unit", ["Ед. изм.", "Единица измерения", "Unit"]),
      field("warehouse", ["Склад", "Подразделение", "Место хранения", "Warehouse"])
    ],
    measures: [
      field("quantity", ["Количество", "Кол-во", "Qty", "Quantity"], { required: true, kind: "number" }),
      field("unitPrice", ["Цена", "Цена за единицу", "Закупочная цена", "Price"], { required: true, kind: "amount" }),
      field("lineTotal", ["Сумма", "Сумма строки", "Итого", "Total"], { required: true, kind: "amount" }),
      field("vat", ["НДС", "Сумма НДС", "VAT"], { kind: "amount" })
    ],
    reconciliation: ["Количество × цена за единицу ↔ сумма строки с допуском округления", "Сумма строк ↔ итог документа, если итог присутствует в выгрузке", "Дубли документов выявляются по поставщику + номеру + дате, но не удаляются автоматически"]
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
  const labelKeys = ["Строка", "Наименование", "Итого", "Название", "Name", "Row"];
  const labels = labelKeys.map(key => row[key]).filter(value => value != null).join(" ");
  if (/^(итого|всего|общий итог|total|grand total|subtotal)$/i.test(norm(labels))) return "total";
  const hasDimension = profileHasDimensionValue(row, resolved);
  return hasDimension ? "detail" : "summary_candidate";
}
function profileHasDimensionValue(row, resolved) {
  return Object.entries(resolved).some(([key, source]) => !["actual", "plan", "quantity", "workedHours", "scheduledHours", "overtimeHours", "purchasePrice", "previousPrice", "costPrice", "unitPrice", "lineTotal", "vat", "grossSales", "discount", "refund", "netSales", "payrollAmount"].includes(key) && row[source] != null && String(row[source]).trim() !== "");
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
      const value = column ? raw[column] : undefined;
      if (spec.required && (value == null || String(value).trim() === "")) errors.push({ field: spec.key, reason: "required_value_missing" });
      if (value != null && String(value).trim() !== "") dimensions[spec.key] = value;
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
        exportedAt: source.exportedAt ?? null
      },
      raw
    };
    const qty = measures.quantity?.value;
    const price = measures.unitPrice?.value;
    const total = measures.lineTotal?.value;
    if (profileId === "incoming_invoices" && [qty, price, total].every(Number.isFinite)) {
      const expected = qty * price;
      if (Math.abs(expected - total) > tolerance) {
        warnings.push({ rowNumber: index + 1, reason: "invoice_line_total_mismatch", expected, actual: total, tolerance });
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
