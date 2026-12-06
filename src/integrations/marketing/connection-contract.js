import { RuntimeError } from "../../runtime/errors.js";
export const MARKETING_PROVIDERS = Object.freeze(["ga4","google_search_console","google_ads","yandex_metrika","yandex_webmaster","yandex_direct"]);
export const CONNECTION_STATES = Object.freeze(["not_configured","connected","error","stale"]);
export function validateConnection(connection) {
  if (!connection || !MARKETING_PROVIDERS.includes(connection.provider)) throw new RuntimeError("INVALID_MARKETING_PROVIDER","Unknown marketing provider.");
  if (!CONNECTION_STATES.includes(connection.status)) throw new RuntimeError("INVALID_CONNECTION_STATUS","Unknown connection status.");
  return {provider:connection.provider,status:connection.status,accountId:connection.accountId ?? null,lastSuccessfulSync:connection.lastSuccessfulSync ?? null,errorCode:connection.errorCode ?? null};
}
