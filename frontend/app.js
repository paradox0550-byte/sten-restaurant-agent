import { createInternalNeonAuth } from "https://esm.sh/@neon/auth@0.8.2";
import { renderWorkspace, handleWorkspaceClick, handleWorkspaceSubmit, handleWorkspaceFilter } from "./workspaces.js";

// The app-shell registry is the single source of truth for routes and navigation.
const app = document.querySelector("#app");
let NAV = [];
let MOBILE = [];
try {
  const response = await fetch(new URL("../app-shell/navigation.json", import.meta.url), { cache: "no-store" });
  if (!response.ok) throw new Error(`Navigation registry returned HTTP ${response.status}`);
  const registry = await response.json();
  if (!Array.isArray(registry.routes) || !registry.routes.length) throw new Error("Navigation registry has no routes.");
  const ids = new Set(registry.routes.map(route => route.id));
  const paths = new Set(registry.routes.map(route => route.path));
  if (ids.size !== registry.routes.length || paths.size !== registry.routes.length) throw new Error("Navigation registry contains duplicate IDs or paths.");
  if (!paths.has(registry.default_route)) throw new Error("Default route is not registered.");
  const primaryRoutes = registry.mobile_navigation?.primary_routes;
  if (!Array.isArray(primaryRoutes) || new Set(primaryRoutes).size !== primaryRoutes.length || primaryRoutes.some(id => !ids.has(id))) {
    throw new Error("Mobile navigation references an unknown or duplicate route.");
  }
  const primaryRouteIds = new Set(primaryRoutes);
  NAV = registry.routes.map(route => ({
    id: route.id,
    label: route.label,
    path: route.path,
    icon: route.icon,
    mobile: primaryRouteIds.has(route.id)
  }));
  MOBILE = [...primaryRoutes, "more"];
  const ROUTE_PATHS = Object.fromEntries(NAV.map(route => [route.id, route.path]));
  var HOME_PATH = ROUTE_PATHS.home;
  var ALEX_PATH = ROUTE_PATHS.alex;
  var SETTINGS_PATH = ROUTE_PATHS.settings;
  for (const route of NAV) {
    if (!document.getElementById(`i-${route.icon}`)) throw new Error(`Missing SVG icon symbol for route: ${route.id}`);
  }
} catch (error) {
  app.textContent = `DUMICH AI — не удалось загрузить конфигурацию приложения. ${error.message}`;
  throw error;
}
const BASE_PATH = document.querySelector('meta[name="app-base-path"]')?.content || "/";
const appUrl = path => `${BASE_PATH}${String(path).replace(/^\/+/, "")}`;
function readRoute() {
  const params = new URLSearchParams(location.search);
  const redirected = params.get("route");
  if (redirected) {
    const route = NAV.some(item => item.path === redirected) ? redirected : HOME_PATH;
    history.replaceState({}, "", appUrl(route));
    return route;
  }
  let path = location.pathname;
  if (BASE_PATH !== "/" && path.startsWith(BASE_PATH)) path = "/" + path.slice(BASE_PATH.length);
  return path === "/" ? HOME_PATH : (NAV.some(item => item.path === path) ? path : null);
}
let activePath = readRoute();
let noticeOpen = false;
let profileOpen = false;
let moreOpen = false;
const CONFIG = window.DUMICH_CONFIG || {};
const API_BASE = String(CONFIG.apiBaseUrl || "").replace(/\/$/, "");
const neonAuth = CONFIG.neonAuthBaseUrl ? createInternalNeonAuth(CONFIG.neonAuthBaseUrl) : null;
const authClient = neonAuth?.adapter || null;
let authReady = false;
let authSession = null;
let authError = "";
let authBusy = false;
let authMode = "signin";
let currentUser = null;
let currentOrganization = null;
let conversations = [];
let activeConversationId = null;
let activeConversation = null;
let conversationMessages = [];
let conversationError = "";
let conversationsLoading = false;
let memoryResult = null;
let memoryError = "";
let memoryBusy = false;

