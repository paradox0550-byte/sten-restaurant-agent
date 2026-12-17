import {parsePrivateCommand,notificationsEnabled} from "./connect-notifications.js";
import {createHash,randomBytes} from "node:crypto";
import {boundedFetch,createConnectRuntime,errorCode} from "./connect-runtime.js";
import {normalizeTelegramUpdate} from "./telegram/operations-agent.js";
import {captureTaskReply,replyStorageEnabled} from "./telegram/task-reply-storage.js";
import {canSendGroupText} from "./telegram/operations-gateway.js";
import {isGroupTaskCommand,groupTaskCallback,handleGroupTask,handlePrivateTask,registrationUpdate,handleRegistration} from "./telegram/group-tasks.js";
const fail=(code,status)=>Object.assign(Error(code),{code,status});
const cardsEnabled=e=>e.DUMICH_DEPLOYMENT_ENV==="dev"&&e.DUMICH_TELEGRAM_CARDS_ENABLED==="true"&&e.DUMICH_TELEGRAM_DISPATCH_ENABLED==="true"&&e.DUMICH_TELEGRAM_MULTI_CHAT_ENABLED==="true";
const externalActionsEnabled=e=>e.DUMICH_DEPLOYMENT_ENV==="dev"&&e.DUMICH_TELEGRAM_EXTERNAL_TASKS_ENABLED==="true"&&e.DUMICH_TELEGRAM_DISPATCH_ENABLED==="true"&&e.DUMICH_TELEGRAM_MULTI_CHAT_ENABLED==="true";
const acceptsUpdate=(info,kind)=>{
 const types=info.allowed_updates;
 // Telegram omits the optional list for its default subscription.
 return types===undefined||Array.isArray(types)&&(!types.length||types.includes(kind));
};
const digest=s=>createHash("sha256").update(s).digest("hex");
const isUuid=s=>typeof s==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s);
export function webhookUrl(base,id){
 if(!isUuid(id))throw fail("invalid_connection",400);
 let u;try{u=new URL(base);}catch{throw fail("webhook_base_unavailable",503);}
 if(u.protocol!=="https:"||u.username||u.password||u.search||u.hash||u.port||u.pathname!=="/")throw fail("webhook_base_unavailable",503);
 return u.origin+"/webhooks/telegram/"+id;
}
async function bindingTx(pool,actor,args){
 const c=await pool.connect();let discard;
 try{
 await c.query("BEGIN");
 await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[actor.tenantId,actor.id]);
 await c.query("SELECT dumich_connect.bind_telegram($1::uuid,$2::bigint,$3,$4,$5,$6)",args);
 await c.query("COMMIT");
 }catch(e){try{await c.query("ROLLBACK");}catch(r){discard=r;}throw e;}finally{c.release(discard);}
}
export async function activateTelegramWebhook({inspect=false,pool,actor,env,id,revision,fetchImpl=globalThis.fetch,runtime=createConnectRuntime({pool,actor,env}),bind=(...args)=>bindingTx(pool,actor,args)}){
 if(env.DUMICH_CONNECT_TELEGRAM_ENABLED!=="true"||env.DUMICH_TELEGRAM_ENABLED!=="true")throw fail("feature_disabled",503);
 if(!Number.isSafeInteger(revision)||revision<1)throw fail("invalid_revision",400);
 const url=webhookUrl(env.DUMICH_CONNECT_WEBHOOK_BASE_URL,id);
 const guarded=boundedFetch(fetchImpl);
 return runtime.withActiveConnection(id,"telegram",async({row,credentials,assertCurrent})=>{
  if(Number(row.revision)!==revision)throw fail("revision_changed",409);
  const token=credentials.token;
  if(typeof token!=="string"||!/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(token))throw fail("AUTH_DENIED",403);
  const call=async(method,body)=>{
   const response=await guarded("https://api.telegram.org/bot"+token+"/"+method,{method:body?"POST":"GET",...(body?{headers:{"content-type":"application/json"},body:JSON.stringify(body)}:{})});
   const data=await response.json();if(data?.ok!==true)throw fail("INVALID_RESPONSE",502);return data.result;
  };
  const bot=await call("getMe");
  if(bot?.is_bot!==true||!Number.isSafeInteger(bot.id)||bot.id<=0)throw fail("INVALID_RESPONSE",502);
  const member=await call("getChatMember",{chat_id:row.external_id,user_id:bot.id});
  const readable=["administrator","creator"].includes(member?.status)||(member?.status==="member"&&bot.can_read_all_group_messages===true);
  const existing=await call("getWebhookInfo");
  if(typeof existing?.url!=="string")throw fail("INVALID_RESPONSE",502);
  if(inspect){
   const accepts=kind=>acceptsUpdate(existing,kind);
   const callbacksRequired=cardsEnabled(env)||externalActionsEnabled(env);
   return {probe:true,verified:readable&&existing.url===url&&accepts("message")&&(!callbacksRequired||accepts("callback_query")),telegram:{
    readable,route:existing.url===url?"matched":existing.url?"other":"missing",
    messages:accepts("message"),callbacks:accepts("callback_query"),
    pending:Number.isSafeInteger(existing.pending_update_count)?existing.pending_update_count:null,
    previousError:!!existing.last_error_date
   }};
  }
  if(!readable)throw fail("PERMISSION_UNVERIFIED",403);
  if(existing.url&&existing.url!==url)throw fail("webhook_already_in_use",409);
  const secret=randomBytes(32).toString("base64url"),hash=digest(secret),botId=String(bot.id);
  await bind(id,revision,botId,hash,"reserve",null);
  try{
   await assertCurrent();
   if(await call("setWebhook",{url,secret_token:secret,allowed_updates:(cardsEnabled(env)||externalActionsEnabled(env))?["message","callback_query"]:["message"],drop_pending_updates:false})!==true)throw fail("INVALID_RESPONSE",502);
   await bind(id,revision,botId,hash,"active",null);
   return {ok:true,webhook:"registered",messageAccess:"bot_privacy_checked"};
  }catch(e){
   try{await bind(id,revision,botId,hash,"error",errorCode(e));}catch{}
   throw fail("telegram_activation_unconfirmed",503);
  }
 });
}

