import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";

export const providers = Object.freeze([
  { id: "telegram", name: "Telegram", credential: "Bot token", probe: true },
  { id: "yougile", name: "YouGile", credential: "API key", probe: true },
  { id: "iiko", name: "iiko", credential: "API key", probe: false },
  { id: "premium_bonus", name: "Premium Bonus", credential: "API key", probe: false },
  { id: "remarked", name: "ReMarked", credential: "API key", probe: false }
].map(Object.freeze));
const failure = (status, code) => Object.assign(new Error(code), {status, code});
const keyFor = env => {
  const value = env.DUMICH_CONNECTION_ENCRYPTION_KEY;
  if (typeof value !== "string" || !/^[a-fA-F0-9]{64}$/.test(value)) throw failure(503,"connection_vault_unavailable");
  return Buffer.from(value,"hex");
};
const aad = (tenantId,provider) => Buffer.from(JSON.stringify(["connection-v1",tenantId,provider]));
export function sealCredential(secret, tenantId, provider, env) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm",keyFor(env),iv);
  cipher.setAAD(aad(tenantId,provider));
  const data = Buffer.concat([cipher.update(secret,"utf8"),cipher.final()]);
  return ["v1",iv.toString("base64url"),cipher.getAuthTag().toString("base64url"),data.toString("base64url")].join(".");
}
export function openCredential(value,tenantId,provider,env) {
  const [version,iv,tag,data] = value.split(".");
  if(version!=="v1") throw failure(503,"connection_vault_unavailable");
  const cipher=createDecipheriv("aes-256-gcm",keyFor(env),Buffer.from(iv,"base64url"));
  cipher.setAAD(aad(tenantId,provider));
  cipher.setAuthTag(Buffer.from(tag,"base64url"));
  return Buffer.concat([cipher.update(Buffer.from(data,"base64url")),cipher.final()]).toString("utf8");
}
export function validateSave(body,provider) {
  if(!body || typeof body!=="object" || Array.isArray(body) || Object.keys(body).some(k=>!["label","credential","revision"].includes(k))) throw failure(400,"invalid_connection_settings");
  const {label,credential,revision}=body;
  if(typeof label!=="string"||!label.trim()||label.length>100||/[\x00-\x1f]/.test(label)) throw failure(400,"invalid_label");
  if(!Number.isSafeInteger(revision)||revision<0) throw failure(400,"invalid_revision");
  if(credential!==undefined && (typeof credential!=="string"||!credential.trim()||credential.length>4096||/[\s\x00-\x1f\x7f]/.test(credential))) throw failure(400,"invalid_credential");
  if(provider==="telegram" && credential!==undefined && !/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(credential)) throw failure(400,"invalid_telegram_token");
  return {label:label.trim(),credential,revision};
}
export function publicConnection(row) {
  if(!row)return null;
  return {provider:row.provider,label:row.label,state:row.state,revision:row.revision,checkedAt:row.checked_at,updatedAt:row.updated_at,configured:row.state!=="disconnected"};
}
// Only fixed vendor endpoints. Never accept a URL from a user, follow redirects,
// return response contents, or log request errors (Telegram URL contains its token).
export async function probeCredential(provider,credential,fetchImpl=globalThis.fetch) {
  if(!providers.find(p=>p.id===provider)?.probe) throw failure(409,"provider_probe_not_available");
  try {
    let url,headers={Accept:"application/json"};
    if(provider==="telegram") {
      if(!/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(credential)) return false;
      url="https://api.telegram.org/bot"+credential+"/getMe";
    } else {
      url="https://yougile.com/api-v2/projects?limit=1&offset=0";
      headers.Authorization="Bearer "+credential;
    }
    const response=await fetchImpl(url,{headers,method:"GET",redirect:"error",signal:AbortSignal.timeout(8000)});
    if(!response.ok){await response.body?.cancel();return false;}
    const data=await response.json();
    return provider==="telegram" ? data?.ok===true && data?.result?.is_bot===true :
      Array.isArray(data)||Array.isArray(data?.content)||Array.isArray(data?.items)||Array.isArray(data?.data);
  } catch {return false;}
}
const columns="provider,label,state,revision,checked_at,updated_at";
const audited=(mutation)=>`WITH changed AS (${mutation}), logged AS (
 INSERT INTO public.dumich_connection_events(event_id,tenant_id,provider,actor_id,action,state)
 SELECT $3::uuid,$1,provider,$4,$5,state FROM changed RETURNING event_id
 ) SELECT changed.* FROM changed CROSS JOIN logged`;

