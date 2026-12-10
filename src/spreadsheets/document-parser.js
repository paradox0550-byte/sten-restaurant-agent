import mammoth from "mammoth";
import { extractHtmlTables, inferPdfTable } from "./document-tables.js";
export async function parseDocument(buffer,format) {
 if(!Buffer.isBuffer(buffer)||buffer.length===0||buffer.length>10_000_000)throw Error("Invalid file size");
 if(format==="docx"){
 const r=await mammoth.extractRawText({buffer},{externalFileAccess:false});
 if(r.value.length>200000)throw Error("Text limit");
 const html=await mammoth.convertToHtml({buffer},{externalFileAccess:false,convertImage:mammoth.images.imgElement(async()=>({src:""}))});
 const tables=extractHtmlTables(html.value);
 return {format,blocks:r.value.split(/\n\s*\n/).filter(s=>s.trim()).map((text,i)=>({source:"paragraph:"+(i+1),text})),warnings:r.messages.map(m=>m.type),tables,limitations:["Merged cells are not expanded; paragraph locators are extraction order"]};
 }
 if(format==="pdf"){
 const {getDocument}=await import("pdfjs-dist/legacy/build/pdf.mjs");
 const task=getDocument({data:new Uint8Array(buffer),isEvalSupported:false,useSystemFonts:false,disableFontFace:true});
 try{const pdf=await task.promise;if(pdf.numPages>100)throw Error("Page limit");const blocks=[],tables=[];let total=0;
 for(let i=1;i<=pdf.numPages;i++){const page=await pdf.getPage(i);const c=await page.getTextContent();const text=c.items.filter(x=>typeof x.str==="string").map(x=>x.str+(x.hasEOL?"\n":" ")).join("");total+=text.length;if(total>200000)throw Error("Text limit");blocks.push({source:"page:"+i,text});const table=inferPdfTable(c.items,i);if(table)tables.push(table);page.cleanup();}
 return {format,blocks,tables,limitations:["No OCR; PDF tables are coordinate-based candidates, not verified structure"],warnings:blocks.some(b=>!b.text.trim())?["Empty page text; OCR may be needed"]:[]};
 }finally{await task.destroy();}
 }
 throw Error("Unsupported format");
}
