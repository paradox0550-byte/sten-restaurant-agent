const DEFAULT_BASE_URL = "https://yougile.com/api-v2";
export class YouGileApiError extends Error {
  constructor(message, { status, details } = {}) { super(message); this.name = "YouGileApiError"; this.status = status; this.details = details; }
}
const required = (v, n) => { if (typeof v !== "string" || !v.trim()) throw new TypeError(n + " must be a non-empty string"); return v.trim(); };
export function createYouGileClient({ apiKey, baseUrl = DEFAULT_BASE_URL, fetchImpl = globalThis.fetch }) {
  const token = required(apiKey, "apiKey");
  const base = required(baseUrl, "baseUrl").replace(/\/+$/, "");
  if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl must be a function");
  async function request(path, { method = "GET", query, body, signal } = {}) {
    const url = new URL(base + "/" + path.replace(/^\/+/, ""));
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const response = await fetchImpl(url, { method, headers: { Authorization: "Bearer " + token, Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal });
    const raw = await response.text(); let data = null;
    if (raw) { try { data = JSON.parse(raw); } catch { data = { raw }; } }
    if (!response.ok) throw new YouGileApiError(data?.error ?? data?.message ?? "YouGile API request failed (" + response.status + ")", { status: response.status, details: data });
    return data;
  }
  async function listAll(path, query = {}, { pageSize = 100, maxPages = 20, signal } = {}) {
    const items = [];
    for (let page = 0; page < maxPages; page++) {
      const data = await request(path, { query: { ...query, limit: pageSize, offset: page * pageSize }, signal });
      const rows = Array.isArray(data) ? data : (data?.content ?? data?.items ?? data?.data ?? []);
      if (!Array.isArray(rows)) throw new YouGileApiError("Unexpected YouGile list response", { details: data });
      items.push(...rows);
      const next = typeof data?.paging?.next === "boolean" ? data.paging.next : rows.length === pageSize;
      if (!next || rows.length === 0) return items;
    }
    throw new YouGileApiError("YouGile pagination safety limit reached; narrow the query or raise maxPages");
  }
  return Object.freeze({
    request,
    listProjects: (o = {}) => listAll("projects", {}, o),
    listBoards: (o = {}) => listAll("boards", {}, o),
    listColumns: (boardId, o = {}) => listAll("columns", boardId ? { boardId: required(boardId, "boardId") } : {}, o),
    listUsers: (o = {}) => listAll("users", {}, o),
    listTasks: (query = {}, o = {}) => listAll("task-list", query, o),
    getTask: (id, o = {}) => request("tasks/" + encodeURIComponent(required(id, "taskId")), o),

    createTask: (payload, o = {}) => request("tasks", { ...o, method: "POST", body: payload }),
    createProject: (payload, o = {}) => request("projects", { ...o, method: "POST", body: payload }),
    updateProject: (id, payload, o = {}) => request("projects/" + encodeURIComponent(required(id, "projectId")), { ...o, method: "PUT", body: payload }),
    createBoard: (payload, o = {}) => request("boards", { ...o, method: "POST", body: payload }),
    updateBoard: (id, payload, o = {}) => request("boards/" + encodeURIComponent(required(id, "boardId")), { ...o, method: "PUT", body: payload }),
    createColumn: (payload, o = {}) => request("columns", { ...o, method: "POST", body: payload }),
    updateColumn: (id, payload, o = {}) => request("columns/" + encodeURIComponent(required(id, "columnId")), { ...o, method: "PUT", body: payload }),
  });
}