export async function handleConnectionRequest({request,path,authContext,pool,env,json,readJson,fetchImpl}) {
  const {tenantId,actor,role}=authContext;
  // Service tokens (including the MCP service role) never administer secrets.
  if(!["owner","admin","manager","analyst","viewer"].includes(role)) return json({error:"forbidden"},403);
  const canManage=["owner","admin"].includes(role);
  try {
    if(path==="/v1/connections" && request.method==="GET"){
      const result=await pool.query("SELECT "+columns+" FROM public.dumich_connections WHERE tenant_id=$1",[tenantId]);
      const events=canManage ? (await pool.query("SELECT provider,action,state,created_at FROM public.dumich_connection_events WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 30",[tenantId])).rows : [];
      return json({canManage,providers:providers.map(p=>({...p,connection:publicConnection(result.rows.find(r=>r.provider===p.id))})),events});
    }
    if(!canManage)return json({error:"forbidden"},403);
    const match=/^\/v1\/connections\/([a-z_]+)\/(save|check|pause|resume|disconnect)$/.exec(path);
    if(!match||request.method!=="POST"||!providers.some(p=>p.id===match[1]))return json({error:"not_found"},404);
    const [,provider,action]=match;
    const body=await readJson(request,12000);
    if(!body||typeof body!=="object"||Array.isArray(body)||!Number.isSafeInteger(body.revision)||body.revision<0)throw failure(400,"invalid_revision");
    if(action!=="save" && Object.keys(body).some(k=>k!=="revision"))throw failure(400,"invalid_connection_settings");
    const common=[tenantId,provider,randomUUID(),actor,action];
    let result;
    if(action==="save"){
      const {label,credential,revision}=validateSave(body,provider);
      const encrypted=credential===undefined?null:sealCredential(credential,tenantId,provider,env);
      if(revision===0){
        if(!encrypted)throw failure(400,"credential_required");
        result=await pool.query(audited(`INSERT INTO public.dumich_connections(tenant_id,provider,label,credential_ciphertext,state)
          VALUES($1,$2,$6,$7,'unverified') ON CONFLICT DO NOTHING RETURNING ${columns}`),[...common,label,encrypted]);
      }else{
        result=await pool.query(audited(`UPDATE public.dumich_connections SET label=$6,
          credential_ciphertext=COALESCE($7,credential_ciphertext),
          state=CASE WHEN $7 IS NULL THEN state ELSE 'unverified' END,
          checked_at=CASE WHEN $7 IS NULL THEN checked_at ELSE NULL END,
          updated_at=now(),revision=revision+1 WHERE tenant_id=$1 AND provider=$2 AND revision=$8
          AND ($7 IS NOT NULL OR credential_ciphertext IS NOT NULL) RETURNING ${columns}`),[...common,label,encrypted,revision]);
      }
    } else if(action==="check") {
      if(!providers.find(p=>p.id===provider).probe)throw failure(409,"provider_probe_not_available");
      const current=await pool.query("SELECT credential_ciphertext FROM public.dumich_connections WHERE tenant_id=$1 AND provider=$2 AND revision=$3 AND state IN ('unverified','verified','error')",[tenantId,provider,body.revision]);
      if(!current.rows[0])throw failure(409,"connection_changed_or_inactive");
      const secret=openCredential(current.rows[0].credential_ciphertext,tenantId,provider,env);
      const state=await probeCredential(provider,secret,fetchImpl)?"verified":"error";
      result=await pool.query(audited(`UPDATE public.dumich_connections SET state=$6,checked_at=now(),updated_at=now(),revision=revision+1
        WHERE tenant_id=$1 AND provider=$2 AND revision=$7 AND state IN ('unverified','verified','error') RETURNING ${columns}`),[...common,state,body.revision]);
    } else {
      const state={pause:"paused",resume:"unverified",disconnect:"disconnected"}[action];
      const condition={pause:"state IN ('unverified','verified','error')",resume:"state='paused'",disconnect:"state<>'disconnected'"}[action];
      result=await pool.query(audited(`UPDATE public.dumich_connections SET state=$6,
        credential_ciphertext=CASE WHEN $6='disconnected' THEN NULL ELSE credential_ciphertext END,
        checked_at=NULL,updated_at=now(),revision=revision+1
        WHERE tenant_id=$1 AND provider=$2 AND revision=$7 AND ${condition} RETURNING ${columns}`),[...common,state,body.revision]);
    }
    if(!result.rows[0])throw failure(409,"connection_changed_or_inactive");
    return json({connection:publicConnection(result.rows[0])});
  }catch(error){
    // Never propagate provider responses, SQL error detail or secret values.
    return json({error:[400,409,413,503].includes(error?.status)?error.code:"connection_operation_failed"},[400,409,413,503].includes(error?.status)?error.status:503);
  }
}
