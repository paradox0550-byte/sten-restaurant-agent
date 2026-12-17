import { createHash, randomUUID } from "node:crypto";
const digest=v=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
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
 const measure=async(c,boardId,taskId,revision,input)=>(await c.query("SELECT dumich_tasks.measure($1,$2,$3,$4::jsonb) AS result",[boardId,taskId,revision,JSON.stringify(input)])).rows[0].result;
 const writable=()=>{if(!["owner","admin","manager"].includes(role))throw Error("Недостаточно прав");};
 const titleOf=v=>{if(typeof v!=="string"||!v.trim()||v.trim().length>200)throw Error("Некорректное название");return v.trim();};
 return Object.freeze({
  dailyFlow:({objectId,boardIds,reportDate,timezone,asOf})=>transaction(async c=>{
   // Date boundaries are local midnights, not 24-hour offsets. RLS also
   // requires current board membership and the same object as at the event.
   const {rows}=await c.query(`SELECT event,count(*)::int AS n
    FROM dumich_tasks.lifecycle_events
    WHERE tenant_id=$1 AND object_id=$2::uuid AND board_id=ANY($3::uuid[])
    AND occurred_at>=($4::date::timestamp AT TIME ZONE $5)
    AND occurred_at<(($4::date+1)::timestamp AT TIME ZONE $5)
    AND occurred_at<=$6::timestamptz GROUP BY event`,[tenantId,objectId,boardIds,reportDate,timezone,asOf]);
   const counts={created:0,submitted:0,returned:0,completed:0,accepted:0};
   for(const {event,n} of rows){
    if(!Object.hasOwn(counts,event)||!Number.isSafeInteger(n)||n<0)throw Error("Invalid task history");
    counts[event]=n;
   }
   if(counts.accepted>counts.completed)throw Error("Invalid acceptance count");
   return {...counts,status:"observed_events",completeDayConfirmed:false};
  }),
  createBoard:({title})=>{writable();title=titleOf(title);return transaction(async c=>{
   const boardId=randomUUID();
   await c.query("SELECT dumich_tasks.create_board($1::uuid,$2)",[boardId,title]);return {id:boardId,title};
  });},
  createTask:({boardId,title,assigneeId=null,plan})=>{writable();title=titleOf(title);return transaction(async c=>{
   const taskId=randomUUID();
   if(plan){
    const {source,dueDate,criterion,priority}=plan;
    const board=await c.query(`SELECT 1 FROM dumich_tasks.boards b JOIN dumich_tasks.members m USING(tenant_id,board_id)
     WHERE b.tenant_id=$1 AND b.board_id=$2 AND m.actor_id=$3 AND m.role IN ('owner','editor')
     AND b.object_id IS NOT DISTINCT FROM $4::uuid AND EXISTS(SELECT 1 FROM jsonb_array_elements(dumich_tasks.people($2)) candidate
       WHERE candidate->>'actorId'=$5)`,[tenantId,boardId,id,plan.objectId,assigneeId]);
    if(board.rowCount!==1)throw Error("Доступ запрещён");
    if(source.kind==="message"){
     const found=await c.query(`SELECT 1 FROM public.dumich_conversation_messages
      WHERE tenant_id=$1 AND actor_id=$2 AND role='assistant' AND conversation_id=$3 AND id::text=$4`,
      [tenantId,id,source.conversationId,source.messageId]);
     if(found.rowCount!==1)throw Error("Доступ запрещён");
    }
    const key="decision."+digest([tenantId,id,boardId.toLowerCase(),source]);
    const fingerprint=digest([title,assigneeId,dueDate,criterion,priority,plan.objectId,...(plan.dispatch?[plan.dispatch.connectionId,plan.dispatch.chatId,plan.dispatch.revision]:[])]);
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[key]);
    const previous=(await c.query("SELECT task_id AS id,title,status,audit_data->>'digest' AS digest FROM dumich_tasks.tasks WHERE tenant_id=$1 AND board_id=$2 AND source_key=$3",[tenantId,boardId,key])).rows[0];
    if(previous)return {id:previous.id,status:previous.status,duplicate:true,conflict:previous.digest!==fingerprint};
    await c.query("SELECT set_config('app.task_plan',$1,true)",[JSON.stringify({task:taskId,board:boardId.toLowerCase(),key,digest:fingerprint,source:source.kind,dueDate,criterion,priority})]);
   }
   await c.query("SELECT dumich_tasks.create_task($1::uuid,$2::uuid,$3,$4)",[boardId,taskId,title,assigneeId]);
   if(plan?.source.kind==="deviation")await measure(c,boardId,taskId,0,plan.source);
   const delivery=plan?.dispatch?(await c.query("SELECT dumich_connect.enqueue_board_delivery($1::uuid,$2::uuid,$3::uuid,$4,$5::bigint) AS state",[boardId,taskId,plan.dispatch.connectionId,plan.dispatch.chatId,plan.dispatch.revision])).rows[0].state:null;
   return {id:taskId,title,status:"new",...(delivery?{delivery}:{})};
  });},
  invitation:({op,boardId,actorId,memberRole,token})=>transaction(async c=>{
   const {rows:[{result}]}=await c.query("SELECT dumich_tasks.invitation($1,$2::uuid,$3,$4,$5::uuid) AS result",[op,boardId,actorId,memberRole,token]);
   if(op!=="confirm")return result;
   await c.query("SELECT dumich_tasks.manage_member($1::uuid,$2,'add',$3)",[result.boardId,result.actorId,result.role]);
   return {state:"granted"};
  }),
  changeMember:({boardId,actorId,memberRole})=>{writable();if(!["editor","viewer","remove"].includes(memberRole))throw Error("Некорректная роль");return transaction(async c=>{
   await c.query("SELECT dumich_tasks.manage_member($1::uuid,$2,\'change\',$3)",[boardId,actorId,memberRole]);return {actorId,role:memberRole};
  });},
  editItem:({boardId,taskId=null,assigneeId=null,revision=null,objectId=null,operation})=>{writable();return transaction(async c=>{
   await c.query("SELECT dumich_tasks.edit_board_item($1::uuid,$2::uuid,$3,$4::bigint,$5::uuid,$6)",[boardId,taskId,assigneeId,revision,objectId,operation]);return {ok:true};
  });},
  importActionPlan:({boardId,rows})=>{writable();return transaction(async c=>{
   const r=await c.query("SELECT dumich_tasks.import_action_plan($1::uuid,$2::jsonb) AS result",[boardId,JSON.stringify(rows)]);return r.rows[0].result;
  });},
  reviewAudit:({boardId,taskId,revision,decision,evidence})=>{writable();return transaction(async c=>{
   const r=await c.query("SELECT dumich_tasks.accept_audit_task($1::uuid,$2::uuid,$3::bigint,$4,$5) AS revision",[boardId,taskId,revision,decision,evidence]);return {id:taskId,revision:r.rows[0].revision,status:decision==="accept"?"done":"in_progress"};
  });},
  telegram:({boardId})=>transaction(async c=>{const r=await c.query("SELECT dumich_connect.board_delivery_status($1::uuid) AS result",[boardId]);return r.rows[0].result;}),
  measure:({boardId,taskId,revision,observation})=>{writable();return transaction(c=>measure(c,boardId,taskId,revision,observation));},
  directory:()=>transaction(async c=>(await c.query("SELECT dumich_tasks.people(NULL) AS people")).rows[0].people),
  evidence:({boardId,taskId,revision})=>transaction(async c=>(await c.query("SELECT dumich_tasks.result_image($1,$2,$3) AS photo",[boardId,taskId,revision])).rows[0]?.photo),
  submit:({boardId,taskId,revision,note,photo})=>{
   writable();
   return transaction(async c=>{
    const args=[boardId,taskId,revision,note,photo?.width??null,photo?.height??null,photo?Buffer.from(photo.rgb,"base64"):null];
    const r=await c.query("SELECT dumich_tasks.submit_result($1,$2,$3,$4,$5,$6,$7) AS revision",args);
    return {id:taskId,status:"review",revision:r.rows[0].revision};
   });
  },
  detail:({boardId,includeMembers=true})=>transaction(async c=>{
   const b=await c.query("SELECT b.board_id AS id,b.title,b.object_id AS \"objectId\",m.role FROM dumich_tasks.boards b JOIN dumich_tasks.members m USING(tenant_id,board_id) WHERE b.tenant_id=$1 AND b.board_id=$2 AND m.actor_id=$3",[tenantId,boardId,id]);
   if(b.rowCount!==1)throw Error("Доска недоступна");
   const tasks=await c.query("SELECT task_id AS id,title,status,assignee_id AS \"assigneeId\",revision,due_at AS \"dueAt\",audit_data AS \"auditData\" FROM dumich_tasks.tasks WHERE tenant_id=$1 AND board_id=$2 ORDER BY created_at,task_id LIMIT 500",[tenantId,boardId]);
   if(!includeMembers)return {...b.rows[0],tasks:tasks.rows};
   const {rows:[{people}]}=await c.query("SELECT dumich_tasks.people($1::uuid) AS people",[boardId]);
   const members=people.map(m=>({...m,role:m.boardRole})).sort((a,b)=>a.slot-b.slot);
   return {...b.rows[0],tasks:tasks.rows,members};
  }),
  list:()=>transaction(async c=>(await c.query("SELECT b.board_id AS id,b.title,b.object_id AS \"objectId\",m.role FROM dumich_tasks.boards b JOIN dumich_tasks.members m USING(tenant_id,board_id) WHERE b.tenant_id=$1 AND m.actor_id=$2 ORDER BY b.board_id LIMIT 100",[tenantId,id])).rows),
  move:({boardId,taskId,status,revision})=>{
   if(!["new","in_progress","review","done"].includes(status)||!Number.isSafeInteger(revision)||revision<0||role==="viewer"||role==="analyst")throw Error("Недопустимое изменение");
   return transaction(async c=>{
    const r=await c.query("SELECT dumich_tasks.move_task($1::uuid,$2::uuid,$3,$4::bigint) AS revision",[boardId,taskId,status,revision]);
    if(r.rowCount!==1)throw Error("Задача недоступна или изменена");
    return {id:taskId,status,revision:r.rows[0].revision};
   });
  }
 });
}
