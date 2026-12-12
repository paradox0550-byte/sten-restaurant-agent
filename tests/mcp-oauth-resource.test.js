import test from "node:test";
import assert from "node:assert/strict";
import { createMcpOAuthResource } from "../src/api/mcp-oauth-resource.js";
const env = { DUMICH_MCP_RESOURCE_URL: "https://api.example.test/mcp", DUMICH_MCP_AUTHORIZATION_SERVER: "https://auth.example.test/" };
test("disabled or insecure configuration fails closed", () => {
  assert.equal(createMcpOAuthResource({}), null);
  assert.equal(createMcpOAuthResource({...env, DUMICH_MCP_AUTHORIZATION_SERVER:"http://auth.example.test"}), null);
});
test("discovery advertises configured resource and issuer only", async () => {
  const oauth = createMcpOAuthResource(env);
  const response = oauth.discovery(new Request(oauth.metadata));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {resource:env.DUMICH_MCP_RESOURCE_URL, authorization_servers:[env.DUMICH_MCP_AUTHORIZATION_SERVER], bearer_methods_supported:["header"]});
  assert.equal(oauth.discovery(new Request("https://other.example.test/.well-known/oauth-protected-resource/mcp")), null);
});
test("challenge preserves existing response and is limited to MCP 401", async () => {
  const oauth = createMcpOAuthResource(env);
  const request = new Request(env.DUMICH_MCP_RESOURCE_URL);
  const response = oauth.challenge(request, new Response("denied", {status:401}));
  assert.equal(response.status,401);
  assert.equal(await response.text(),"denied");
  assert.equal(response.headers.get("www-authenticate"), 'Bearer resource_metadata="' + oauth.metadata + '"');
  const ok = new Response("ok");
  assert.equal(oauth.challenge(request,ok),ok);
  const denied = new Response("denied",{status:401});
  assert.equal(oauth.challenge(new Request("https://api.example.test/v1/memory"),denied),denied);
});

test("OAuth pages require explicit public client configuration and never reflect the request query", async () => {
  const disabled = createMcpOAuthResource(env);
  assert.equal(disabled.discovery(new Request("https://api.example.test/oauth/login")).status,503);
  const oauth = createMcpOAuthResource({...env,DUMICH_MCP_CLIENT_ID:"public-client",DUMICH_MCP_CLIENT_CALLBACK:"https://chatgpt.com/connector/oauth/example"});
  for(const name of ["login","consent"]) {
    const response = oauth.discovery(new Request("https://api.example.test/oauth/"+name+"?bad=%3Cscript%3E"));
    assert.equal(response.status,200);
    assert.equal(response.headers.get("cache-control"),"no-store");
    assert.equal(response.headers.get("referrer-policy"),"no-referrer");
    assert.match(response.headers.get("content-security-policy"),/frame-ancestors 'none'/);
    const html = await response.text();
    assert.ok(!html.includes("%3Cscript%3E"));
    assert.match(html,/DUMICH AI OAuth/);
    const script = html.match(/<script nonce="[^"]+">([\s\S]*)<\/script>/)[1];
    assert.doesNotThrow(()=>new Function(script));
  }
  assert.equal(oauth.discovery(new Request("https://api.example.test/oauth/login",{method:"POST"})).status,405);
  assert.equal(oauth.discovery(new Request("https://other.example.test/oauth/login")),null);
  const invalid = createMcpOAuthResource({...env,DUMICH_MCP_CLIENT_ID:"public-client",DUMICH_MCP_CLIENT_CALLBACK:"https://evil.example/connector/oauth/example"});
  assert.equal(invalid.discovery(new Request("https://api.example.test/oauth/consent")).status,503);
});


test("OAuth login and consent accept only the two exact client/callback pairs", async () => {
  const legacy = ["public-client", "https://chatgpt.com/connector/oauth/example"];
  const cimd = ["https://chatgpt.com/oauth/client.json", "https://chatgpt.com/connector_platform_oauth_redirect"];
  const oauth = createMcpOAuthResource({...env,DUMICH_MCP_CLIENT_ID:legacy[0],DUMICH_MCP_CLIENT_CALLBACK:legacy[1]});
  for (const page of ["login","consent"]) {
    const response = oauth.discovery(new Request("https://api.example.test/oauth/"+page));
    const html = await response.text();
    const script = html.match(/<script nonce="[^"]+">([\s\S]*)<\/script>/)[1];
    for (const [client,callback,expected,extra] of [
      [...legacy,true], [...cimd,true], [legacy[0],cimd[1],false],
      [cimd[0],legacy[1],false], ["https://evil.example/client.json",cimd[1],false],
      [cimd[0],"https://evil.example/callback",false], [cimd[0],cimd[1],false,"&client_id=duplicate"]
    ]) {
      const nodes = Object.fromEntries(["status","scope","login","allow","deny"].map(id=>[id,{disabled:true}]));
      const buttons = page === "login" ? [nodes.login] : [nodes.allow,nodes.deny];
      const document = {getElementById:id=>nodes[id],querySelectorAll:()=>buttons};
      const search = "?"+new URLSearchParams({client_id:client,redirect_uri:callback,sig:"fixture",ba_param:"client_id"})+(extra||"");
      new Function("document","location",script)(document,{search});
      assert.equal(buttons.every(button=>!button.disabled),expected);
      if (!expected) assert.match(nodes.status.textContent,/Недействительный/);
    }
  }
});
