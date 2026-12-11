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
