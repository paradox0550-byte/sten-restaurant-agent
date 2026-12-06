import { RuntimeError } from "../../../runtime/errors.js";

const ALLOWED_SOURCES = new Set(["ga4","google_search_console","google_ads","yandex_metrika","yandex_webmaster","yandex_direct"]);
const STATUSES = new Set(["verified","partial","unavailable"]);
export function normalizeMarketingReport(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new RuntimeError("INVALID_MARKETING_REPORT","Report must be an object.");
  if (!ALLOWED_SOURCES.has(input.source)) throw new RuntimeError("INVALID_MARKETING_SOURCE","Unsupported marketing source.");
  if (typeof input.tenantId !== "string" || !input.tenantId) throw new RuntimeError("TENANT_REQUIRED","Tenant is required.");
  if (!input.period || !/^\\d{4}-\\d{2}-\\d{2}$/.test(input.period.from) || !/^\\d{4}-\\d{2}-\\d{2}$/.test(input.period.to) || input.period.from > input.period.to) throw new RuntimeError("INVALID_PERIOD","A valid inclusive date period is required.");
  if (!input.metrics || typeof input.metrics !== "object" || Array.isArray(input.metrics)) throw new RuntimeError("INVALID_METRICS","Metrics must be an object.");
  const metrics = {};
  for (const [key,value] of Object.entries(input.metrics)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key)) throw new RuntimeError("INVALID_METRIC_NAME","Invalid metric name.");
    if (value !== null && (typeof value !== "number" || !Number.isFinite(value))) throw new RuntimeError("INVALID_METRIC_VALUE",`Metric ${key} must be a finite number or null.`);
    metrics[key] = value;
  }
  const status = input.status ?? "verified";
  if (!STATUSES.has(status)) throw new RuntimeError("INVALID_REPORT_STATUS","Invalid report status.");
  return Object.freeze({ source:input.source, tenantId:input.tenantId, accountId:String(input.accountId ?? ""), period:{from:input.period.from,to:input.period.to}, metrics, dimensions:input.dimensions ?? [], currency:input.currency ?? null, retrievedAt:input.retrievedAt ?? new Date().toISOString(), status, warnings:Array.isArray(input.warnings)?input.warnings:[] });
}
