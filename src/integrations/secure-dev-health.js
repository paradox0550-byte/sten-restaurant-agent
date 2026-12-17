import {randomUUID} from "node:crypto";
import {vaultFor} from "./connect-runtime.js";
export async function secureDevHealth({pool,env}){
 let vault=false,scopeIsolation=false,databaseRole=false,acl=false;
 try{
  const keyring=vaultFor(env),scope={tenantId:"dev-health-probe",objectId:randomUUID(),connectionId:randomUUID(),provider:"telegram"},value=randomUUID();
  const envelope=keyring.seal(scope,{probe:value});
  vault=keyring.open(scope,envelope).probe===value;
  try{keyring.open({...scope,tenantId:"dev-health-other"},envelope);}catch{scopeIsolation=true;}
 }catch{}
 try{
  const r=(await pool.query("SELECT current_user='dumich_app_dev' AND current_database()='neondb' AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb) AS restricted,NOT has_table_privilege(current_user,'dumich_connect.credentials','SELECT') AND NOT has_function_privilege(current_user,'dumich_connect.engine_lease(text,uuid,text,jsonb)','EXECUTE') AND has_function_privilege(current_user,'dumich_connect.manage(text,uuid,jsonb)','EXECUTE') AS acl FROM pg_roles WHERE rolname=current_user")).rows[0];
  databaseRole=r?.restricted===true;acl=r?.acl===true;
 }catch{}
 return {ready:vault&&scopeIsolation&&databaseRole&&acl,vault,scopeIsolation,databaseRole,acl,features:{organization:env.DUMICH_ORGANIZATION_ENABLED==="true",connect:env.DUMICH_CONNECT_ENABLED==="true",taskBoards:env.DUMICH_TASK_BOARDS_ENABLED==="true",integrationHub:env.DUMICH_INTEGRATION_HUB_ENABLED==="true"}};
}