function withTimeout(promise, milliseconds, message) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(message)), milliseconds))
  ]);
}
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}
function authScreen() {
  const signup = authMode === "signup";
  return `<main class="auth-screen"><section class="auth-card">
    <div class="auth-brand"><span class="brand-mark">${brandMark()}</span><div><b>DUMICH AI</b><small>INTELLIGENCE PLATFORM</small></div></div>
    <div class="eyebrow">ЗАЩИЩЁННЫЙ ДОСТУП</div>
    <h1>${signup ? "Создать аккаунт" : "Войти в DUMICH"}</h1>
    <p>Войдите через Neon Auth. Пароль обрабатывается провайдером авторизации и не сохраняется приложением.</p>
    ${!authClient || !API_BASE ? '<div class="auth-error">Не настроены публичные адреса Neon Auth или DUMICH API. Администратору необходимо заполнить конфигурацию приложения.</div>' : ''}
    <form id="auth-form">
      ${signup ? '<label>Имя<input name="name" autocomplete="name" required maxlength="120"></label>' : ''}
      <label>Email<input name="email" type="email" autocomplete="email" required></label>
      <label>Пароль<input name="password" type="password" autocomplete="${signup ? "new-password" : "current-password"}" minlength="8" required></label>
      ${authError ? `<div class="auth-error" role="alert">${escapeHtml(authError)}</div>` : ''}
      <button class="auth-submit" type="submit" ${authBusy || !authClient || !API_BASE ? "disabled" : ""}>${authBusy ? "Проверяем…" : signup ? "Создать аккаунт" : "Войти"}</button>
    </form>
    <button class="auth-switch" data-auth-mode="${signup ? "signin" : "signup"}">${signup ? "Уже есть аккаунт? Войти" : "Создать новый аккаунт"}</button>
    <small class="auth-footnote">Доступ к рабочим данным предоставляется только при активном членстве в организации.</small>
  </section></main>`;
}
async function apiRequest(path, options = {}) {
  if (!authClient || !API_BASE) throw new Error("Не настроено подключение к API или Neon Auth.");
  const token = await neonAuth?.getJWTToken?.();
  if (!token) throw new Error("Сессия истекла. Войдите повторно.");
  const response = await fetch(API_BASE + path, {
    ...options,
    headers: {
      authorization: `Bearer ${token}`,
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(options.headers || {})
    },
    cache: "no-store"
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) {
      authSession = null;
      authReady = true;
      render();
    }
    throw new Error(payload.message || payload.error || `API error ${response.status}`);
  }
  return payload;
}
async function restoreSession() {
  authReady = false;
  render();
  if (!authClient || !API_BASE) {
    authReady = true;
    authError = "Конфигурация авторизации или API отсутствует.";
    render();
    return;
  }
  try {
    const restored = await withTimeout((async () => {
      const result = await authClient.getSession();
      const session = result?.data?.session || result?.data || null;
      if (!session?.user) return { session: null, me: null };
      const me = await apiRequest("/v1/me");
      return { session, me };
    })(), 3500, "Neon Auth или DUMICH API не ответил за 3,5 секунды. Проверьте соединение и повторите вход.");
    authSession = restored.session;
    currentUser = restored.me?.user ?? null;
    currentOrganization = restored.me?.organization ?? null;
  } catch (error) {
    authSession = null;
    currentUser = null;
    currentOrganization = null;
    authError = error.message || "Не удалось восстановить сессию.";
  }
  authBusy = false;
  authReady = true;
  render();
  if (authSession?.user && activePath === ALEX_PATH) loadConversations();
}
async function loadConversations() {
  conversationsLoading = true;
  conversationError = "";
  render();
  try {
    const result = await apiRequest("/v1/conversations");
    conversations = Array.isArray(result.conversations) ? result.conversations : [];
    if (activeConversationId && !conversations.some(item => item.id === activeConversationId)) {
      activeConversationId = null;
      activeConversation = null;
      conversationMessages = [];
    }
    if (activeConversationId) await loadConversation(activeConversationId, false);
  } catch (error) {
    conversationError = error.message;
  } finally {
    conversationsLoading = false;
    render();
  }
}
async function loadConversation(id, rerender = true) {
  try {
    const result = await apiRequest(`/v1/conversations/${encodeURIComponent(id)}`);
    activeConversationId = id;
    activeConversation = result.conversation;
    conversationMessages = Array.isArray(result.messages) ? result.messages : [];
    conversationError = "";
  } catch (error) {
    conversationError = error.message;
  }
  if (rerender) render();
}
async function createConversation() {
  conversationError = "";
  try {
    const result = await apiRequest("/v1/conversations", {
      method: "POST",
      body: JSON.stringify({ title: "Новый диалог" })
    });
    const conversation = result.conversation;
    conversations = [conversation, ...conversations.filter(item => item.id !== conversation.id)];
    activeConversationId = conversation.id;
    activeConversation = conversation;
    conversationMessages = [];
  } catch (error) {
    conversationError = error.message;
  }
  render();
}


