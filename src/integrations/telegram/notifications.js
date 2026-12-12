// Scheduler adapter contract: durable claim, revalidate, acknowledge or mark uncertain.
export function planNotifications(tasks,now=new Date()){
 const result=[];const ms=now.getTime();
 for(const t of tasks){
 if(t.status==="done"||!t.assigneeId)continue;
 const due=Date.parse(t.dueAt);const base={tenantId:t.tenantId,boardId:t.boardId,taskId:t.id};
 const add=(kind,recipient)=>{if(recipient)result.push({...base,kind,recipient,dedupKey:JSON.stringify([t.tenantId,t.boardId,t.id,kind,recipient,t.assignmentVersion??t.revision])});};
 add("assigned",t.assigneeId);
 if(Number.isFinite(due)){
 if(ms>=due-900000&&ms<due)add("reminder",t.assigneeId);
 if(ms>=due)add("overdue",t.assigneeId);
 if(ms>=due+3600000)add("escalation",t.directorId);
 }
 }
 return result;
}
export function dailyReport(tasks,{start,end,timezone}){
 const from=Date.parse(start),to=Date.parse(end);
 if(!Number.isFinite(from)||!Number.isFinite(to)||from>=to)throw Error("Invalid report period");
 new Intl.DateTimeFormat("ru",{timeZone:timezone});
 const totals={created:0,completed:0,open:0,overdue:0};
 for(const t of tasks){
 const created=Date.parse(t.createdAt),completed=Date.parse(t.completedAt),due=Date.parse(t.dueAt);
 if(!Number.isFinite(created)||created>=to)continue;
 if(created>=from)totals.created++;
 if(Number.isFinite(completed)&&completed>=from&&completed<to)totals.completed++;
 if(!Number.isFinite(completed)||completed>=to){totals.open++;if(Number.isFinite(due)&&due<to)totals.overdue++;}
 }
 return {start,end,timezone,...totals};
}
export function createTelegramSender({token,fetchImpl=fetch}){
 if(typeof token!=="string"||!/^\d+:[A-Za-z0-9_-]+$/.test(token))throw Error("Invalid bot configuration");
 return async function send({chatId,text}){
 if(typeof chatId!=="string"||!/^\d{1,20}$/.test(chatId)||typeof text!=="string"||!text.trim()||text.length>4000)throw Error("Invalid notification");
 let response;
 try{response=await fetchImpl("https://api.telegram.org/bot"+token+"/sendMessage",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:chatId,text,link_preview_options:{is_disabled:true}}),redirect:"error",signal:AbortSignal.timeout(10000)});}catch{return {status:"uncertain"};}
 const body=await response.json().catch(()=>null);
 if(response.ok&&body?.ok===true)return {status:"sent",messageId:String(body.result.message_id)};
 if(response.status===429)return {status:"retry",retryAfter:Math.max(1,Math.min(86400,Number(body?.parameters?.retry_after)||60))};
 return {status:response.status>=500?"uncertain":"failed"};
 };
}
export async function dispatchNotifications({store,send,limit=25}){
 if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error("Invalid batch size");
 const results=[];
 for(let i=0;i<limit;i++){
 const item=await store.claim();if(!item)break;
 const recipient=await store.resolveAuthorizedRecipient(item);
 if(!recipient?.optedIn||recipient.tenantId!==item.tenantId||recipient.actorId!==item.recipient){await store.finish(item,{status:"cancelled"});continue;}
 let result;try{result=await send({chatId:recipient.chatId,text:item.text});}catch{result={status:"uncertain"};}
 await store.finish(item,result);results.push({id:item.id,status:result.status});
 }
 return results;
}
