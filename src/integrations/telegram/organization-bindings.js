import {resolveTelegramChat} from "./chat-routing.js";
// Internal server-only reader. Actor identity must come from authenticated organization runtime.
// Existing connection records supply restaurant and chat IDs; webhook ownership is checked separately.
export async function resolveOrganizationTelegramChat({pool,actor,botId,chatId}){
 if(!actor?.id||!actor.tenantId||!["owner","admin"].includes(actor.role))return null;
 if(!/^\d{1,20}$/.test(String(botId))||!/^-[0-9]{1,20}$/.test(String(chatId)))return null;
 const client=await pool.connect();let discard;
 try{
  await client.query("BEGIN READ ONLY");
  await client.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[actor.tenantId,actor.id]);
  const {rows}=await client.query(`SELECT c.tenant_id AS "tenantId",c.object_id AS "objectId",c.connection_id AS "connectionId",w.bot_id AS "botId",c.external_id AS "chatId",c.enabled,true AS verified,t.enabled AS analyze,false AS publish
   FROM dumich_connect.connections c
   JOIN dumich_org.objects o ON o.tenant_id=c.tenant_id AND o.object_id=c.object_id
   JOIN dumich_connect.telegram_webhooks w ON w.tenant_id=c.tenant_id AND w.connection_id=c.connection_id
   JOIN dumich_telegram.chats t ON t.tenant_id=c.tenant_id AND t.chat_id=c.external_id
   WHERE c.tenant_id=$1 AND c.provider='telegram' AND c.state='verified' AND c.enabled AND o.active AND t.enabled AND t.notice_confirmed AND w.bot_id::text=$2 AND c.external_id=$3`,[actor.tenantId,String(botId),String(chatId)]);
  const result=resolveTelegramChat({botId,chatId,bindings:rows});
  await client.query("COMMIT");return result;
 }catch(e){try{await client.query("ROLLBACK");}catch(r){discard=r;}throw e;}finally{client.release(discard);}
}
