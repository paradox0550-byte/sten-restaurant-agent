// Mammoth-generated HTML only; never render it as HTML.
const decode=s=>s.replace(/<[^>]*>/g," ").replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/g,x=>({"&amp;":"&","&lt;":"<","&gt;":">","&quot;":'"',"&apos;":"'","&#39;":"'","&nbsp;":" "}[x])).trim();
export function extractHtmlTables(html){
 if(html.length>2_000_000)throw Error("HTML limit");
 const tables=[];for(const match of html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)){
 const rows=[];for(const row of match[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
 rows.push([...row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c=>decode(c[1])));
 if(rows.length>500)throw Error("Table row limit");
 }tables.push({source:"table:"+(tables.length+1),confidence:"structural",rows});if(tables.length>100)throw Error("Table limit");
 }return tables;
}
export function inferPdfTable(items,page){
 const lines=[];for(const item of items){if(typeof item.str!=="string"||!item.str.trim()||!item.transform)continue;const [x,y]=item.transform.slice(4);if(!Number.isFinite(x)||!Number.isFinite(y))continue;let line=lines.find(l=>Math.abs(l.y-y)<=2);if(!line){line={y,cells:[]};lines.push(line);}line.cells.push({x,text:item.str.trim()});if(lines.length>500)return null;}
 const candidates=lines.sort((a,b)=>b.y-a.y).map(l=>l.cells.sort((a,b)=>a.x-b.x)).filter(l=>l.length>=2&&l.length<=20);
 if(candidates.length<3)return null;const first=candidates[0];if(!candidates.every(l=>l.length===first.length&&l.every((c,i)=>Math.abs(c.x-first[i].x)<=4)))return null;
 return {source:"page:"+page,confidence:"low",rows:candidates.map(l=>l.map(c=>c.text)),warning:"Aligned text candidate; verify against original"};
}
