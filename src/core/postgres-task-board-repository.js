// Internal repository candidate. Mount only behind verified server authentication.
export function createPostgresTaskBoardRepository({pool,actor}){
 if(typeof pool?.connect!=="function" || !actor?.id || !actor.tenantId || !["owner","admin","manager","analyst","viewer"].includes(actor.role)) throw Error("Требуется доверенный контекст");
 const {id,tenantId,role}=actor;
 async function transaction(work){
  const c=await pool.connect();let discard;
  try{
   await c.query("BEGIN");
   await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[tenantId,id]);
   const membership=await c.query("SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=$1 AND auth_user_id=$2 AND role=$3 AND status='active'",[tenantId,id,role]);
   if(membership.rowCount!==1)throw Error("Доступ запрещён");
   const result=await work(c);
   await c.query("COMMIT");return result;
  }catch(e){try{await c.query("ROLLBACK");}catch(r){discard=r;}throw e;}finally{c.release(discard);}
 }
 return Object.freeze({
  list:()=>transaction(async c=>(await c.query("SELECT b.board_id AS id,b.title,m.role FROM dumich_tasks.boards b JOIN dumich_tasks.members m USING(tenant_id,board_id) WHERE b.tenant_id=$1 AND m.actor_id=$2 ORDER BY b.board_id LIMIT 100",[tenantId,id])).rows),
  move:({boardId,taskId,status,revision})=>{
   if(!["new","in_progress","review","done"].includes(status)||!Number.isSafeInteger(revision)||revision<0||role==="viewer"||role==="analyst")throw Error("Недопустимое изменение");
   return transaction(async c=>{
    const r=await c.query("UPDATE dumich_tasks.tasks t SET status=$5,revision=revision+1 WHERE t.tenant_id=$1 AND t.board_id=$2 AND t.task_id=$3 AND t.revision=$4 AND EXISTS(SELECT 1 FROM dumich_tasks.members m WHERE m.tenant_id=t.tenant_id AND m.board_id=t.board_id AND m.actor_id=$6 AND m.role IN ('owner','editor')) RETURNING task_id AS id,status,revision",[tenantId,boardId,taskId,revision,status,id]);
    if(r.rowCount!==1)throw Error("Задача недоступна или изменена");
    await c.query("INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES($1,'task.move',now(),$2,'success',$3::jsonb)",[tenantId,id,JSON.stringify({boardId,taskId,status,revision})]);
    return r.rows[0];
   });
  }
 });
}
