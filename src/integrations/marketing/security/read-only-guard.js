import { RuntimeError } from "../../../runtime/errors.js";
const READ_METHODS = new Set(["GET"]);
const WRITE_FRAGMENTS = /(?:create|update|delete|remove|pause|resume|enable|disable|mutate|setBudget|setBid|upload|addCampaign|editCampaign)/i;
export function assertReadOnlyRequest({method="GET",operation=""}={}) {
  if (!READ_METHODS.has(String(method).toUpperCase()) || WRITE_FRAGMENTS.test(String(operation))) throw new RuntimeError("MARKETING_READ_ONLY_VIOLATION","Marketing integration is read-only; write operations are forbidden.");
  return true;
}
export function readOnlyFetch(fetchImpl=globalThis.fetch) {
  if (typeof fetchImpl !== "function") throw new RuntimeError("FETCH_UNAVAILABLE","A fetch implementation is required.");
  return async (url,options={}) => {
    assertReadOnlyRequest({method:options.method ?? "GET",operation:options.operation ?? ""});
    return fetchImpl(url,{...options,method:"GET",body:undefined});
  };
}
