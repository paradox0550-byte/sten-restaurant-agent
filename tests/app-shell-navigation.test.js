import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const registry = JSON.parse(readFileSync(new URL("app-shell/navigation.json", root), "utf8"));
const appSource = readFileSync(new URL("frontend/app.js", root), "utf8");
const html = readFileSync(new URL("frontend/index.html", root), "utf8");
const notFound = readFileSync(new URL("frontend/404.html", root), "utf8");

test("404 redirect uses the custom-domain root and no unresolved template", () => {
  assert.doesNotMatch(notFound, /__BASE_PATH__/);
  assert.match(notFound, /const base = "\/";/);
});

test("navigation registry is the single source of truth", () => {
  assert.match(appSource, /app-shell\/navigation\.json/);
  assert.match(appSource, /registry\.routes\.map/);
  assert.doesNotMatch(appSource, /const NAV\s*=\s*\[/);
  assert.doesNotMatch(appSource, /const MOBILE\s*=\s*\[/);
});

test("route registry has unique canonical IDs and paths", () => {
  const ids = registry.routes.map(route => route.id);
  const paths = registry.routes.map(route => route.path);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(paths).size, paths.length);
  assert.ok(paths.includes(registry.default_route));
  assert.equal(registry.routes.length, 11);
});

test("mobile navigation references only registered routes", () => {
  const ids = new Set(registry.routes.map(route => route.id));
  for (const id of registry.mobile_navigation.primary_routes) assert.ok(ids.has(id), `Unknown mobile route: ${id}`);
  assert.equal(new Set(registry.mobile_navigation.primary_routes).size, registry.mobile_navigation.primary_routes.length);
  assert.ok(registry.routes.some(route => !registry.mobile_navigation.primary_routes.includes(route.id)), "More drawer should be derived from non-primary routes");
  for (const route of registry.routes) {
    assert.equal(Object.hasOwn(route, "mobile_primary"), false, "Do not duplicate primary navigation flags");
    assert.equal(Object.hasOwn(route, "mobile_group"), false, "Do not duplicate mobile grouping metadata");
  }
  assert.equal(Object.hasOwn(registry.mobile_navigation, "more_contains"), false, "More drawer is derived from the primary route list");
});

test("every route icon exists in the single application HTML sprite", () => {
  for (const route of registry.routes) {
    assert.ok(html.includes(`<symbol id="i-${route.icon}"`), `Missing icon ${route.icon} for ${route.id}`);
  }
});

test("frontend contains no independent route definitions", () => {
  const staticPaths = [...appSource.matchAll(/path:\s*["'](\/[a-z-]+)["']/g)].map(match => match[1]);
  assert.deepEqual(staticPaths, []);
  assert.equal([...appSource.matchAll(/["']\/(?:home|alex|objects|operations|finance|people|tasks|analytics|knowledge|integrations|settings)["']/g)].length, 0, "Canonical paths must come from navigation.json");
});

test("business routes render real local workspaces rather than placeholders", async () => {
  const { renderWorkspace } = await import("../frontend/workspaces.js");
  for (const route of ["home", "objects", "operations", "finance", "people", "tasks", "analytics", "knowledge", "integrations"]) {
    const html = renderWorkspace(route, { scope: "test-tenant" });
    assert.ok(html.includes("<main"), `Route did not render a page: ${route}`);
    assert.doesNotMatch(html, /Страница не найдена|Функциональность ещё не реализована/);
    if (!["home", "analytics"].includes(route)) {
      assert.match(html, /workspace-record-form/);
      assert.match(html, /data-ws-search/);
      assert.match(html, /data-ws-action="export"/);
    }
    if (["tasks", "operations"].includes(route)) assert.match(html, /data-ws-status-filter/);
  }
  assert.match(appSource, /renderWorkspace/);
  assert.doesNotMatch(appSource, /placeholderPage/);
  const workspaceSource = readFileSync(new URL("../frontend/workspaces.js", import.meta.url), "utf8");
  assert.doesNotMatch(workspaceSource, /["']\/(?:home|alex|objects|operations|finance|people|tasks|analytics|knowledge|integrations|settings)["']/);
  assert.match(workspaceSource, /data-ws-search/);
  assert.match(workspaceSource, /data-ws-action="export"/);
  assert.match(workspaceSource, /handleWorkspaceFilter/);

});

test("all 11 canonical routes are wired to a concrete screen", () => {
  assert.match(appSource, /activePath === ALEX_PATH \? alexPage\(\)/);
  assert.match(appSource, /activePath === SETTINGS_PATH \? memoryPage\(\)/);
  for (const route of ["home", "objects", "operations", "finance", "people", "tasks", "analytics", "knowledge", "integrations"]) {
    assert.match(appSource, /renderWorkspace\(activePath\.slice\(1\)/);
  }
  assert.doesNotMatch(appSource, /placeholderPage/);
});

test("workspace records persist locally and remain isolated by tenant/user scope", async () => {
  const previousStorage = globalThis.localStorage;
  const previousFormData = globalThis.FormData;
  const values = new Map();
  globalThis.localStorage = {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, value); }
  };
  globalThis.FormData = class {
    get(name) { return ({name:"Тестовый объект",city:"Сочи",format:"Ресторан",manager:"Руководитель",status:"Работает"})[name] || ""; }
  };
  try {
    const { handleWorkspaceSubmit, renderWorkspace } = await import("../frontend/workspaces.js");
    const event = {
      target: {id:"workspace-record-form",dataset:{wsRoute:"objects"}},
      preventDefault() {}
    };
    handleWorkspaceSubmit(event, {scope:"tenant-A:user-A",render(){}});
    assert.match(renderWorkspace("objects",{scope:"tenant-A:user-A"}), /Тестовый объект/);
    assert.doesNotMatch(renderWorkspace("objects",{scope:"tenant-B:user-B"}), /Тестовый объект/);
  } finally {
    if (previousStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previousStorage;
    globalThis.FormData = previousFormData;
  }
});

test("workspace search and overdue filter hide non-matching records", async () => {
  const { handleWorkspaceFilter } = await import("../frontend/workspaces.js");
  const cards = [
    {dataset:{searchText:"проверка кухни",status:"Открыто",due:"2020-01-01"},hidden:false},
    {dataset:{searchText:"проверка кассы",status:"Закрыто",due:"2020-01-01"},hidden:false},
    {dataset:{searchText:"ремонт зала",status:"В работе",due:"2099-01-01"},hidden:false}
  ];
  const empty = {hidden:true};
  const search = {value:"кухни"};
  const status = {value:"all"};
  const section = {
    querySelector(selector){return selector==="[data-ws-search]"?search:selector==="[data-ws-status-filter]"?status:empty;},
    querySelectorAll(){return cards;}
  };
  const target = {matches(selector){return selector==="[data-ws-search]";},closest(){return section;}};
  assert.equal(handleWorkspaceFilter({target}),true);
  assert.deepEqual(cards.map(card=>card.hidden),[false,true,true]);
  search.value="";
  status.value="overdue";
  target.matches=selector=>selector==="[data-ws-status-filter]";
  assert.equal(handleWorkspaceFilter({target}),true);
  assert.deepEqual(cards.map(card=>card.hidden),[false,true,true]);
  assert.equal(empty.hidden,true);
});
