import { createUnifiedTestHandler } from "../src/api/unified-test-handler.js";
import { parseIsolated } from "../src/spreadsheets/document-isolated.js";
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../", import.meta.url)));
const port = Number(process.env.PORT || 4173);
const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml"
};

const unified=createUnifiedTestHandler({authenticate:async token=>token==="fixture-manager"?{id:"fixture-user",tenantId:"fixture-tenant",role:"manager",aud:"dumich-core"}:null,provider:{complete:async()=>({text:"Mock ALEX: review waste logs and verify food cost next period."})}});
let parsing=false;
createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", "http://localhost");
    if(url.pathname.startsWith("/__local/unified/")){
      const origin="http://127.0.0.1:"+port;
      if(req.headers.host!=="127.0.0.1:"+port||req.headers["x-local-preview"]!=="1"||(req.method==="POST"&&req.headers.origin!==origin)){res.writeHead(403).end();return;}
      const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>16000){res.writeHead(413).end();return;}chunks.push(chunk);}
      const response=await unified(new Request(origin+url.pathname,{method:req.method,headers:{authorization:req.headers.authorization??""},...(req.method==="POST"?{body:Buffer.concat(chunks)}:{})}));
      res.writeHead(response.status,Object.fromEntries(response.headers)).end(await response.text());return;
    }
    if(url.pathname==="/__local/document-preview"){
      const origin="http://127.0.0.1:"+port;
      if(req.method!=="POST"||req.headers.host!=="127.0.0.1:"+port||req.headers.origin!==origin||req.headers["content-type"]!=="application/octet-stream"||req.headers["x-local-preview"]!=="1"){res.writeHead(403).end();return;}
      if(parsing){res.writeHead(429).end();return;}parsing=true;
      try{const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>10000000)throw Error("limit");chunks.push(chunk);}const result=await parseIsolated(Buffer.concat(chunks),url.searchParams.get("format"));res.writeHead(200,{"Content-Type":"application/json","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}).end(JSON.stringify(result));}catch{res.writeHead(400).end("Extraction failed");}finally{parsing=false;}return;
    }
    if(req.method!=="GET"){res.writeHead(405).end();return;}
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === "/vendor/exceljs.min.js") pathname = "/node_modules/exceljs/dist/exceljs.min.js";
    if (pathname === "/app.js") pathname = "/frontend/app.js";
    if (pathname === "/styles.css") pathname = "/frontend/styles.css";
    if (pathname === "/" || !extname(pathname)) {
      pathname = "/frontend/index.html";
    } else if (pathname === "/frontend" || pathname === "/frontend/") {
      pathname = "/frontend/index.html";
    }

    if(!/^\/(?:frontend\/(?:index\.html|app\.js|styles\.css|finance-input\.js)|design-system\/(?:tokens|components|responsive)\.css|src\/finance\/(?:normalize|pnl|iiko-olap-profiles|investment-model)\.js|node_modules\/exceljs\/dist\/exceljs\.min\.js)$/.test(pathname)){res.writeHead(404).end();return;}
    const file = resolve(root, "." + pathname);
    if (file !== root && !file.startsWith(root + sep)) {
      res.writeHead(403).end("Forbidden");
      return;
    }
    const info = await stat(file);
    if (!info.isFile()) throw new Error("Not a file");
    let body = await readFile(file);
    if(pathname==="/frontend/index.html"&&url.searchParams.get("fixture")==="1"){body=Buffer.from(body.toString("utf8").replace(/<link[^>]+https:\/\/fonts\.[^>]+>\s*/g,""));}
    res.writeHead(200, {
      "Content-Type": mime[extname(file)] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store"
    });
    res.end(body);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found");
  }
}).listen(port, "127.0.0.1", () => {
  process.stdout.write(`DUMICH preview: http://127.0.0.1:${port}/\n`);
});
