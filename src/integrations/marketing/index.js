export { MARKETING_PROVIDERS, CONNECTION_STATES, validateConnection } from "./connection-contract.js";
export { normalizeMarketingReport } from "./normalization/metrics.js";
export { assertReadOnlyRequest, readOnlyFetch } from "./security/read-only-guard.js";
export { createMarketingService, registerMarketingTools } from "./marketing-service.js";
