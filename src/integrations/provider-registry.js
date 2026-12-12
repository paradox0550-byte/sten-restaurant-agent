// Provider-neutral catalog. Catalog presence never implies live connectivity.
const entries = [
 ["iiko","pos"],["r_keeper","pos"],["quick_resto","pos"],["poster","pos"],
 ["yougile","tasks"],["bitrix24","tasks"],["kaiten","tasks"],["clickup","tasks"],
 ["premium_bonus","loyalty"],["remarked","loyalty"],["telegram","communications"],
 ["gmail","communications"],["google_drive","documents"],["1c","finance"],
 ["travelline","pms"],["bnovo","pms"],["opera","pms"]
];
export const providerCatalog = Object.freeze(entries.map(([id,category])=>Object.freeze({id,category})));
export function createProviderRegistry(adapters = []) {
 const registered = new Map();
 for (const adapter of adapters) {
  if (!providerCatalog.some(p=>p.id===adapter?.id) || registered.has(adapter.id) || typeof adapter.read !== "function") throw new Error("Invalid provider adapter");
  registered.set(adapter.id,adapter);
 }
 return Object.freeze({
  catalog:()=>providerCatalog.map(p=>({...p,implemented:registered.has(p.id),connectivity:"not_checked"})),
  async read({context,provider,operation,input}) {
   if (!context?.tenantId || !context?.actorId) throw new Error("Authenticated context required");
   const adapter=registered.get(provider);
   if (!adapter) throw new Error("Provider not implemented");
   // Adapter must enforce tenant-specific credentials and object authorization.
   return adapter.read({context,operation,input});
  }
 });
}
