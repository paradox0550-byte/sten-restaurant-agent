// Canonical read-only import boundary; no vendor endpoints assumed.
export function normalizeImport({provider,tenantId,objectId,period,currency,records}){
 if(!["iiko","premium_bonus","remarked"].includes(provider)||!tenantId||!objectId||!period||!/^\d{4}-\d{2}-\d{2}$/.test(period.start)||!/^\d{4}-\d{2}-\d{2}$/.test(period.end)||period.start>period.end||!/^[A-Z]{3}$/.test(currency)||!Array.isArray(records))throw Error("Invalid import scope");
 const ids=new Set();
 return records.map(r=>{
 if(typeof r.sourceId!=="string"||!r.sourceId||ids.has(r.sourceId)||typeof r.metric!=="string"||!r.metric||!(r.value===null||typeof r.value==="number"&&Number.isFinite(r.value)))throw Error("Invalid source record");
 ids.add(r.sourceId);
 return {provider,tenantId,objectId,period:{...period},currency,sourceId:r.sourceId,metric:r.metric,value:r.value,quality:r.value===null?"missing":"reported"};
 });
}