async function withDirectorBot({pool,id,env,ctx,runtimeFactory=createConnectRuntime,fetchImpl=globalThis.fetch},work){
  const runtime=runtimeFactory({pool,actor:{tenantId:ctx.tenant,id:ctx.actor,role:"owner"},env});
  return runtime.withActiveConnection(id,"telegram",async({row,credentials,assertCurrent})=>{
   if(row.tenant_id!==ctx.tenant||String(row.revision)!==ctx.revision||typeof credentials.token!=="string"||credentials.token.split(":")[0]!==ctx.bot||!/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(credentials.token))throw Error("connection_changed");
   const fetch=boundedFetch(fetchImpl),call=async(method,body)=>{
    const response=await fetch("https://api.telegram.org/bot"+credentials.token+"/"+method,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body||{})});
    const data=await response.json();if(data?.ok!==true)throw Error("telegram_rejected");return data.result;
   };
   const me=await call("getMe"),info=await call("getWebhookInfo");
   if(me?.is_bot!==true||String(me.id)!==ctx.bot||info?.url!==webhookUrl(env.DUMICH_CONNECT_WEBHOOK_BASE_URL,id))throw Error("webhook_mismatch");
   return work({me,info,call,assertCurrent});
  });
}

// Only an authenticated director's draft can repair a legacy message-only subscription.
// Telegram needs the original webhook secret again. Only its digest is stored in the database.
export async function ensureTelegramTaskDelivery(options){
 const {id,secret,env,chat,outcome}=options;
 if(!externalActionsEnabled(env)||!notificationsEnabled(env))return false;
 try{
  return await withDirectorBot(options,async({me,info,call,assertCurrent})=>{
   const member=await call("getChatMember",{chat_id:chat,user_id:me.id});
   if(member?.user?.id!==me.id||member.user.is_bot!==true||!await canSendGroupText(member,chat,call)){
    outcome("task_write_denied");return false;
   }
   if(!acceptsUpdate(info,"message"))return false;
   if(!acceptsUpdate(info,"callback_query")){
    outcome("task_callbacks_missing");
    if(info.has_custom_certificate||!Array.isArray(info.allowed_updates))return false;
    await assertCurrent();
    const url=webhookUrl(env.DUMICH_CONNECT_WEBHOOK_BASE_URL,id);
    const ok=await call("setWebhook",{url,secret_token:secret,allowed_updates:[...info.allowed_updates,"callback_query"],
     ...(info.max_connections?{max_connections:info.max_connections}:{}),drop_pending_updates:false});
    if(ok!==true)return false;
    const updated=await call("getWebhookInfo");
    if(updated?.url!==url||!acceptsUpdate(updated,"message")||!acceptsUpdate(updated,"callback_query"))return false;
    outcome("task_callbacks_restored");
   }
   return true;
  });
 }catch{return false;}
}

