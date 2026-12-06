import { RuntimeError, requireTenantId } from "../../runtime/errors.js";
import { MARKETING_PROVIDERS } from "./connection-contract.js";
import { normalizeMarketingReport } from "./normalization/metrics.js";
import { assertReadOnlyRequest } from "./security/read-only-guard.js";

const REPORT_TO_PROVIDER = Object.freeze({ga4:"ga4",gsc:"google_search_console",googleAds:"google_ads",metrika:"yandex_metrika",webmaster:"yandex_webmaster",direct:"yandex_direct"});
export function createMarketingService({adapters={},connectionStore}={}) {
  async function report({tenantId,provider,accountId,from,to,dimensions=[],metrics=[]}={}) {
    const tenant=requireTenantId(tenantId);
    if(!MARKETING_PROVIDERS.includes(provider)) throw new RuntimeError("INVALID_MARKETING_PROVIDER","Unsupported provider.");
    if(!accountId || !/^\\d{4}-\\d{2}-\\d{2}$/.test(from??"") || !/^\\d{4}-\\d{2}-\\d{2}$/.test(to??"") || from>to) throw new RuntimeError("INVALID_MARKETING_QUERY","accountId and valid from/to dates are required.");
    const adapter=adapters[provider];
    if(!adapter || typeof adapter.getReport!=="function") throw new RuntimeError("MARKETING_NOT_CONFIGURED",`Provider is not configured: ${provider}`);
    assertReadOnlyRequest({method:"GET",operation:"getReport"});
    const raw=await adapter.getReport({tenantId:tenant,accountId,from,to,dimensions,metrics});
    return normalizeMarketingReport({...raw,tenantId:tenant,source:provider,accountId,period:{from,to}});
  }
  async function connections({tenantId}={}) {
    const tenant=requireTenantId(tenantId);
    if(!connectionStore || typeof connectionStore.list!=="function") return MARKETING_PROVIDERS.map(provider=>({provider,status:"not_configured",accountId:null,lastSuccessfulSync:null,errorCode:null}));
    return connectionStore.list({tenantId});
  }
  return Object.freeze({report,connections});
}
export function registerMarketingTools(registry,{service}={}) {
  if(!registry || !service) throw new RuntimeError("MARKETING_REGISTRY_DEPENDENCIES_REQUIRED","A tool registry and marketing service are required.");
  registry.register({name:"marketing_list_connections",description:"List read-only Google and Yandex marketing data connection statuses.",approval:"not_required",schema:{type:"object",additionalProperties:false,properties:{}},execute:({tenantId})=>service.connections({tenantId})});
  for(const [key,provider] of Object.entries(REPORT_TO_PROVIDER)) registry.register({name:`marketing_${key}_report`,description:`Read-only marketing report from ${provider}. No external changes are possible.`,approval:"not_required",schema:{type:"object",additionalProperties:false,required:["accountId","from","to"],properties:{accountId:{type:"string"},from:{type:"string"},to:{type:"string"},dimensions:{type:"array"},metrics:{type:"array"}}},execute:args=>service.report({...args,provider,tenantId:args.tenantId})});
  return registry;
}
