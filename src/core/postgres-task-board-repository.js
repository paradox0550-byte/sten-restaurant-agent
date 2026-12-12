import { randomUUID } from "node:crypto";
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
 const writable=()=>{if(!["owner","admin","manager"].includes(role))throw Error("Недостаточно прав");};
 const titleOf=v=>{if(typeof v!=="string"||!v.trim()||v.trim().length>200)throw Error("Некорректное название");return v.trim();};
 async function audit(c,event,metadata){await c.query("INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES($1,$2,now(),$3,'success',$4::jsonb)",[tenantId,event,id,JSON.stringify(metadata)]);}
 async function access(c,boardId,ownerOnly=false){
  const r=await c.query("SELECT role FROM dumich_tasks.members WHERE tenant_id=$1 AND board_id=$2 AND actor_id=$3",[tenantId,boardId,id]);
  if(!r.rows.some(x=>x.role==="owner"||(!ownerOnly&&x.role==="editor")))throw Error("Недостаточно прав");
 }
 return Object.freeze({
  createBoard:({title})=>{writable();title=titleOf(title);return transaction(async c=>{
   const boardId=randomUUID();
   await c.query("INSERT INTO dumich_tasks.boards(tenant_id,board_id,title) VALUES($1,$2,$3)",[tenantId,boardId,title]);
   await c.query("INSERT INTO dumich_tasks.members(tenant_id,board_id,actor_id,slot,role) VALUES($1,$2,$3,1,'owner')",[tenantId,boardId,id]);
   await audit(c,"board.create",{boardId});return {id:boardId,title};
  });},
  createTask:({boardId,title,assigneeId=null})=>{writable();title=titleOf(title);return transaction(async c=>{
   await access(c,boardId);const taskId=randomUUID();
   await c.query("INSERT INTO dumich_tasks.tasks(tenant_id,board_id,task_id,title,assignee_id) VALUES($1,$2,$3,$4,$5)",[tenantId,boardId,taskId,title,assigneeId]);
   await audit(c,"task.create",{boardId,taskId});return {id:taskId,title,status:"new"};
  });},
  addMember:({boardId,actorId,memberRole})=>{writable();if(typeof actorId!=="string"||!actorId.trim()||!["editor","viewer"].includes(memberRole))throw Error("Некорректный участник");return transaction(async c=>{
   await access(c,boardId,true);
   await c.query("SELECT board_id FROM dumich_tasks.boards WHERE tenant_id=$1 AND board_id=$2 FOR UPDATE",[tenantId,boardId]);
   const r=await c.query("INSERT INTO dumich_tasks.members(tenant_id,board_id,actor_id,slot,role) SELECT $1,$2,$3,s,$4 FROM generate_series(2,5) s WHERE EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=$1 AND auth_user_id=$3 AND status='active') AND NOT EXISTS(SELECT 1 FROM dumich_tasks.members WHERE tenant_id=$1 AND board_id=$2 AND slot=s) ORDER BY s LIMIT 1 RETURNING slot",[tenantId,boardId,actorId,memberRole]);
   if(r.rowCount!==1)throw Error("Нет свободного места или сотрудник недоступен");
   await audit(c,"board.member.add",{boardId,actorId,memberRole});return {actorId,role:memberRole};
  });},
  changeMember:({boardId,actorId,memberRole})=>{writable();if(!["editor","viewer","remove"].includes(memberRole))throw Error("Некорректная роль");return transaction(async c=>{
   await c.query("SELECT board_id FROM dumich_tasks.boards WHERE tenant_id=$1 AND board_id=$2 FOR UPDATE",[tenantId,boardId]);
   await access(c,boardId,true);
   const target=await c.query("SELECT role FROM dumich_tasks.members WHERE tenant_id=$1 AND board_id=$2 AND actor_id=$3 AND slot>1 FOR UPDATE",[tenantId,boardId,actorId]);
   if(target.rowCount!==1)throw Error("Участник недоступен");
   if(memberRole==="remove"){
    await c.query("UPDATE dumich_tasks.tasks SET assignee_id=NULL,revision=revision+1 WHERE tenant_id=$1 AND board_id=$2 AND assignee_id=$3",[tenantId,boardId,actorId]);
    await c.query("DELETE FROM dumich_tasks.members WHERE tenant_id=$1 AND board_id=$2 AND actor_id=$3 AND slot>1",[tenantId,boardId,actorId]);
   }else await c.query("UPDATE dumich_tasks.members SET role=$4 WHERE tenant_id=$1 AND board_id=$2 AND actor_id=$3 AND slot>1",[tenantId,boardId,actorId,memberRole]);
   await audit(c,"board.member.change",{boardId,actorId,memberRole});return {actorId,role:memberRole};
  });},
  detail:({boardId})=>transaction(async c=>{
   const b=await c.query("SELECT b.board_id AS id,b.title,m.role FROM dumich_tasks.boards b JOIN dumich_tasks.members m USING(tenant_id,board_id) WHERE b.tenant_id=$1 AND b.board_id=$2 AND m.actor_id=$3",[tenantId,boardId,id]);
   if(b.rowCount!==1)throw Error("Доска недоступна");
   const tasks=await c.query("SELECT task_id AS id,title,status,assignee_id AS \"assigneeId\",revision FROM dumich_tasks.tasks WHERE tenant_id=$1 AND board_id=$2 ORDER BY created_at,task_id LIMIT 500",[tenantId,boardId]);
   const members=await c.query("SELECT actor_id AS \"actorId\",role FROM dumich_tasks.members WHERE tenant_id=$1 AND board_id=$2 ORDER BY slot",[tenantId,boardId]);
   return {...b.rows[0],tasks:tasks.rows,members:members.rows};
  }),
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
