// Read-only, bounded selected content. No persistence, LLM or external writes.
const fail=()=>Object.assign(Error("selected_content_unavailable"),{code:"PERMISSION_UNVERIFIED",status:403});
const exportTypes={
 "application/vnd.google-apps.document":"application/pdf",
 "application/vnd.google-apps.spreadsheet":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
};
const formats={"application/pdf":"pdf","application/vnd.openxmlformats-officedocument.wordprocessingml.document":"docx","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":"xlsx"};
export async function parseSelectedDrive({fileId,mimeType,download,parse=previewFile}){
 if(!/^[A-Za-z0-9_-]{8,180}$/.test(fileId))throw fail();
 const target=exportTypes[mimeType]??mimeType,format=formats[target];
 if(!format)throw fail();
 const base="https://www.googleapis.com/drive/v3/files/"+fileId;
 const url=exportTypes[mimeType]?base+"/export?"+new URLSearchParams({mimeType:target}):base+"?"+new URLSearchParams({alt:"media",supportsAllDrives:"false"});
 const b=await download(url,target);
 if(!Buffer.isBuffer(b)||!b.length||b.length>10000000)throw fail();
 return {format,preview:await parse(b,format),contentRead:true,stored:false};
}
async function previewFile(b,format){
 if(format==="pdf"&&b.subarray(0,5).toString()!=="%PDF-")throw fail();
 if(format!=="pdf"){
  // Use the existing strict ZIP guard, including actual inflated byte limits.
  const {guardXlsx}=await import("../../frontend/finance-input.js");
  await guardXlsx(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));
 }
 if(format==="xlsx"){
  const {inspectXlsxBuffer}=await import("../spreadsheets/workbook.js");
  return inspectXlsxBuffer(b,{previewRows:20,maxCells:100000});
 }
 const {parseIsolated}=await import("../spreadsheets/document-isolated.js");
 return parseIsolated(b,format);
}
export function selectedGmailText(payload){
 // No HTML rendering, embedded/forwarded messages, attachments or nested multipart traversal.
 const candidates=payload?.mimeType==="text/plain"?[payload]:payload?.mimeType==="multipart/alternative"&&Array.isArray(payload.parts)?payload.parts.filter(p=>p.mimeType==="text/plain"):[];
 if(candidates.length!==1)return null;
 const p=candidates[0],raw=p.body?.data;
 if(p.filename||p.body?.attachmentId||typeof raw!=="string"||raw.length>24000||!/^[A-Za-z0-9_-]*={0,2}$/.test(raw))return null;
 const bytes=Buffer.from(raw,"base64url");
 if(bytes.length>16000)return null;
 let text;try{text=new TextDecoder("utf-8",{fatal:true}).decode(bytes);}catch{return null;}
 return text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g," ").slice(0,12000);
}
