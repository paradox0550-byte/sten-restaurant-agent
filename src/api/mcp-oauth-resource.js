// OAuth protected resource discovery only; does not issue or accept new tokens.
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
  return {
    metadata,
    discovery(request) {
      const url = new URL(request.url);
      if (url.origin !== resource.origin || !["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource"].includes(url.pathname)) return null;
      const headers = { "cache-control": "no-store", "content-type": "application/json" };
      if (request.method !== "GET") return new Response(null, { status: 405, headers: { ...headers, allow: "GET" } });
      return new Response(JSON.stringify({ resource: resource.href, authorization_servers: [issuer.href], bearer_methods_supported: ["header"] }), { headers });
    },
    challenge(request, response) {
      const url = new URL(request.url);
      if (response.status !== 401 || url.origin !== resource.origin || url.pathname.replace(/\\/+$/, "") !== "/mcp") return response;
      const headers = new Headers(response.headers);
      headers.set("www-authenticate", 'Bearer resource_metadata="' + metadata + '"');
      return new Response(response.body, { status: response.status, headers });
    }
  };
}
