import {createHash} from "node:crypto";

// Local to a warm worker. Never trust a client-supplied forwarding header.
export function trafficGuard(next,{clock=()=>performance.now(),maxActive=24}={}){
 const clients=new Map();
 let active=0;
 function bucket(size,rate){return {tokens:size,size,rate,at:clock()};}
 const total=bucket(160,60), publicRequests=bucket(80,30), expensive=bucket(12,4);
 function take(b){
  const now=clock();
  b.tokens=Math.min(b.size,b.tokens+Math.max(0,now-b.at)*b.rate/1000);
  b.at=now;
  if(b.tokens<1)return false;
  b.tokens--;return true;
 }
 function reject(status,error){
  return Response.json({error},{status,headers:{
   "cache-control":"no-store","access-control-allow-origin":"https://app.dumrauf.online",
   ...(status===429?{"retry-after":"2"}:{})
  }});
 }
 return async request=>{
  const auth=request.headers.get("authorization")||"";
  if(auth.length>16384||request.url.length>16384)return reject(431,"headers_too_large");
  if(Number(request.headers.get("content-length"))>32*1024*1024)return reject(413,"body_too_large");
  if(active>=maxActive)return reject(429,"busy");
  if(auth){
   const key=createHash("sha256").update(auth).digest("hex");
   let client=clients.get(key);
   if(!client){
    if(clients.size>=1024)clients.delete(clients.keys().next().value);
    client=bucket(48,10);clients.set(key,client);
   }
   if(!take(client))return reject(429,"rate_limited");
  }else if(!take(publicRequests))return reject(429,"rate_limited");
  const path=new URL(request.url).pathname;
  if(request.method==="POST"&&/^\/v1\/(chat|alex|documents|agent|core|conversations)(\/|$)/.test(path)&&!take(expensive))return reject(429,"busy");
  if(!take(total))return reject(429,"rate_limited");
  active++;
  try{return await next(request);}finally{active--;}
 };
}
