import {createPostgresTaskBoardRepository} from "../core/postgres-task-board-repository.js";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function handleTaskBoardRequest({request,path,actor,pool,json}){
 const parts=path.split("/").slice(3);
 const repo=createPostgresTaskBoardRepository({pool,actor});
 if(request.method==="GET"&&parts.length===0)return json({boards:await repo.list()});
 if(request.method==="GET"&&parts.length===1&&uuid.test(parts[0]))return json({board:await repo.detail({boardId:parts[0]})});
 if(request.method!=="POST")return json({error:"method_not_allowed"},405);
 if(!["owner","admin","manager"].includes(actor.role))return json({error:"forbidden"},403);
 let body;try{const raw=await request.text();if(raw.length>16384)return json({error:"body_too_large"},413);body=JSON.parse(raw);if(!body||typeof body!=="object"||Array.isArray(body))throw Error();}catch{return json({error:"invalid_body"},400);}
 const title=typeof body.title==="string"&&body.title.trim().length>0&&body.title.trim().length<=200;
 if(parts.length===0&&title)return json({board:await repo.createBoard({title:body.title})},201);
 const [boardId,kind,taskId,action]=parts;
 if(!uuid.test(boardId??""))return json({error:"invalid_board"},400);
 if(parts.length===2&&kind==="tasks"&&title&&(body.assigneeId==null||typeof body.assigneeId==="string"))return json({task:await repo.createTask({boardId,title:body.title,assigneeId:body.assigneeId})},201);
 if(parts.length===2&&kind==="members"&&typeof body.actorId==="string"&&body.actorId.trim()&&["editor","viewer"].includes(body.role))return json({member:await repo.addMember({boardId,actorId:body.actorId,memberRole:body.role})},201);
 if(parts.length===3&&kind==="members"&&taskId==="change"&&typeof body.actorId==="string"&&body.actorId.trim()&&["editor","viewer","remove"].includes(body.role))return json({member:await repo.changeMember({boardId,actorId:body.actorId,memberRole:body.role})});
 if(parts.length===4&&kind==="tasks"&&uuid.test(taskId??"")&&action==="move"&&["new","in_progress","review","done"].includes(body.status)&&Number.isSafeInteger(body.revision)&&body.revision>=0)return json({task:await repo.move({boardId,taskId,status:body.status,revision:body.revision})});
 if(parts.length===2&&kind==="link"&&(body.objectId===null||uuid.test(body.objectId??"")))return json(await repo.editItem({boardId,objectId:body.objectId,operation:"link"}));
 if(parts.length===4&&kind==="tasks"&&uuid.test(taskId??"")&&action==="assign"&&(body.assigneeId===null||typeof body.assigneeId==="string")&&Number.isSafeInteger(body.revision)&&body.revision>=0)return json(await repo.editItem({boardId,taskId,assigneeId:body.assigneeId,revision:body.revision,operation:"assign"}));
 return json({error:"invalid_operation"},400);
}