// Configure only the verified director's private chat and explicitly bound groups.
// Keep existing webhook, token, opt-ins and other chats untouched.
const directorCommands=[{command:"task",description:"Новое поручение"},{command:"help",description:"Как назначать поручения"},{command:"setup",description:"Настроить и проверить бота"},{command:"stop",description:"Отключить личные уведомления"}];
const groupCommands=[{command:"register",description:"Регистрация сотрудника без username"},{command:"help",description:"Как работать с поручениями"}];
const directorHelp=["Dumich COO · Помощник директора","Напишите поручение: #ТЕД Ирина, завтра до 12:00 проверить меню.","Хештеги: #ТЕД, #Дельта, #Бистро, #ГрандФуд, #Фарш, #Азия.","Проверьте черновик и нажмите «Подтвердить и отправить».","Для сотрудников без username: /register в рабочей группе.","/setup — настройка и диагностика; /stop — отключить личные уведомления."].join("\n");
export async function setupDirectorBot({pool,id,secret,update,json,env,runtimeFactory=createConnectRuntime,fetchImpl=globalThis.fetch}){
 const m=update?.message;
 if(m?.chat?.type!=="private"||m.from?.is_bot!==false||!Number.isSafeInteger(m.from.id)||m.from.id<=0||m.chat.id!==m.from.id||m.sender_chat||typeof m.text!=="string")return json({ok:true});
 const command=/^\/(setup|help|start)(?:@DumichBot)?$/i.exec(m.text.trim());if(!command)return json({ok:true});
 const sender=String(m.from.id);
 const routes=(await pool.query("SELECT dumich_connect.private_task_routes($1::uuid,$2,$3) AS result",[id,digest(secret),sender])).rows[0]?.result;
 if(!Array.isArray(routes)||!routes.length)return json({ok:true});
 if(command[1].toLowerCase()!=="setup")return json({method:"sendMessage",chat_id:sender,text:directorHelp});
 const first=routes[0],ctx=(await pool.query("SELECT dumich_connect.group_task_context($1::uuid,$2,$3,$4,$5) AS result",[id,digest(secret),first.chat,sender,first.nick])).rows[0]?.result;
 if(!ctx||ctx.bot!==first.bot||ctx.objectName!==first.objectName)return json({ok:true});
 const groups=[...new Map(routes.map(r=>[r.chat,r])).values()];
 if(groups.length>20||groups.some(r=>r.bot!==ctx.bot||!/^-[0-9]{1,20}$/.test(r.chat)))return json({ok:true});
 const reply=text=>json({method:"sendMessage",chat_id:sender,text});
 try{
  const result=await withDirectorBot({pool,id,env,ctx,runtimeFactory,fetchImpl},async({me,info,call,assertCurrent})=>{
   const accepts=kind=>acceptsUpdate(info,kind);
   const lines=["Dumich COO · Настройка Telegram","Webhook: совпадает","Входящие сообщения: "+(accepts("message")===true?"разрешены":accepts("message")===false?"не разрешены":"не подтверждено"),"Кнопки: "+(accepts("callback_query")===true?"разрешены":accepts("callback_query")===false?"не разрешены":"не подтверждено")];
   await assertCurrent();
   const privateScope={type:"chat",chat_id:Number(sender)};
   if(await call("setMyCommands",{scope:privateScope,commands:directorCommands})!==true)throw Error("menu_rejected");
   const actual=await call("getMyCommands",{scope:privateScope});
   const menuOk=(a,b)=>Array.isArray(a)&&a.length===b.length&&b.every((v,i)=>a[i]?.command===v.command&&a[i]?.description===v.description);
   lines.push("Личное меню: "+(menuOk(actual,directorCommands)?"настроено":"не подтверждено"));
   for(const route of groups){
    // Revalidate each group before any Telegram change.
    const live=(await pool.query("SELECT dumich_connect.group_task_context($1::uuid,$2,$3,$4,$5) AS result",[id,digest(secret),route.chat,sender,route.nick])).rows[0]?.result;
    if(!live||live.tenant!==ctx.tenant||live.bot!==ctx.bot||live.revision!==ctx.revision||live.objectName!==route.objectName){lines.push(route.objectName+": маршрут изменён");continue;}
    try{
     const member=await call("getChatMember",{chat_id:route.chat,user_id:me.id});
     const admin=["administrator","creator"].includes(member?.status),readable=admin||member?.status==="member"&&me.can_read_all_group_messages===true;
     const writable=await canSendGroupText(member,route.chat,call);
     if(!writable){lines.push(route.objectName+": бот не может писать");continue;}
     await assertCurrent();
     const scope={type:"chat",chat_id:Number(route.chat)};
     const ok=await call("setMyCommands",{scope,commands:groupCommands});
     const installed=ok===true&&menuOk(await call("getMyCommands",{scope}),groupCommands);
     lines.push(route.objectName+": меню "+(installed?"настроено":"не подтверждено")+", "+(readable?"чтение группы разрешено":"чтение ограничено")+", "+(admin?"администратор":"не администратор"));
    }catch{lines.push(route.objectName+": не удалось проверить или настроить меню");}
   }
   if(accepts("callback_query")!==true||accepts("message")!==true)lines.push("При подготовке нового поручения бот проверит подписку на кнопки.");
   lines.push("Для проверки отправьте поручение в личном чате. Реальная доставка подтверждается отдельно.");
   return lines.join("\n");
  });
  return reply(result);
 }catch{return reply("Не удалось завершить настройку Telegram. Проверьте подключение в кабинете Dumich COO. Токен и webhook не изменены.");}
}

