// OAuth resource discovery and browser UI; Neon issues and validates authorization requests.
import {delegatedConfig} from "./mcp-delegated-auth.js";
import {replyReadEnabled,TELEGRAM_READ_SCOPE} from "../integrations/telegram/task-reply-storage.js";
function httpsUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    return url;
  } catch { return null; }
}
export function createMcpOAuthResource(env = process.env) {
  const resource = httpsUrl(env.DUMICH_MCP_RESOURCE_URL);
  const issuer = httpsUrl(env.DUMICH_MCP_AUTHORIZATION_SERVER);
  if (!resource || resource.pathname !== "/mcp" || !issuer) return null;
  const metadata = resource.origin + "/.well-known/oauth-protected-resource/mcp";
  const external=env.DUMICH_MCP_EXTERNAL_ISSUER_ENABLED==="true";
  const config=external?delegatedConfig(env):null;
  if(external&&!config)return null;
  return {
    metadata,
    discovery(request) {
      const url = new URL(request.url);
      if (url.origin === resource.origin && ["/oauth/login", "/oauth/consent"].includes(url.pathname)) {
        return external?new Response("Use the configured authorization server.",{status:404,headers:{"cache-control":"no-store"}}):oauthPage(request, resource, issuer, env);
      }
      if (url.origin !== resource.origin || !["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource"].includes(url.pathname)) return null;
      const headers = { "cache-control": "no-store", "content-type": "application/json" };
      if (request.method !== "GET") return new Response(null, { status: 405, headers: { ...headers, allow: "GET" } });
      return new Response(JSON.stringify({ resource: resource.href, authorization_servers: [external?config.issuer:issuer.href], bearer_methods_supported: ["header"],...(external?{scopes_supported:["openid","dumich.business.read",...(replyReadEnabled(env)?[TELEGRAM_READ_SCOPE]:[])]}:{}) }), { headers });
    },
    challenge(request, response) {
      const url = new URL(request.url);
      if (response.status !== 401 || url.origin !== resource.origin || !["/mcp", "/mcp/"].includes(url.pathname)) return response;
      const headers = new Headers(response.headers);
      let missing=false;
      if(external){try{missing=response.headers.get("x-dumich-insufficient-scope")==="1";}catch{}}
      headers.set("www-authenticate", 'Bearer resource_metadata="' + metadata + '"'+(missing?', error="insufficient_scope", scope="openid dumich.business.read"':""));
      headers.delete("x-dumich-insufficient-scope");
      return new Response(response.body, { status: response.status, headers });
    }
  };
}