const icon = (name, cls = "") => `<svg class="icon ${cls}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
const brandMark = () => `<svg viewBox="0 0 34 34" aria-hidden="true" focusable="false"><path d="M4 3H16.5C26 3 32 8.8 32 17S26 31 16.5 31H4V24H16.5C21.7 24 25 21.3 25 17S21.7 10 16.5 10H4V3Z" fill="currentColor"/></svg>`;
const navItem = (item, compact = false) => `<a class="nav-link ${activePath === item.path ? "is-active" : ""} ${compact ? "nav-link--mobile" : ""}" href="${appUrl(item.path)}" data-route="${item.path}" aria-current="${activePath === item.path ? "page" : "false"}">${icon(item.icon)}<span>${item.label}</span></a>`;
const statusPill = () => `<span class="system-status" role="status" aria-label="Источники данных не подключены"><i></i><span>Источники не подключены</span></span>`;
const pageTitle = (label, eyebrow = "РАБОЧЕЕ ПРОСТРАНСТВО") => `<div class="page-heading"><div class="eyebrow">${eyebrow}</div><h1>${label}</h1></div>`;

function sidebar() {
  return `<aside class="sidebar">
    <a class="brand" href="${appUrl(HOME_PATH)}" data-route="${HOME_PATH}" aria-label="DUMICH AI — Главная">
      <span class="brand-mark">${brandMark()}</span><span class="brand-copy"><b>DUMICH AI</b><small>INTELLIGENCE PLATFORM</small></span>
    </a>
    <nav class="side-nav" aria-label="Основная навигация">${NAV.map(n => navItem(n)).join("")}</nav>
    <button class="profile-button" data-action="profile"><span class="avatar">D</span><span class="profile-copy"><b>Профиль</b><small>Настройки аккаунта</small></span>${icon("chevron")}</button>
  </aside>`;
}
function topbar() {
  return `<header class="topbar">
    <a class="mobile-brand" href="${appUrl(HOME_PATH)}" data-route="${HOME_PATH}" aria-label="DUMICH AI — Главная"><span class="brand-mark">${brandMark()}</span><span class="brand-copy"><b>DUMICH AI</b><small>INTELLIGENCE PLATFORM</small></span></a>
    <div class="search-wrap">${icon("search")}<input id="global-search" type="search" placeholder="Поиск по платформе…" autocomplete="off" aria-label="Поиск по разделам"><div id="search-results" class="search-results" hidden></div></div>
    <div class="topbar-actions">
      ${statusPill()}
      <span class="topbar-divider"></span>
      <span class="date-label">${icon("calendar")}<span id="today-label"></span></span>
      <button class="icon-button" data-action="notifications" aria-label="Уведомления">${icon("bell")}<i class="notification-dot"></i></button>
      <button class="icon-button profile-icon" data-action="profile" aria-label="Профиль">${icon("user")}</button>
    </div>
    <div class="popover notice-popover" id="notice-popover" hidden><b>Уведомления</b><p>Пока нет подключённых источников событий.</p></div>
    <div class="popover profile-popover" id="profile-popover" hidden><b>${escapeHtml(authSession?.user?.name || authSession?.user?.email || "Профиль")}</b><span>${escapeHtml(currentOrganization?.name || currentOrganization?.id || "Организация")}</span><a href="${appUrl(SETTINGS_PATH)}" data-route="${SETTINGS_PATH}">Настройки</a><button data-action="signout">Выйти</button></div>
  </header>`;
}
function memoryPage() {
 return `<main class="workspace memory-workspace">
  ${pageTitle("Память организации", "УПРАВЛЕНИЕ ДАННЫМИ")}
  <p class="welcome-subtitle">Постоянные факты организации хранятся отдельно от истории диалогов и изолированы по tenant.</p>
  <section class="card memory-card">
   <div class="section-head"><div><span class="eyebrow">POSTGRESQL · TENANT-SCOPED</span><h2>Запись и чтение памяти</h2></div><span class="status-tag status-tag--muted">Защищённое хранилище</span></div>
   <form id="memory-form" class="memory-form">
    <label>Пространство имён<input name="namespace" value="profile" maxlength="160" required></label>
    <label>Ключ факта<input name="key" placeholder="например, primary_restaurant" maxlength="160" required></label>
    <label class="memory-value">Значение в JSON<textarea name="value" rows="5" placeholder='{"restaurant":"Название","city":"Город"}'></textarea><small>Сохраняйте только рабочие сведения. Не записывайте пароли, API-ключи и платёжные секреты.</small></label>
    <div class="memory-actions"><button type="submit" name="intent" value="read" class="outline-button" ${memoryBusy ? "disabled" : ""}>Прочитать факт</button><button type="submit" name="intent" value="save" class="auth-submit" ${memoryBusy ? "disabled" : ""}>Сохранить в память</button></div>
   </form>
   ${memoryError ? `<div class="auth-error" role="alert">${escapeHtml(memoryError)}</div>` : ""}
   ${memoryResult ? `<div class="memory-result"><b>Результат: ${escapeHtml(memoryResult.status || "получено")}</b><pre>${escapeHtml(JSON.stringify(memoryResult.value ?? memoryResult, null, 2))}</pre></div>` : ""}
  </section>
  <p class="memory-note">Модельный инструмент memory.read уже зарегистрирован в серверном Runtime. Автоматическое использование памяти ALEX включится вместе с подключением самого ALEX.</p>
 </main>`;
}
function alexPage() {
 const history = conversations.length
   ? conversations.map(item => `<button class="conversation-item ${item.id === activeConversationId ? "is-active" : ""}" data-conversation="${escapeHtml(item.id)}"><b>${escapeHtml(item.title || "Новый диалог")}</b><small>${escapeHtml(new Date(item.updated_at || item.created_at).toLocaleString("ru-RU"))}</small></button>`).join("")
   : `<div class="conversation-empty"><span class="empty-icon">${icon("book")}</span><b>${conversationsLoading ? "Загрузка истории…" : "История пока пуста"}</b><p>Создайте первый диалог. История будет храниться в вашей организации и аккаунте.</p></div>`;
 const transcript = conversationMessages.length
   ? conversationMessages.map(message => `<article class="stored-message stored-message--${message.role === "assistant" ? "assistant" : "user"}"><small>${message.role === "assistant" ? "DUMICH" : "ВЫ"} · ${escapeHtml(new Date(message.created_at).toLocaleString("ru-RU"))}</small><p>${escapeHtml(message.content)}</p></article>`).join("")
   : `<div class="chat-intro"><div class="alex-symbol">A</div><h2>${activeConversation ? escapeHtml(activeConversation.title) : "Рабочая история диалогов"}</h2><p>Авторизация и сохранение истории подключены. ALEX пока остаётся заглушкой: отправка сообщений и генерация ответов не включены, поэтому приложение не показывает фиктивные ответы.</p><div class="capability-chips"><span>Neon Auth</span><span>PostgreSQL history</span><span>Tenant isolation</span></div></div>`;
 return `<main class="workspace alex-workspace">
  ${pageTitle("ALEX — AI директор", "РАБОЧЕЕ ПРОСТРАНСТВО")}
  <p class="welcome-subtitle">Защищённое рабочее пространство. Подключение ALEX — следующий этап.</p>
  <section class="alex-layout">
    <aside class="card conversation-sidebar"><div class="section-head"><h2>История диалогов</h2><button class="small-icon-button" data-action="new-conversation" aria-label="Новый диалог" title="Создать диалог">${icon("plus")}</button></div>
      ${conversationError ? `<p class="conversation-error" role="alert">${escapeHtml(conversationError)}</p>` : ""}
      <div class="conversation-list">${history}</div><div class="side-caption">ИСТОЧНИКИ И ФАЙЛЫ</div><div class="file-placeholder">${icon("database")}<span>Файловое хранилище будет подключено отдельно</span></div></aside>
    <section class="card chat-panel"><div class="chat-top"><div class="alex-avatar">A</div><div><b>ALEX</b><small>AI Management Partner</small></div><span class="status-tag status-tag--muted">Заглушка · не подключён</span></div>
      <div class="chat-transcript">${transcript}</div>
      <div class="chat-disabled"><span>${icon("alert")} ALEX пока не подключён</span><small>История диалогов работает. Отправка запросов агенту будет включена после отдельной приёмки ALEX Runtime.</small></div>
      <div class="chat-composer"><input type="text" placeholder="ALEX будет подключён на следующем этапе" disabled><button disabled>${icon("arrow")}</button></div>
    </section>
  </section>
 </main>`;
}
function mobileNav() {
 const items = MOBILE.map(id => {
   if (id === "more") return `<button class="mobile-nav-item ${moreOpen ? "is-active" : ""}" data-action="more">${icon("menu")}<span>Ещё</span></button>`;
   const item = NAV.find(n => n.id === id);
   return `<a class="mobile-nav-item ${activePath === item.path ? "is-active" : ""}" href="${appUrl(item.path)}" data-route="${item.path}">${icon(item.icon)}<span>${item.id === "alex" ? "ALEX" : item.label}</span></a>`;
 }).join("");
 return `<nav class="mobile-nav" aria-label="Мобильная навигация">${items}</nav><div class="more-drawer" id="more-drawer" ${moreOpen ? "" : "hidden"}><div class="drawer-head"><b>Все разделы</b><button data-action="more-close" aria-label="Закрыть">×</button></div>${NAV.filter(n => !n.mobile).map(n=>navItem(n,true)).join("")}</div>`;
}
function setDates() {
 const now = new Date();
 const fmt = new Intl.DateTimeFormat("ru-RU", {day:"numeric", month:"short", year:"numeric"});
 const date = fmt.format(now);
 const a = document.querySelector("#today-label");
 const b = document.querySelector("#today-context");
 if (a) a.textContent = date;
 if (b) b.textContent = date;
}
function workspaceContext() {
  return {
    route: activePath ? activePath.slice(1) : "",
    paths: Object.fromEntries(NAV.map(item => [item.id, item.path])),
    scope: [currentOrganization?.id || "no-organization", currentUser?.id || authSession?.user?.id || authSession?.user?.email || "local-user"].join(":"),
    render
  };
}
function render() {
 if (!authReady) {
   app.innerHTML = '<div class="boot-state">DUMICH AI <span>Проверка защищённой сессии…</span></div>';
   return;
 }
 if (!authSession?.user) {
   app.innerHTML = authScreen();
   return;
 }
 const content = activePath === ALEX_PATH ? alexPage() : activePath === SETTINGS_PATH ? memoryPage() : activePath ? renderWorkspace(activePath.slice(1), workspaceContext()) : '<main class="workspace"><section class="card placeholder-card"><h1>Страница не найдена</h1><p>Такого раздела нет в реестре приложения.</p></section></main>';
 app.innerHTML = `${sidebar()}<div class="main-column">${topbar()}${content}</div>${mobileNav()}`;
 setDates();
}
function navigate(path) {
 activePath = NAV.some(n => n.path === path) ? path : null;
 history.pushState({}, "", appUrl(path));
 noticeOpen = profileOpen = moreOpen = false;
 render();
 if (activePath === ALEX_PATH) loadConversations();
 window.scrollTo({top:0, behavior:"auto"});
}
document.addEventListener("click", event => {
 const authModeButton = event.target.closest("[data-auth-mode]");
 if (authModeButton) {
   authMode = authModeButton.dataset.authMode;
   authError = "";
   render();
   return;
 }
 if (handleWorkspaceClick(event, workspaceContext())) return;
 const conversationButton = event.target.closest("[data-conversation]");
 if (conversationButton) { loadConversation(conversationButton.dataset.conversation); return; }
 const route = event.target.closest("[data-route]");
 if (route) { event.preventDefault(); navigate(route.dataset.route); return; }
 const action = event.target.closest("[data-action]")?.dataset.action;
 if (!action) {
   if (!event.target.closest(".popover") && !event.target.closest("[data-action]")) {
     document.querySelectorAll(".popover").forEach(el => el.hidden = true);
   }
   return;
 }
 if (action === "notifications") {
   noticeOpen = !noticeOpen; profileOpen = false;
   document.querySelector("#notice-popover").hidden = !noticeOpen;
   document.querySelector("#profile-popover").hidden = true;
 }
 if (action === "profile") {
   profileOpen = !profileOpen; noticeOpen = false;
   document.querySelector("#profile-popover").hidden = !profileOpen;
   document.querySelector("#notice-popover").hidden = true;
 }
 if (action === "more") { moreOpen = !moreOpen; document.querySelector("#more-drawer").hidden = !moreOpen; }
 if (action === "more-close") { moreOpen = false; document.querySelector("#more-drawer").hidden = true; }
 if (action === "new-conversation") createConversation();
 if (action === "signout") {
   authClient?.signOut().finally(() => {
     authSession = null; currentUser = null; currentOrganization = null;
     conversations = []; activeConversationId = null; activeConversation = null; conversationMessages = [];
     authError = ""; authReady = true; render();
   });
 }
});
document.addEventListener("submit", async event => {
 if (handleWorkspaceSubmit(event, workspaceContext())) return;
 if (event.target.id === "memory-form") {
   event.preventDefault();
   const form = event.target;
   const data = new FormData(form);
   const namespace = String(data.get("namespace") || "").trim();
   const key = String(data.get("key") || "").trim();
   const intent = event.submitter?.value || "read";
   memoryBusy = true; memoryError = ""; memoryResult = null; render();
   try {
     if (intent === "save") {
       const raw = String(data.get("value") || "").trim();
       if (!raw) throw new Error("Введите JSON-значение для сохранения.");
       let value;
       try { value = JSON.parse(raw); } catch { throw new Error("Значение должно быть корректным JSON."); }
       memoryResult = await apiRequest("/v1/memory", { method: "POST", body: JSON.stringify({ namespace, key, value }) });
     } else {
       memoryResult = await apiRequest(`/v1/memory?namespace=${encodeURIComponent(namespace)}&key=${encodeURIComponent(key)}`);
     }
   } catch (error) { memoryError = error.message || "Не удалось выполнить операцию с памятью."; }
   finally { memoryBusy = false; render(); }
   return;
 }
 if (event.target.id !== "auth-form") return;
 event.preventDefault();
 if (!authClient) return;
 const data = new FormData(event.target);
 const email = String(data.get("email") || "").trim();
 const password = String(data.get("password") || "");
 authBusy = true; authError = ""; render();
 try {
   const result = authMode === "signup"
     ? await authClient.signUp.email({ name: String(data.get("name") || "").trim(), email, password })
     : await authClient.signIn.email({ email, password });
   if (result?.error) throw new Error(result.error.message || "Не удалось выполнить вход.");
   await restoreSession();
 } catch (error) {
   authBusy = false;
   authError = error.message || "Ошибка авторизации.";
   authReady = true;
   render();
 }
});
document.addEventListener("input", event => {
 if (handleWorkspaceFilter(event)) return;
 if (event.target.id !== "global-search") return;
 const q = event.target.value.trim().toLocaleLowerCase("ru");
 const box = document.querySelector("#search-results");
 if (!q) { box.hidden = true; box.innerHTML = ""; return; }
 const matches = NAV.filter(n => n.label.toLocaleLowerCase("ru").includes(q));
 box.innerHTML = matches.length ? matches.map(n => `<a href="${appUrl(n.path)}" data-route="${n.path}">${icon(n.icon)}<span>${n.label}</span></a>`).join("") : `<p>Раздел не найден</p>`;
 box.hidden = false;
});
document.addEventListener("change", event => { handleWorkspaceFilter(event); });
window.addEventListener("popstate", () => { activePath = readRoute(); render(); if (activePath === ALEX_PATH && authSession?.user) loadConversations(); });
restoreSession();