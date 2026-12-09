const NAV = [
  { id: "home", label: "Главная", path: "/home", icon: "home", mobile: true },
  { id: "alex", label: "ALEX AI", path: "/alex", icon: "spark", mobile: true },
  { id: "objects", label: "Объекты", path: "/objects", icon: "building", mobile: true },
  { id: "operations", label: "Операционный контроль", path: "/operations", icon: "clipboard" },
  { id: "finance", label: "Финансы", path: "/finance", icon: "wallet" },
  { id: "people", label: "Персонал", path: "/people", icon: "users" },
  { id: "tasks", label: "Задачи", path: "/tasks", icon: "check", mobile: true },
  { id: "analytics", label: "Аналитика", path: "/analytics", icon: "chart", mobile: true },
  { id: "knowledge", label: "База знаний", path: "/knowledge", icon: "book" },
  { id: "integrations", label: "Интеграции", path: "/integrations", icon: "link" },
  { id: "settings", label: "Настройки", path: "/settings", icon: "settings" }
];
const MOBILE = ["home", "alex", "objects", "tasks", "analytics", "more"];
const app = document.querySelector("#app");
const BASE_PATH = document.querySelector('meta[name="app-base-path"]')?.content || "/";
const appUrl = path => `${BASE_PATH}${String(path).replace(/^\/+/, "")}`;
function readRoute() {
  const params = new URLSearchParams(location.search);
  const redirected = params.get("route");
  if (redirected) {
    const route = NAV.some(item => item.path === redirected) ? redirected : "/home";
    history.replaceState({}, "", appUrl(route));
    return route;
  }
  let path = location.pathname;
  if (BASE_PATH !== "/" && path.startsWith(BASE_PATH)) path = "/" + path.slice(BASE_PATH.length);
  return path === "/" ? "/home" : path;
}
let activePath = readRoute();
let searchOpen = false;
let noticeOpen = false;
let profileOpen = false;
let moreOpen = false;

