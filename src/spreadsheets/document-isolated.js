import {Worker,isMainThread,parentPort,workerData} from "node:worker_threads";
import {parseDocument} from "./document-parser.js";
if(!isMainThread&&workerData?.documentParser===true){
 try{
  const bytes=Buffer.from(workerData.bytes);
  if(workerData.strictArchive){
   const {guardXlsx}=await import("../../frontend/finance-input.js");
   await guardXlsx(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
  }
  const result=await parseDocument(bytes,workerData.format);
  if(Buffer.byteLength(JSON.stringify(result),"utf8")>500000)throw Error("Document preview limit");
  parentPort.postMessage({result});
 }catch{parentPort.postMessage({error:"Document extraction failed"});}
}
export function parseIsolated(buffer,format,{timeoutMs=15000,strictArchive=false}={}){
 if(!Buffer.isBuffer(buffer)||!buffer.length||buffer.length>10000000||!["docx","pdf"].includes(format))return Promise.reject(Error("Invalid document"));
 return new Promise((resolve,reject)=>{
 const worker=new Worker(new URL(import.meta.url),{workerData:{documentParser:true,bytes:buffer,format,strictArchive:strictArchive===true},resourceLimits:{maxOldGenerationSizeMb:128,maxYoungGenerationSizeMb:32,stackSizeMb:4}});
 let settled=false;const finish=(error,result)=>{if(settled)return;settled=true;clearTimeout(timer);void worker.terminate();error?reject(error):resolve(result);};
 const timer=setTimeout(()=>finish(Error("Document extraction timed out")),Math.min(30000,Math.max(1,timeoutMs)));
 worker.once("message",m=>finish(m.error?Error(m.error):null,m.result));worker.once("error",()=>finish(Error("Document worker failed")));worker.once("exit",()=>finish(Error("Document worker exited")));
 });
}
