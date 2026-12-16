export function buildManagementOverview({finance,guests,board,now=new Date()}){
 const number=v=>typeof v==="number"&&Number.isFinite(v)?v:null;
 const f=finance?{source:finance.source,objectId:finance.objectId,period:finance.period,currency:finance.currency,taxBasis:finance.taxBasis,revenue:number(finance.revenue),cost:number(finance.cost),foodCost:number(finance.foodCost),operatingProfit:number(finance.operatingProfit)}:null;
 const g=guests?{source:"local_import",period:{start:guests.start,end:guests.end},currency:guests.currency,guests:number(guests.guests),visits:number(guests.visits),repeatRate:number(guests.repeatRate),observedLtv:number(guests.observedLtv),scope:"not_verified"}:null;
 const b=board&&Array.isArray(board.tasks)?{source:"selected_board",boardId:board.id??board.boardId??null,loadedTasks:board.tasks.length,open:board.tasks.filter(t=>t.status!=="done").length,completed:board.tasks.filter(t=>t.status==="done").length,overdue:board.tasks.every(t=>t.status==="done"||Object.hasOwn(t,"dueAt"))?board.tasks.filter(t=>t.status!=="done"&&t.dueAt&&Date.parse(t.dueAt)<now.getTime()).length:null,coverage:"loaded_rows_only"}:null;
 return {finance:f,guests:g,operations:b,scope:"separate_sources_not_consolidated",generatedAt:now.toISOString(),limitations:["Периоды и объекты источников могут различаться.","Нет данных не означает ноль.","Локальные выгрузки не являются проверенными серверными данными."]};
}

/** A single object's saved daily finance journal; never merge currencies, tax bases or duplicate days. */
export function summarizeJournalFinance(data,{objectId,start,end}){
 const result={finance:null,days:0,records:0,reason:"empty"};
 if(!objectId||!Array.isArray(data?.records))return result;
 if(!Number.isSafeInteger(data.total)||data.total!==data.records.length)return {...result,reason:"truncated"};
 if(data.records.some(r=>r.objectId!==objectId||r.workDate<start||r.workDate>end))return {...result,reason:"scope"};
 const rows=data.records.filter(r=>r.status!=="archived");
 if(!rows.length)return result;
 const days=new Set(rows.map(r=>r.workDate)).size;
 const base={...result,days,records:rows.length};
 if(days!==rows.length)return {...base,reason:"duplicate"};
 const currencies=new Set(rows.map(r=>r.payload?.currency)),taxes=new Set(rows.map(r=>r.payload?.taxBasis));
 if(currencies.size!==1||taxes.size!==1||!["RUB","USD","EUR","GBP"].includes(rows[0].payload?.currency)||!["С НДС","Без НДС"].includes(rows[0].payload?.taxBasis))return {...base,reason:"basis"};
 const sum=k=>rows.every(r=>typeof r.payload?.[k]==="number"&&Number.isFinite(r.payload[k])&&r.payload[k]>=0)?rows.reduce((v,r)=>v+r.payload[k],0):null;
 const revenue=sum("revenue"),cost=sum("cost"),labor=sum("labor"),rent=sum("rent"),other=sum("other");
 const ratio=v=>v!=null&&revenue>0?v/revenue*100:null;
 const profit=[revenue,cost,labor,rent,other].every(v=>v!==null)?revenue-cost-labor-rent-other:null;
 return {...base,reason:"ok",finance:{source:"business_finance_journal",objectId,period:{start,end},currency:rows[0].payload.currency,taxBasis:rows[0].payload.taxBasis,revenue,cost,labor,payroll:labor,rent,otherExpenses:other,foodCost:ratio(cost),laborCost:ratio(labor),operatingProfit:profit}};
}
