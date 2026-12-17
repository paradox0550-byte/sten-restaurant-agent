// Closed calendar-day windows, oldest missing day first. Coverage is not inferred from receipts.
const valid=d=>typeof d==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
const shift=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
export function nextHistoryWindow({closedThrough,covered=[],historyDays=365,maxDays=7}){
 if(!valid(closedThrough)||!Number.isInteger(historyDays)||historyDays<1||historyDays>365||!Number.isInteger(maxDays)||maxDays<1||maxDays>31||!Array.isArray(covered))throw Error("invalid_history_window");
 const days=new Set(covered.filter(valid));
 const first=shift(closedThrough,1-historyDays);
 for(let start=first;start<=closedThrough;start=shift(start,1)){
  if(days.has(start))continue;
  let end=start;
  while(end<closedThrough&&end<shift(start,maxDays-1)&&!days.has(shift(end,1)))end=shift(end,1);
  return {start,end};
 }
 return null;
}

// Calendar-aligned historical target, including leap years.
export function calendarHistoryStart(closedThrough,previousYears=2){
 if(!valid(closedThrough)||!Number.isInteger(previousYears)||previousYears<0||previousYears>10)throw Error("invalid_history_window");
 return String(Number(closedThrough.slice(0,4))-previousYears).padStart(4,"0")+"-01-01";
}

// Prioritize the live rolling period. Older coverage is read in at most
// 365-day chunks, with one bounded provider request window per scheduler claim.
export async function planScheduledHistory({closedThrough,historyDays,coverage,backfillFrom,priorityFrom}){
 if(!valid(closedThrough)||!Number.isInteger(historyDays)||historyDays<1||historyDays>365)throw Error("invalid_history_window");
 const first=shift(closedThrough,1-historyDays);
 if(backfillFrom!==undefined&&(!valid(backfillFrom)||backfillFrom<"2024-01-01"||backfillFrom>closedThrough))throw Error("invalid_backfill_start");
 async function find(start,end){
  const covered=await coverage({start,end});
  if(!Array.isArray(covered))throw Object.assign(Error("INVALID_RESPONSE"),{code:"INVALID_RESPONSE"});
  const days=1+(Date.parse(end)-Date.parse(start))/86400000;
  return nextHistoryWindow({closedThrough:end,historyDays:days,covered,maxDays:backfillFrom?30:7});
 }
 const recent=await find(first,closedThrough);
 if(recent)return recent;
 if(backfillFrom){
  // Optional onboarding hint changes traversal order only. Always resume earlier gaps.
  const pivot=valid(priorityFrom)&&priorityFrom>backfillFrom&&priorityFrom<first?priorityFrom:backfillFrom;
  for(const [lo,hi] of [[pivot,first],[backfillFrom,pivot]])for(let start=lo;start<hi;){
   const end=shift(start,364)<hi?shift(start,364):shift(hi,-1);
   const missing=await find(start,end);
   if(missing)return missing;
   start=shift(end,1);
  }
 }
 return {start:closedThrough,end:closedThrough};
}