const icon = (name, cls = "") => `<svg class="icon ${cls}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
const brandMark = () => `<svg viewBox="0 0 34 34" aria-hidden="true" focusable="false"><path d="M4 3H16.5C26 3 32 8.8 32 17S26 31 16.5 31H4V24H16.5C21.7 24 25 21.3 25 17S21.7 10 16.5 10H4V3Z" fill="currentColor"/></svg>`;
const navItem = (item, compact = false) => `<a class="nav-link ${activePath === item.path ? "is-active" : ""} ${compact ? "nav-link--mobile" : ""}" href="${appUrl(item.path)}" data-route="${item.path}" aria-current="${activePath === item.path ? "page" : "false"}">${icon(item.icon)}<span>${item.label}</span></a>`;
const statusPill = () => `<span class="system-status" role="status" aria-label="Источники данных не подключены"><i></i><span>Источники не подключены</span></span>`;
const pageTitle = (label, eyebrow = "РАБОЧЕЕ ПРОСТРАНСТВО") => `<div class="page-heading"><div class="eyebrow">${eyebrow}</div><h1>${label}</h1></div>`;

function sidebar() {
  return `<aside class="sidebar">
    <a class="brand" href="${appUrl("/home")}" data-route="/home" aria-label="DUMICH AI — Главная">
      <span class="brand-mark">${brandMark()}</span><span class="brand-copy"><b>DUMICH AI</b><small>INTELLIGENCE PLATFORM</small></span>
    </a>
    <nav class="side-nav" aria-label="Основная навигация">${NAV.map(n => navItem(n)).join("")}</nav>
    <button class="profile-button" data-action="profile"><span class="avatar">D</span><span class="profile-copy"><b>Профиль</b><small>Настройки аккаунта</small></span>${icon("chevron")}</button>
  </aside>`;
}
function topbar() {
  return `<header class="topbar">
    <a class="mobile-brand" href="${appUrl("/home")}" data-route="/home" aria-label="DUMICH AI — Главная"><span class="brand-mark">${brandMark()}</span><span class="brand-copy"><b>DUMICH AI</b><small>INTELLIGENCE PLATFORM</small></span></a>
    <div class="search-wrap">${icon("search")}<input id="global-search" type="search" placeholder="Поиск по платформе…" autocomplete="off" aria-label="Поиск по разделам"><div id="search-results" class="search-results" hidden></div></div>
    <div class="topbar-actions">
      ${statusPill()}
      <span class="topbar-divider"></span>
      <span class="date-label">${icon("calendar")}<span id="today-label"></span></span>
      <button class="icon-button" data-action="notifications" aria-label="Уведомления">${icon("bell")}<i class="notification-dot"></i></button>
      <button class="icon-button profile-icon" data-action="profile" aria-label="Профиль">${icon("user")}</button>
    </div>
    <div class="popover notice-popover" id="notice-popover" hidden><b>Уведомления</b><p>Пока нет подключённых источников событий.</p></div>
    <div class="popover profile-popover" id="profile-popover" hidden><b>Профиль аккаунта</b><a href="${appUrl("/settings")}" data-route="/settings">Настройки</a><span>Управление доступом появится после подключения авторизации.</span></div>
  </header>`;
}
function emptyKpi(label, description, glyph = "database", state = "") {
  return `<article class="card kpi-card ${state}"><div class="kpi-top"><span>${label}</span>${icon(glyph)}</div><div class="kpi-empty">—</div><p>${description}</p><span class="source-note">Нет данных</span></article>`;
}
function alexFeature() {
  return `<section class="card alex-feature">
    <div class="alex-art" aria-hidden="true"><div class="orb"></div><div class="wave wave-a"></div><div class="wave wave-b"></div><div class="wave wave-c"></div></div>
    <div class="alex-content"><div class="alex-kicker">ИНТЕЛЛЕКТУАЛЬНЫЙ ПОМОЩНИК</div><div class="alex-title-row"><h2>ALEX — AI ДИРЕКТОР</h2><span class="status-tag status-tag--muted"><i></i> Ожидает подключения</span></div>
    <p>Единое рабочее пространство для анализа, управленческих решений и контроля исполнения.</p>
    <a class="outline-button" href="${appUrl("/alex")}" data-route="/alex">Открыть ALEX ${icon("arrow")}</a></div>
  </section>`;
}
function dashboard() {
  return `<main class="workspace">
    <section class="welcome-row">
      <div>${pageTitle("Добрый день.", "ОБЩИЙ ОБЗОР")}<p class="welcome-subtitle">Вот что происходит в вашем бизнесе сегодня.</p></div>
      <div class="context-controls"><button class="context-select" disabled>${icon("building")}<span>Все объекты</span>${icon("chevron")}</button><button class="context-select date-select" disabled>${icon("calendar")}<span id="today-context"></span></button></div>
    </section>
    <section class="kpi-grid" aria-label="Ключевые показатели">
      ${emptyKpi("ВЫРУЧКА", "Финансовые данные не подключены.", "wallet")}
      ${emptyKpi("ОПЕРАЦИОННЫЙ ИНДЕКС", "Нет данных для расчёта.", "chart")}
      ${emptyKpi("ПРЕДУПРЕЖДЕНИЯ", "Нет подтверждённых событий.", "alert")}
      ${emptyKpi("КРИТИЧЕСКИЕ", "Нет подтверждённых событий.", "alert")}
    </section>
    <section class="dashboard-grid">
      ${alexFeature()}
      <article class="card focus-card"><div class="section-head"><div><span class="eyebrow">КОНТРОЛЬ ИСПОЛНЕНИЯ</span><h2>Сегодня в фокусе</h2></div><span class="subtle-count">Нет данных</span></div><div class="empty-panel"><span class="empty-icon">${icon("check")}</span><b>Задачи пока не подключены</b><p>Здесь появятся поручения, сроки и вопросы, требующие вашего решения.</p><a href="${appUrl("/tasks")}" data-route="/tasks">Перейти к задачам ${icon("arrow")}</a></div></article>
    </section>
    <section class="lower-grid">
      <article class="card analytics-card"><div class="section-head"><div><span class="eyebrow">ФИНАНСОВАЯ ДИНАМИКА</span><h2>Динамика выручки</h2></div><a href="${appUrl("/analytics")}" data-route="/analytics" class="text-link">Аналитика ${icon("arrow")}</a></div><div class="chart-empty"><div class="chart-grid-lines"><span></span><span></span><span></span><span></span></div><div class="chart-empty-message">${icon("chart")}<b>График появится после подключения данных</b><small>Нет подтверждённых значений за выбранный период</small></div></div></article>
      <article class="card metrics-card"><div class="section-head"><div><span class="eyebrow">ОБЗОР БИЗНЕСА</span><h2>Ключевые показатели</h2></div></div><div class="metric-empty-list"><div><span>Себестоимость</span><b>—</b></div><div><span>Фонд оплаты труда</span><b>—</b></div><div><span>Средний чек</span><b>—</b></div><p>Показатели станут доступны после подключения финансовых источников.</p></div></article>
    </section>
    <footer class="workspace-footer">DUMICH AI <span>Нет источника — нет факта. Отсутствующие данные не считаются нулём.</span></footer>
  </main>`;
}
function alexPage() {
 return `<main class="workspace alex-workspace">
  ${pageTitle("ALEX — AI директор", "РАБОЧЕЕ ПРОСТРАНСТВО")}
  <p class="welcome-subtitle">Интеллектуальный партнёр по управлению бизнесом.</p>
  <section class="alex-layout">
    <aside class="card conversation-sidebar"><div class="section-head"><h2>История диалогов</h2><button class="small-icon-button" disabled aria-label="Новый диалог">${icon("plus")}</button></div><div class="conversation-empty"><span class="empty-icon">${icon("book")}</span><b>История пока пуста</b><p>Диалоги появятся после подключения рабочего API.</p></div><div class="side-caption">ИСТОЧНИКИ И ФАЙЛЫ</div><div class="file-placeholder">${icon("database")}<span>Хранилище файлов не подключено</span></div></aside>
    <section class="card chat-panel"><div class="chat-top"><div class="alex-avatar">A</div><div><b>ALEX</b><small>AI Management Partner</small></div><span class="status-tag status-tag--muted">Ожидает подключения</span></div>
      <div class="chat-intro"><div class="alex-symbol">A</div><h2>С чего начнём?</h2><p>Я помогу разобрать ситуацию, проверить показатели и подготовить управленческий план. Для начала необходимо подключить защищённый API и источники данных.</p><div class="capability-chips"><span>Анализ бизнеса</span><span>Операционный контроль</span><span>Финансы</span><span>План действий</span></div></div>
      <div class="chat-disabled"><span>${icon("alert")} Отправка сообщений пока недоступна</span><small>Рабочий API, авторизация и история диалогов ещё не подключены. Интерфейс не имитирует ответы агента.</small></div>
      <div class="chat-composer"><input type="text" placeholder="Подключение API не настроено" disabled><button disabled>${icon("arrow")}</button></div>
    </section>
  </section>
 </main>`;
}
function placeholderPage(item) {
 return `<main class="workspace placeholder-workspace">${pageTitle(item.label)}<section class="card placeholder-card"><span class="placeholder-symbol">${icon(item.icon)}</span><h2>Раздел ${item.label.toLowerCase()}</h2><p>Навигация и общая оболочка готовы. Экран и рабочие функции этого раздела будут реализованы отдельным этапом после определения источников данных и требований.</p><span class="source-note">Функциональность ещё не реализована</span></section></main>`;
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
function render() {
 const item = NAV.find(n => n.path === activePath);
 const content = activePath === "/home" ? dashboard() : activePath === "/alex" ? alexPage() : placeholderPage(item || {label:"Страница не найдена",icon:"alert"});
 app.innerHTML = `${sidebar()}<div class="main-column">${topbar()}${content}</div>${mobileNav()}`;
 setDates();
 window.dispatchEvent(new Event("dumich:render"));
}
function navigate(path) {
 activePath = NAV.some(n => n.path === path) ? path : "/not-found";
 history.pushState({}, "", appUrl(path));
 searchOpen = noticeOpen = profileOpen = moreOpen = false;
 render();
 window.scrollTo({top:0, behavior:"auto"});
}
document.addEventListener("click", event => {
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
});
document.addEventListener("input", event => {
 if (event.target.id !== "global-search") return;
 const q = event.target.value.trim().toLocaleLowerCase("ru");
 const box = document.querySelector("#search-results");
 if (!q) { box.hidden = true; box.innerHTML = ""; return; }
 const matches = NAV.filter(n => n.label.toLocaleLowerCase("ru").includes(q));
 box.innerHTML = matches.length ? matches.map(n => `<a href="${appUrl(n.path)}" data-route="${n.path}">${icon(n.icon)}<span>${n.label}</span></a>`).join("") : `<p>Раздел не найден</p>`;
 box.hidden = false;
});
window.addEventListener("popstate", () => { activePath = readRoute(); render(); });

// Render the application shell before loading the optional authentication SDK.
// A slow or unavailable third-party CDN must never block the first screen.
render();
void import("./neon-integration.js")
  .then(({ mountNeonIntegration }) => mountNeonIntegration())
  .catch(error => {
    const panel = document.querySelector(".chat-panel");
    if (!panel) return;
    const widget = document.createElement("section");
    widget.className = "neon-widget";
    widget.setAttribute("role", "alert");
    widget.innerHTML = '<div class="neon-kicker">ALEX · ПОДКЛЮЧЕНИЕ</div><h2>Интерфейс готов</h2><p>Модуль защищённой авторизации пока недоступен. Основная оболочка продолжает работать. Обновите страницу позже.</p>';
    panel.appendChild(widget);
    console.error("[DUMICH] Neon integration failed to load", error);
  });
