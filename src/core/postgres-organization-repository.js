// Organization registry: read-only administrative view, no synthetic records.
export function createOrganizationRepository({pool,actor}){
 if(!actor?.id||!actor.tenantId||!['owner','admin'].includes(actor.role))throw Error('Доступ запрещён');
 const {id,tenantId}=actor;
 return Object.freeze({async list(){
 const c=await pool.connect();let discard;
 try{
 await c.query('BEGIN READ ONLY');
 await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[tenantId,id]);
 const org=await c.query('SELECT tenant_id AS id,name FROM dumich_org.organizations WHERE tenant_id=$1',[tenantId]);
 const objects=await c.query('SELECT object_id AS id,name,kind,timezone,active FROM dumich_org.objects WHERE tenant_id=$1 ORDER BY name,object_id LIMIT 500',[tenantId]);
 await c.query('COMMIT');
 return {organization:org.rows[0]??null,objects:objects.rows};
 }catch(e){try{await c.query('ROLLBACK');}catch(r){discard=r;}throw e;}finally{c.release(discard);}
 }});
}
