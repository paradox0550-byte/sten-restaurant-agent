import {providerCatalog} from "../integrations/provider-registry.js";
export function createIntegrationHub({pool,actor}){
 if(!actor?.id||!actor.tenantId||!["owner","admin"].includes(actor.role))throw Object.assign(Error("Доступ запрещён"),{status:403});
 const {id,tenantId}=actor;
 async function transaction(work){
 const c=await pool.connect();let discard;
 try{await c.query("BEGIN");await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[tenantId,id]);
 const member=await c.query("SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=$1 AND auth_user_id=$2 AND status='active' AND role IN ('owner','admin')",[tenantId,id]);
 if(member.rowCount!==1)throw Object.assign(Error("Доступ запрещён"),{status:403});
 const result=await work(c);await c.query("COMMIT");return result;
 }catch(e){try{await c.query("ROLLBACK");}catch(r){discard=r;}throw e;}finally{c.release(discard);}
 }
 return Object.freeze({
 list:()=>transaction(async c=>{const rows=(await c.query("SELECT provider,enabled FROM dumich_connect.preferences WHERE tenant_id=$1",[tenantId])).rows;const prefs=new Map(rows.map(r=>[r.provider,r.enabled]));return {providers:providerCatalog.map(p=>({...p,requested:prefs.get(p.id)===true,configured:false,authorization:"not_checked",connectivity:"not_checked",adapter:"not_registered"}))};}),
 setPreference:(provider,enabled)=>{if(!providerCatalog.some(p=>p.id===provider)||typeof enabled!=="boolean")throw Object.assign(Error("Некорректная настройка"),{status:400});return transaction(async c=>{await c.query("SELECT dumich_connect.set_preference($1,$2)",[provider,enabled]);return {provider,requested:enabled};});}
 });
}
