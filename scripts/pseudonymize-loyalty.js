// Local operator utility for mapped DUMICH input only. Never log the input or the HMAC key.
import {createHmac} from "node:crypto";
import {pathToFileURL} from "node:url";
import {analyzePremiumBonusImport} from "../frontend/premium-bonus-import.js";

export function pseudonymize(input,secret,{objectId,pointId}){
 if(!Buffer.isBuffer(secret)||secret.length!==32||!Array.isArray(input?.visits)||input.visits.length>20000||
    !objectId||!pointId||objectId!==input.objectId||pointId!==input.pointId||
    input.format!=="dumich.loyalty.mapped.v1"||input.provider!=="premium_bonus")throw Error("invalid_mapping");
 function key(kind,id){
  if(typeof id!=="string"||!/^[a-zA-Z0-9._:-]{1,128}$/.test(id))throw Error("invalid_reference");
  return createHmac("sha256",secret).update(JSON.stringify([input.provider,objectId,pointId,kind,id])).digest("hex");
 }
 const payload={...input,format:"dumich.loyalty.visits.v1",visits:input.visits.map(({receiptId,guestId,...other})=>{
  if("visitKey" in other||"guestKey" in other)throw Error("invalid_mapping");
  return {...other,visitKey:key("receipt",receiptId),guestKey:guestId===null?null:key("guest",guestId)};
 })};
 analyzePremiumBonusImport({payload,objectId,pointId,start:payload.historyStart,end:payload.historyEnd,confirm:true});
 return payload;
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{
  const args=process.argv.slice(2);
  if(args.length!==3||args[0]!=="--confirm-mapping"||!/^([a-f0-9]{64})$/i.test(process.env.DUMICH_LOYALTY_HMAC||""))throw Error();
  const chunks=[];let n=0;
  for await(const part of process.stdin){n+=part.length;if(n>4000000)throw Error();chunks.push(part);}
  const data=JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const out=JSON.stringify(pseudonymize(data,Buffer.from(process.env.DUMICH_LOYALTY_HMAC,"hex"),{objectId:args[1],pointId:args[2]}));
  if(Buffer.byteLength(out)>4000000||process.stdout.isTTY)throw Error();
  process.stdout.write(out);
 }catch{console.error("Операция отклонена. Проверьте согласование объекта, точки, формата, ключа и размера.");process.exitCode=1;}
}
