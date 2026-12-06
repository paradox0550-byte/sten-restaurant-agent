/**
 * Normalize heterogeneous restaurant finance exports into the existing P&L contract.
 *
 * No source field names, currency, scope, period, tax basis or sign convention are
 * guessed. Supply mappings/defaults explicitly. Original values and row provenance
 * are retained so every calculated metric can be traced to its source.
 */

const finite = Number.isFinite;
const EXPENSE_CATEGORIES = new Set([
  "discounts_refunds", "cogs", "food_cogs", "labor", "overtime",
  "opex", "depreciation", "interest", "tax"
]);
const REVENUE_CATEGORIES = new Set(["revenue", "food_revenue"]);
const DEFAULT_ALIASES = {
  revenue: ["выручка", "revenue", "sales", "продажи", "сумма продаж"],
  discounts_refunds: ["скидки и возвраты", "скидки", "возвраты", "discounts", "refunds"],
  cogs: ["себестоимость", "товарная себестоимость", "cogs", "cost of goods sold"],
  food_revenue: ["выручка кухни", "кухня выручка", "food revenue", "kitchen revenue"],
  food_cogs: ["себестоимость кухни", "food cogs", "kitchen cogs"],
  labor: ["фот", "персонал", "зарплата", "оплата труда", "labor", "payroll"],
  overtime: ["переработки", "сверхурочные", "overtime"],
  opex: ["операционные расходы", "прочие операционные расходы", "opex", "operating expenses"],
  depreciation: ["амортизация", "depreciation"],
  interest: ["проценты", "процентные расходы", "interest"],
  tax: ["налоги", "налог", "tax"]
};

const clean = value => String(value ?? "")
  .normalize("NFKC")
  .trim()
  .toLocaleLowerCase("ru-RU")
  .replace(/ё/g, "е")
  .replace(/\\s+/g, " ");

function readField(row, field, fallback) {
  const key = field ?? fallback;
  return key == null ? undefined : row?.[key];
}

/**
 * Parse a number without silently interpreting ambiguous locale-specific strings.
 * For ambiguous values such as "1,234", pass decimalSeparator/groupSeparator.
 */
export function parseFinanceAmount(value, { decimalSeparator, groupSeparator } = {}) {
  if (typeof value === "number") {
    return finite(value)
      ? { status: "parsed", value }
      : { status: "invalid", reason: "non_finite_number" };
  }
  if (typeof value !== "string" || value.trim() === "") {
    return { status: "invalid", reason: "missing_or_non_numeric_amount" };
  }

  let text = value.normalize("NFKC").trim();
  const isParenthesesNegative = /^\\(.*\\)$/.test(text);
  if (isParenthesesNegative) text = text.slice(1, -1).trim();
  text = text.replace(/[₽€$£]/g, "").replace(/\\s/g, "");
  text = text.replace(/^(RUB|USD|EUR|GBP)\\b/i, "").replace(/\\b(RUB|USD|EUR|GBP)$/i, "");

  const explicitSeparators = decimalSeparator !== undefined || groupSeparator !== undefined;
  if (explicitSeparators && (!decimalSeparator || !groupSeparator || decimalSeparator === groupSeparator)) {
    return { status: "invalid", reason: "both_distinct_separators_required" };
  }

  if (explicitSeparators) {
    const escapedGroup = groupSeparator.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&");
    const escapedDecimal = decimalSeparator.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&");
    if (groupSeparator && text.includes(groupSeparator)) {
      text = text.replace(new RegExp(escapedGroup, "g"), "");
    }
    const decimalCount = text.split(decimalSeparator).length - 1;
    if (decimalCount > 1) return { status: "invalid", reason: "multiple_decimal_separators" };
    if (decimalSeparator !== ".") text = text.replace(decimalSeparator, ".");
  } else {
    const hasComma = text.includes(",");
    const hasDot = text.includes(".");
    if (hasComma && hasDot) {
      const decimal = text.lastIndexOf(",") > text.lastIndexOf(".") ? "," : ".";
      const group = decimal === "," ? "." : ",";
      if ((text.split(decimal).length - 1) !== 1) return { status: "invalid", reason: "ambiguous_numeric_format" };
      text = text.split(group).join("");
      if (decimal === ",") text = text.replace(",", ".");
    } else if (hasComma || hasDot) {
      const separator = hasComma ? "," : ".";
      const parts = text.split(separator);
      if (parts.length > 2) {
        const last = parts.at(-1);
        if (!parts.slice(1).every(part => part.length === 3) || last.length !== 3) {
          return { status: "invalid", reason: "ambiguous_numeric_format" };
        }
        text = parts.join("");
      } else {
        const fraction = parts[1] ?? "";
        if (fraction.length === 3 && parts[0].replace(/^[-+]/, "").length <= 3) {
          return { status: "ambiguous", reason: "separator_could_be_decimal_or_grouping" };
        }
        if (separator === ",") text = text.replace(",", ".");
      }
    }
  }

  if (!/^[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)$/.test(text)) {
    return { status: "invalid", reason: "invalid_numeric_format" };
  }
  let parsed = Number(text);
  if (isParenthesesNegative) parsed = -Math.abs(parsed);
  return finite(parsed)
    ? { status: "parsed", value: parsed }
    : { status: "invalid", reason: "non_finite_number" };
}

export function normalizeFinanceCategory(value, aliases = {}) {
  const key = clean(value);
  if (!key) return null;
  const combined = { ...DEFAULT_ALIASES, ...aliases };
  for (const [canonical, values] of Object.entries(combined)) {
    if (clean(canonical) === key || (Array.isArray(values) && values.some(alias => clean(alias) === key))) {
      return canonical;
    }
  }
  return null;
}