export async function connectedTelegramWebhook({request,pool,env,json,readJson,id,log=console.info,ensureTaskDelivery=ensureTelegramTaskDelivery}){
 // Only fixed outcome names. Never log the body, sender, chat, bot, URL, or credentials.
 const outcome=value=>{if(env.DUMICH_DEPLOYMENT_ENV==="dev")log("telegram webhook "+value);};
 if(env.DUMICH_CONNECT_ENABLED!=="true"||env.DUMICH_CONNECT_TELEGRAM_ENABLED!=="true"||env.DUMICH_TELEGRAM_ENABLED!=="true")return json({error:"feature_disabled"},503);
 if(request.method!=="POST")return json({error:"method_not_allowed"},405);
 const secret=request.headers.get("x-telegram-bot-api-secret-token")||"";
 if(!isUuid(id)||! /^[A-Za-z0-9_-]{43}$/.test(secret))return json({error:"forbidden"},403);
 try{
 const update=await readJson(request,262144);
 const taskOptions={pool,id,secret,update,json,outcome,ready:(ctx,chat)=>ensureTaskDelivery({pool,id,secret,env,ctx,chat,outcome})};
 if(registrationUpdate(update))return externalActionsEnabled(env)&&notificationsEnabled(env)?await handleRegistration({pool,id,secret,update,json}):json({ok:true});
 if(groupTaskCallback(update?.callback_query)){
  if(!externalActionsEnabled(env)||!notificationsEnabled(env)){outcome("task_disabled");return json({ok:true});}
  outcome("task_callback");
  return await handleGroupTask(taskOptions);
 }
 if(update?.callback_query){
  const external=update.callback_query;
  if(typeof external.data==="string"&&external.data.startsWith("d2:")){
   if(!externalActionsEnabled(env))return json({ok:true});
   const m=external.message,ref=/^d2:(accept|delay|done):([0-9a-f-]{36}):([0-9]{1,9})$/.exec(external.data);
   if(!ref||!isUuid(ref[2])||typeof external.id!=="string"||!/^[-_a-zA-Z0-9]{1,128}$/.test(external.id)||
     !["group","supergroup"].includes(m?.chat?.type)||m?.from?.is_bot!==true||external.from?.is_bot!==false||
     ![external.from?.id,m.from?.id,m.chat.id,m.message_id,update.update_id].every(Number.isSafeInteger)||
     m.chat.id>=0||external.from.id<=0||m.message_id<=0||update.update_id<0)return json({ok:true});
   const nick=typeof external.from.username==="string"?external.from.username.slice(0,32):null;
   const label=[external.from.first_name,external.from.last_name].filter(x=>typeof x==="string").join(" ").slice(0,200);
   const args=[id,digest(secret),String(m.chat.id),String(m.message_id),String(m.from.id),String(external.from.id),nick,label,ref[2],Number(ref[3]),ref[1],String(update.update_id)];
   const result=(await pool.query("SELECT dumich_connect.capture_external_action($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) AS result",args)).rows[0]?.result;
   if(!["recorded","duplicate"].includes(result))return json({ok:true});
   outcome("external_callback_"+result);
   return json({method:"answerCallbackQuery",callback_query_id:external.id,show_alert:ref[1]==="delay"&&result==="recorded",text:result==="duplicate"?"Ответ уже зафиксирован":ref[1]==="delay"?"Запрос записан. Ответьте на поручение в группе: новый срок и причина. Руководитель согласует перенос.":ref[1]==="done"?"Результат ожидает проверки руководителем.":"Ответ передан руководителю."});
  }
  if(!cardsEnabled(env))return json({ok:true});
  const q=update.callback_query,m=q.message,ref=typeof q.data==="string"&&/^d1:(start|review):([0-9a-f-]{36}):([0-9]{1,9})$/.exec(q.data);
  if(!ref||!isUuid(ref[2])||typeof q.id!=="string"||!/^[-_a-zA-Z0-9]{1,128}$/.test(q.id)||
    !["group","supergroup"].includes(m?.chat?.type)||m?.from?.is_bot!==true||q.from?.is_bot!==false||
    ![q.from?.id,m.from?.id,m.chat.id,m.message_id,update.update_id].every(Number.isSafeInteger)||
    m.chat.id>=0||q.from.id<=0||m.message_id<=0||update.update_id<0)return json({ok:true});
  const args=[id,digest(secret),String(m.chat.id),String(m.message_id),String(m.from.id),String(q.from.id),ref[2],Number(ref[3]),ref[1],String(update.update_id),digest(q.id)];
  const client=await pool.connect();let discard,status;
  try{
   await client.query("BEGIN");
   const refData=(await client.query("SELECT dumich_connect.card_transition($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS result",args)).rows[0]?.result;
   status=refData?.outcome;
   if(status==="authorized"){
    await client.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[refData.tenant,refData.actor]);
    await client.query("SELECT dumich_tasks.move_task($1::uuid,$2::uuid,$3,$4::bigint)",[refData.board,ref[2],ref[1]==="start"?"in_progress":"review",Number(ref[3])]);
    status="changed";
   }
   await client.query("COMMIT");
  }catch(e){try{await client.query("ROLLBACK");}catch(err){discard=err;}if(e.code==="42501")status="stale";else throw e;}
  finally{client.release(discard);}
  if(!["changed","stale","duplicate"].includes(status))return json({ok:true});
  outcome("callback_"+status);
  // Telegram supports answering the callback in the authenticated webhook response.
  return json({method:"answerCallbackQuery",callback_query_id:q.id,text:status==="changed"?"Статус изменён в DUMICH":status==="duplicate"?"Уже обработано":"Проверьте доступ и актуальный статус"});
 }
 if(update?.message?.chat?.type==="private"){
  const cmd=notificationsEnabled(env)?parsePrivateCommand(update):null;
  if(cmd){await pool.query("SELECT dumich_connect.notify_private($1::uuid,$2,$3,$4,$5)",[id,digest(secret),cmd.chatId,cmd.codeDigest,cmd.operation]);return json({ok:true});}
  if(externalActionsEnabled(env)&&notificationsEnabled(env)&&typeof update.message.text==="string"&&/^\/(setup|help|start)(?:@DumichBot)?$/i.test(update.message.text.trim()))return await setupDirectorBot({pool,id,secret,update,json,env});
  return externalActionsEnabled(env)&&notificationsEnabled(env)?await handlePrivateTask(taskOptions):json({ok:true});
 }
 if(externalActionsEnabled(env)&&notificationsEnabled(env)&&["group","supergroup"].includes(update?.message?.chat?.type)&&/^\/help(?:@DumichBot)?$/i.test(update.message.text||"")&&update.message.from?.is_bot===false&&!update.message.sender_chat&&Number.isSafeInteger(update.message.chat.id)&&update.message.chat.id<0){
  const ch=String(update.message.chat.id),ctx=(await pool.query("SELECT dumich_connect.registration_context($1::uuid,$2,$3) AS result",[id,digest(secret),ch])).rows[0]?.result;
  if(!ctx)return json({ok:true});
  return json({method:"sendMessage",chat_id:ch,text:"Dumich COO · Рабочие поручения. При получении задачи нажмите «Принял», при необходимости «Перенос срока», по завершении «Готово». Сотрудники без @username: /register. Поручения назначает и подтверждает руководитель."});
 }
 if(isGroupTaskCommand(update?.message)&&["group","supergroup"].includes(update.message.chat?.type)){
  const m=update.message;
  if(Number.isSafeInteger(m.chat.id)&&m.chat.id<0&&Number.isSafeInteger(m.message_id)&&m.message_id>0&&Number.isSafeInteger(update.update_id)&&update.update_id>=0&&m.from?.is_bot===false&&!m.sender_chat){
   await pool.query("SELECT dumich_connect.accept_telegram($1::uuid,$2,$3,$4,$5,$6,$7) AS accepted",[id,digest(secret),String(m.chat.id),String(m.message_id),String(update.update_id),null,null]);
  }
  return externalActionsEnabled(env)&&notificationsEnabled(env)?await handleGroupTask(taskOptions):json({ok:true});
 }
 if(replyStorageEnabled(env)){try{await captureTaskReply({pool,env,id,secret,update});}catch{outcome("reply_capture_failed");return json({error:"reply_capture_unavailable"},503);}}
 const chat=String(update?.message?.chat?.id??"");
 const item=normalizeTelegramUpdate(update,new Set([chat]));
 const msg=update?.message;
 if(!msg||!["group","supergroup"].includes(msg.chat?.type)||!Number.isSafeInteger(msg.chat?.id)||msg.chat.id>=0||msg.from?.is_bot||!Number.isSafeInteger(msg.message_id)||msg.message_id<=0||!Number.isSafeInteger(update.update_id)||update.update_id<0){
  if(["group","supergroup"].includes(msg?.chat?.type))outcome("group_filtered");
  return json({ok:true});
 }
 // NULL classification updates only the group high-water mark, not the issue inbox.
 const result=await pool.query("SELECT dumich_connect.accept_telegram($1::uuid,$2,$3,$4,$5,$6,$7) AS accepted",[id,digest(secret),chat,String(msg.message_id),String(update.update_id),item?.department??null,item?.priority??null]);
 outcome(result.rows[0]?.accepted===true?(item?"accepted_or_duplicate":"group_activity"):"binding_rejected");
 return json({ok:true});
 }catch{outcome("ingest_failed");return json({error:"telegram_ingest_failed"},503);}
}
