// API client for the native board workspace. Token supplied by existing auth layer.
export function createTaskBoardClient({apiBase, getToken, fetchImpl=fetch}){
 const base=new URL(apiBase);
 if(base.protocol!=="https:" && !(base.protocol==="http:"&&base.hostname==="127.0.0.1"))throw Error("Недопустимый адрес API");
 async function call(path="",body){
  const token=await getToken();if(!token)throw Error("Необходимо войти");
  const response=await fetchImpl(base.origin+"/v1/task-boards"+path,{method:body===undefined?"GET":"POST",headers:{Authorization:"Bearer "+token,...(body===undefined?{}:{"Content-Type":"application/json"})},...(body===undefined?{}:{body:JSON.stringify(body)}),redirect:"error",cache:"no-store"});
  if(!response.ok)throw Error(response.status===503?"Доски пока недоступны":"Операция не выполнена");
  return response.json();
 }
 const id=v=>{if(typeof v!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v))throw Error("Некорректный идентификатор");return v;};
 return Object.freeze({list:()=>call(),create:title=>call("",{title}),createTask:(board,title,assigneeId)=>call("/"+id(board)+"/tasks",{title,assigneeId}),addMember:(board,actorId,role)=>call("/"+id(board)+"/members",{actorId,role}),changeMember:(board,actorId,role)=>call("/"+id(board)+"/members/change",{actorId,role}),move:(board,task,status,revision)=>call("/"+id(board)+"/tasks/"+id(task)+"/move",{status,revision})});
}