function applySignConvention(amount, category, convention) {
  if (convention === "preserve") return amount;
  if (convention !== "revenue_positive_expenses_negative") {
    throw new TypeError("unsupported signConvention");
  }
  if (REVENUE_CATEGORIES.has(category)) return Math.abs(amount);
  if (EXPENSE_CATEGORIES.has(category)) return -Math.abs(amount);
  return amount;
}

function validPeriod(value) {
  return typeof value === "string" && (
    /^\\d{4}$/.test(value) ||
    /^\\d{4}-(0[1-9]|1[0-2])$/.test(value) ||
    /^\\d{4}-Q[1-4]$/i.test(value)
  );
}

/**
 * @param {object} options
 * @param {Array<object>} options.rows Source rows (e.g. OLAP/Excel/CSV export).
 * @param {object} options.fields Explicit canonical-field -> source-column mapping.
 * @param {object} options.defaults Explicit context defaults shared by all rows.
 * @param {object} options.source Source provenance metadata.
 * @param {object} options.aliases Optional canonical category -> aliases map.
 * @param {"preserve"|"revenue_positive_expenses_negative"} options.signConvention
 * @param {object} options.numberFormat Optional decimalSeparator/groupSeparator.
 */
export function normalizeFinanceDataset({
  rows = [],
  fields = {},
  defaults = {},
  source = {},
  aliases = {},
  signConvention = "preserve",
  numberFormat = {}
} = {}) {
  if (!Array.isArray(rows)) throw new TypeError("rows must be an array");
  if (!["preserve", "revenue_positive_expenses_negative"].includes(signConvention)) {
    throw new TypeError("unsupported signConvention");
  }

  const lines = [];
  const rejected = [];
  const warnings = [];
  const seen = new Set();

  rows.forEach((row, index) => {
    const rowNumber = index + 1;
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      rejected.push({ rowNumber, reason: "row_must_be_object" });
      return;
    }

    const rawId = readField(row, fields.id, "id");
    const rawCategory = readField(row, fields.category, "category")
      ?? readField(row, fields.article, "article");
    const rawAmount = readField(row, fields.amount, "amount");
    const currency = readField(row, fields.currency, "currency") ?? defaults.currency;
    const scope = readField(row, fields.scope, "scope") ?? defaults.scope;
    const period = readField(row, fields.period, "period") ?? defaults.period;
    const taxBasis = readField(row, fields.taxBasis, "taxBasis") ?? defaults.taxBasis;
    const category = normalizeFinanceCategory(rawCategory, aliases);
    const parsed = parseFinanceAmount(rawAmount, numberFormat);
    const errors = [];

    if (!category) errors.push({ field: "category", reason: "unmapped_or_missing_category", value: rawCategory ?? null });
    if (parsed.status !== "parsed") errors.push({ field: "amount", reason: parsed.reason, value: rawAmount ?? null });
    if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency.toUpperCase())) {
      errors.push({ field: "currency", reason: "explicit_iso_4217_currency_required", value: currency ?? null });
    }
    if (typeof scope !== "string" || !scope.trim()) errors.push({ field: "scope", reason: "explicit_scope_required" });
    if (!validPeriod(period)) errors.push({ field: "period", reason: "period_must_be_YYYY_YYYY_MM_or_YYYY_Qn", value: period ?? null });
    if (typeof taxBasis !== "string" || !taxBasis.trim()) errors.push({ field: "taxBasis", reason: "explicit_tax_basis_required" });

    const sourceRowId = rawId == null || String(rawId).trim() === "" ? String(rowNumber) : String(rawId).trim();
    const sourceId = String(source.sourceId ?? source.fileName ?? source.provider ?? "unspecified-source");
    const duplicateKey = sourceId + ":" + sourceRowId;
    if (seen.has(duplicateKey)) errors.push({ field: "id", reason: "duplicate_source_row_id", value: sourceRowId });
    if (errors.length) {
      rejected.push({ rowNumber, sourceRowId, errors });
      return;
    }
    seen.add(duplicateKey);

    const rawValue = parsed.value;
    const amount = applySignConvention(rawValue, category, signConvention);
    const normalized = {
      id: sourceId + ":" + sourceRowId,
      category,
      amount,
      rawAmount: rawValue,
      currency: currency.toUpperCase(),
      scope: scope.trim(),
      period,
      taxBasis: taxBasis.trim(),
      sourceId,
      sourceRef: {
        provider: source.provider ?? null,
        fileName: source.fileName ?? null,
        sheetName: source.sheetName ?? null,
        rowNumber,
        sourceRowId,
        importedAt: source.importedAt ?? null
      },
      signConvention
    };
    lines.push(normalized);
    if (!source.provider && !source.fileName) warnings.push({ rowNumber, reason: "source_provenance_is_minimal" });
  });

  const currencies = [...new Set(lines.map(line => line.currency))];
  const scopes = [...new Set(lines.map(line => line.scope))];
  const periods = [...new Set(lines.map(line => line.period))];
  const status = rejected.length === 0 ? "normalized" : lines.length ? "normalized_with_rejections" : "rejected";

  return {
    status,
    signConvention,
    summary: {
      inputRows: rows.length,
      normalizedRows: lines.length,
      rejectedRows: rejected.length,
      currencies,
      scopes,
      periods
    },
    lines,
    rejected,
    warnings
  };
}
