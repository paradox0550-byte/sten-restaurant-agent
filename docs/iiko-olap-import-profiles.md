# iiko OLAP import profiles

The finance normalization layer contains five source profiles. Their column mappings are grounded in the supplied September 2025 iiko exports where a matching export was provided.

## Profiles

### `sales_revenue`
Supports ordinary sales exports and the supplied **Специальный отчет по бару** layout:
- Dimensions: `Со склада`, `Группа блюда`, `Блюдо`.
- Measures: `Количество блюд`, `Средняя сумма заказа, р.`, `Сумма со скидкой, р.`, `Себестоимость единицы, р.`, `Себестоимость, р.`, `Себестоимость(%)`, `Наценка(%)`.
- Restaurant name and period are report-level metadata and should be passed through `source.restaurantName` and `source.reportPeriod`; they are not detail columns.
- Group subtotals and the final total are retained separately from dish-level rows.

### `cost_prices`
Supports **Отчет о закупочных ценах**:
- Dimensions: `Товар`, `Артикул`, `Дата и время`, `Поставщик`, `Номер документа`, `Продукт поставщика`, `Фасовка`.
- Measures: `Цена с НДС, р.`, `Цена за ед. с НДС, р.`, `Цена по прайс-листу, р.`, `Отклонение цены, р.`, `Отклонение цены, %`, `Сумма, р.`, `Количество`.
- The source groups purchase movements under a product and uses blank continuation cells. Product and SKU are carried forward only across detail rows. Product subtotal rows (for example, labels ending in `Всего`) and the final `Итого` row are separated from detail.
- The report's `Фасовка` is retained as the unit/package label exactly as exported; it is not silently converted.

### `incoming_invoices`
Supports **Приходные накладные** as a document register:
- Dimensions: `Тип накладной`, `Тип`, `Дата`, `Поставщик/Покупатель`, `№ документа`, `Доп. информация`, `Проведена`, `Концепция`, `Комментарий`, `Склад`, `Входящий номер`, and the three discrepancy fields.
- Measures: `Сумма, р.`, `Сумма НДС, р.`, `Сумма без НДС, р.`.
- `Доп. информация` is a comma-separated document description, not item-level quantity/price detail. The profile therefore does not invent quantities, unit prices or individual invoice lines.
- The grand-total row is not treated as an invoice when required document identity fields are absent.

### `labor_payroll` and `pnl_expenses`
These remain general iiko-compatible mappings. No matching real payroll/time export or P&L expense export was supplied in this batch, so their column mappings remain provisional and must be confirmed against actual source exports.

## Usage

Use `normalizeIikoOlapExport({ profileId, rows, headers?, source?, numberFormat?, tolerance? })`.
The caller supplies rows as objects keyed by the exact source headers. Pass report metadata such as `reportPeriod`, `restaurantName`, `reportFilters`, and `exportedAt` in `source`.

## Data integrity

- Dimensions and measures remain separate.
- Detail, total, subtotal and summary-candidate rows remain visible as separate row types.
- Source rows, sheet/file name, row number and report metadata are preserved.
- Ambiguous numeric strings are not guessed.
- Plan and actual remain separate measures.
- Invoice register totals are not treated as invoice line details.
- Invoice line arithmetic is not run against a register export that contains no item-level quantity and unit-price fields.
- Currency, tax basis, sign convention and accounting treatment are not inferred.
