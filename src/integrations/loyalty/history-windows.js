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
