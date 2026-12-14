// Official iikoCloud reporting API. Read-only, fixed upstream, credentials never returned to the caller.
const origin="https://api-ru.iiko.services";
const date=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
export function createIikoAdapter({credentials,fetchImpl=fetch}){
 const {appId,clientSecret,apiKey,organizationId,currency,taxBasis}=credentials;
 if(![appId,clientSecret,apiKey,organizationId].every(v=>typeof v==="string"&&v.length>0))throw Error("iiko configuration incomplete");
 async function post(path,body,token){
 const r=await fetchImpl(origin+path,{method:"POST",headers:{"content-type":"application/json",...(token?{authorization:"Bearer "+token}:{})},body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(20000)});
 if(!r.ok)throw Object.assign(Error("iiko upstream unavailable"),{upstreamStatus:r.status});
 const reader=r.body.getReader();let size=0;const chunks=[];try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4000000){await reader.cancel();throw Error("iiko response too large");}chunks.push(value);}}finally{reader.releaseLock();}
 return JSON.parse(Buffer.concat(chunks).toString("utf8"));
 }
 async function authorize(){
  const auth=await post("/api/v2/access_token",{appId,clientSecret,apiKey});
  if(typeof auth.token!=="string"||!auth.token)throw Object.assign(Error("iiko authorization failed"),{upstreamStatus:401});
  const data=await post("/api/1/organizations",{includeDisabled:false,returnAdditionalInfo:false,returnExternalData:false},auth.token);
  if(!Array.isArray(data.organizations))throw Object.assign(Error("invalid organization list"),{code:"INVALID_RESPONSE"});
  const organizations=data.organizations.filter(o=>typeof o?.id==="string"&&/^[a-f0-9-]{36}$/i.test(o.id)&&typeof o.name==="string"&&o.name.trim()).map(({id,name})=>({id,name:name.slice(0,200)}));
  return {token:auth.token,organizations};
 }
 return Object.freeze({organizations:async()=>(await authorize()).organizations,async sales({start,end}){
 if(!organizationId||!/^[A-Z]{3}$/.test(currency)||!["net","gross"].includes(taxBasis))throw Error("iiko mapping incomplete");
 if(!date(start)||!date(end)||Date.parse(end)<Date.parse(start)||Date.parse(end)-Date.parse(start)>30*86400000)throw Error("Invalid period: maximum 31 days");
 const auth=await authorize();
 if(!auth.organizations.some(o=>o.id===organizationId))throw Object.assign(Error("iiko organization denied"),{code:"PERMISSION_UNVERIFIED",status:403});
 const meta=await post("/api/reporting/v1/olap/columns/get",{reportType:"SALES"},auth.token);
 const fields=Array.isArray(meta)?meta:meta.columns;
 if(!Array.isArray(fields))throw Error("Unknown iiko metadata format");
 const metrics={revenue:"DishDiscountSumInt",cost:"ProductCostBase.ProductCost",dishCount:"DishAmountInt",guestCount:"GuestCount",checks:"UniqOrderId",discounts:"DiscountSum"};
 const names=Object.values(metrics).filter(name=>fields.some(c=>c.name===name&&c.canAggregate===true));
 const filters=[{name:"OpenDate.Typed",filterType:"DateRange",periodType:"CUSTOM",from:start,to:end,includeLow:true,includeHigh:true},{name:"Organization.Id",filterType:"IncludeValues",values:[organizationId]},...["DeletedWithWriteoff","OrderDeleted"].map(name=>({name,filterType:"IncludeValues",values:["NOT_DELETED"]}))];
 if(!filters.every(f=>fields.some(c=>c.name===f.name&&c.canFilter===true))||!fields.some(c=>c.name==="OpenDate.Typed"&&c.canGroup===true)||!names.includes(metrics.revenue))throw Error("Required iiko fields unavailable");
 const report=await post("/api/reporting/v1/olap/get",{reportType:"SALES",filters,groupByRowFields:["OpenDate.Typed"],aggregateFields:names,buildSummary:false},auth.token);
 if(!Array.isArray(report.data)||report.data.some(r=>!date(r?.["OpenDate.Typed"]?.slice?.(0,10))||r["OpenDate.Typed"].slice(0,10)<start||r["OpenDate.Typed"].slice(0,10)>end||(r["Organization.Id"]!=null&&r["Organization.Id"]!==organizationId)))throw Error("Unknown iiko report format");
 const sum=n=>names.includes(n)&&report.data.length&&report.data.every(r=>typeof r[n]==="number"&&Number.isFinite(r[n]))?report.data.reduce((s,r)=>s+r[n],0):null;
 const totals=Object.fromEntries(Object.entries(metrics).map(([k,n])=>[k,sum(n)]));
 const {revenue,cost}=totals;
 return {source:"iikoCloud",organizationId,period:{start,end},currency,taxBasis,rows:report.data.length,...totals,availableFields:names,foodCost:revenue>0&&cost!==null?cost/revenue*100:null,payroll:null,rent:null,otherExpenses:null,operatingProfit:null};
 }});
}
