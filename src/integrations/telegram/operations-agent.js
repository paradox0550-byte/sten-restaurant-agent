// Deterministic triage. No external model or private-chat collection.
const rules=[
 ["safety",/пожар|задымлен|утечк[аи] газ|отравлен|травм/iu,15],
 ["engineering",/сломал|не работает|протеч|авари|неисправ/iu,60],
 ["kitchen",/стоп.лист|просроч|температур|брак|недовес/iu,60],
 ["service",/жалоб|гость недоволен|долгое ожидание|возврат/iu,60],
 ["warehouse",/недостач|не привез|поставк|закончились/iu,120],
 ["people",/не вышел|опоздал|нехватка персонала/iu,120],
 ["bar",/бар.*(нет|сломал|законч)|кофемашин/iu,60]
];
export function classifyOperationalMessage(text){
 if(typeof text!=="string"||!text.trim())return null;
 const matches=rules.filter(([,pattern])=>pattern.test(text));
 if(!matches.length)return null;
 const [department,,minutes]=matches[0];
 return {department,priority:department==="safety"?"urgent":"normal",minutes,requiresReview:true,ambiguous:matches.length>1};
}
export function normalizeTelegramUpdate(update,allowedChats){
 if(!Number.isSafeInteger(update?.update_id)||update.update_id<0)return null;
 const msg=update.message;
 if(!msg||!["group","supergroup"].includes(msg.chat?.type)||!allowedChats.has(String(msg.chat.id))||msg.from?.is_bot||!Number.isSafeInteger(msg.message_id))return null;
 const text=typeof msg.text==="string"?msg.text:typeof msg.caption==="string"?msg.caption:"";
 const issue=classifyOperationalMessage(text.slice(0,4000));
 if(!issue)return null;
 return {updateId:String(update.update_id),chatId:String(msg.chat.id),messageId:String(msg.message_id),...issue};
}
export function buildOperationalReport(tasks,now=new Date()){
 const timestamp=now.getTime();
 const departments={};let open=0,overdue=0,completed=0;
 for(const task of tasks){
 const key=task.department;
 if(!Object.hasOwn(departments,key))Object.defineProperty(departments,key,{value:{open:0,overdue:0,completed:0},enumerable:true});
 const d=departments[key];
 if(task.status==="done"){completed++;d.completed++;continue;}
 open++;d.open++;
 if(task.dueAt&&Date.parse(task.dueAt)<timestamp){overdue++;d.overdue++;}
 }
 return {open,overdue,completed,departments};
}
export function planEscalations(tasks,now=new Date()){
 return tasks.filter(t=>t.status!=="done"&&t.dueAt&&Date.parse(t.dueAt)<=now.getTime()).map(t=>({taskId:t.id,department:t.department,level:now.getTime()-Date.parse(t.dueAt)>=3600000?"director":"manager",dedupKey:t.id+":"+ (now.getTime()-Date.parse(t.dueAt)>=3600000?"director":"manager")}));
}