// The browser sends the signed authorization request unchanged to Neon.
// This UI never issues tokens, stores credentials, or redirects to query-supplied URLs.
function oauthPage(request, resource, issuer, env) {
  const headers = {
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY"
  };
  if (request.method !== "GET") return new Response(null, {status:405,headers:{...headers,allow:"GET"}});
  const clientId = env.DUMICH_MCP_CLIENT_ID;
  const callback = httpsUrl(env.DUMICH_MCP_CLIENT_CALLBACK);
  if (!clientId || !callback || callback.origin !== "https://chatgpt.com" || !callback.pathname.startsWith("/connector/oauth/")) {
    return new Response("OAuth client not configured",{status:503,headers});
  }
  const nonce = crypto.randomUUID();
  const consent = new URL(request.url).pathname === "/oauth/consent";
  const config = JSON.stringify({issuer:issuer.href.replace(/\/+$/,""),resource:resource.href,clientId,callback:callback.href,consent}).replace(/</g,"\\u003c");
  const script = function (cfg) {
    const query = location.search.slice(1);
    const params = new URLSearchParams(query);
    const status = document.getElementById("status");
    const btns = [...document.querySelectorAll("button")];
    const show = message => { status.textContent = message; };
    const scope = params.get("scope");
    document.getElementById("scope").textContent = scope || "Разрешения по умолчанию Neon: профиль, email и поддержание сессии.";
    // Permit only the configured legacy pair or ChatGPT's published stable CIMD pair.
    // Neon remains responsible for verifying the signed request and PKCE.
    const requestClient = params.get("client_id");
    const requestCallback = params.get("redirect_uri");
    const isLegacy = requestClient === cfg.clientId && requestCallback === cfg.callback;
    const isCimd = requestClient === "https://chatgpt.com/oauth/client.json" &&
      requestCallback === "https://chatgpt.com/connector_platform_oauth_redirect";
    if (!params.get("sig") || !params.get("ba_param") ||
        params.getAll("client_id").length !== 1 || params.getAll("redirect_uri").length !== 1 ||
        !(isLegacy || isCimd)) {
      show("Недействительный или неподдерживаемый запрос. Начните подключение заново в ChatGPT.");
      return;
    }
    function navigate(value) {
      const next = new URL(value);
      const base = new URL(cfg.resource);
      const cb = new URL(isCimd ? "https://chatgpt.com/connector_platform_oauth_redirect" : cfg.callback);
      if (next.username || next.password || next.protocol !== "https:") throw Error("Invalid redirect");
      if ((next.origin === base.origin && ["/oauth/login","/oauth/consent"].includes(next.pathname)) ||
          (next.origin === cb.origin && next.pathname === cb.pathname)) {
        location.assign(next.href); return;
      }
      throw Error("Unexpected redirect");
    }
    async function send(path, body) {
      const response = await fetch(cfg.issuer + path, {method:"POST",credentials:"include",redirect:"error",headers:{"content-type":"application/json","accept":"application/json"},body:JSON.stringify({...body,oauth_query:query})});
      const result = await response.json();
      if (!response.ok || result.error) throw Error("Auth rejected");
      if (typeof result.url === "string") navigate(result.url);
      else if (typeof result.redirect_uri === "string") navigate(result.redirect_uri);
      else throw Error("No next step");
    }
    async function action(path,body) {
      btns.forEach(b=>b.disabled=true);
      show("Проверяем запрос…");
      try { await send(path,body); }
      catch { show("Не удалось завершить авторизацию. Проверьте учетную запись или начните подключение заново."); btns.forEach(b=>b.disabled=false); }
    }
    if (cfg.consent) {
      document.getElementById("allow").onclick=()=>action("/oauth2/consent",{accept:true});
      document.getElementById("deny").onclick=()=>action("/oauth2/consent",{accept:false});
    } else {
      document.getElementById("login").onclick=()=>{
        const email=document.getElementById("email"), password=document.getElementById("password");
        if (!email.reportValidity() || !password.reportValidity()) return;
        const body={email:email.value,password:password.value};password.value="";
        void action("/sign-in/email",body);
      };
    }
    btns.forEach(b=>b.disabled=false);
  };
  const markup = consent ? '<h1>Разрешить доступ DUMICH ChatGPT?</h1><p>ChatGPT получит доступ к MCP-инструментам DUMICH в пределах вашей активной роли. Инструменты записи сохраняют собственные проверки и подтверждения.</p><p>Запрошенные области доступа: <span id="scope"></span></p><button id="allow" disabled>Разрешить</button> <button id="deny" disabled>Отказать</button>' : '<h1>Вход в DUMICH AI</h1><p>Подключение ChatGPT через Neon Auth.</p><label>Электронная почта <input id="email" type="email" autocomplete="username" required></label><label>Пароль <input id="password" type="password" autocomplete="current-password" required></label><p hidden id="scope"></p><button id="login" disabled>Войти</button>';
  const html = '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DUMICH AI OAuth</title><style nonce="'+nonce+'">body{font:16px system-ui;background:#0b1117;color:#f4f3ef;max-width:440px;margin:12vh auto;padding:24px}label,input{display:block;width:100%;box-sizing:border-box}input,button{padding:12px;margin:8px 0;border-radius:8px;border:1px solid #536571;font:inherit}button{background:#13c8be;color:#0b1117;font-weight:600}button:disabled{opacity:.5}#status{overflow-wrap:anywhere}</style><main><p>DUMRAUF INTELLIGENCE</p>'+markup+'<p id="status" role="status"></p></main><script nonce="'+nonce+'">('+script.toString()+')('+config+');</script></html>';
  return new Response(html,{headers:{...headers,"content-type":"text/html; charset=utf-8","content-security-policy":"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; connect-src "+issuer.origin+"; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}});
}
