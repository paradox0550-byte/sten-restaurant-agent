import {createFinancePeriodsUI} from "./frontend/finance-periods-ui.js";
import {summarizeApprovedPeriods,monthEnd,moscowMonth} from "./frontend/finance-periods.js";
import {PRODUCT} from "./frontend/product-identity.js";
import {createMarketingUI} from "./frontend/marketing-ui.js";
import {createBusinessUI} from "./frontend/business-ui.js";
import {BUSINESS_MODULES} from "./frontend/business-workspaces.js";
import {analyzePremiumBonusImport} from "./frontend/premium-bonus-import.js";
import {buildManagementOverview,summarizeJournalFinance} from "./frontend/management-overview.js";
import {analyzeGuests} from "./frontend/guest-analytics.js";
import {readFinanceFile, financeContext, mapIikoActual} from "./frontend/finance-input.js";
const buildId=document.querySelector('meta[name="dumich-build"]')?.content||"";
const buildLabel=/^[a-f0-9]{40}$/.test(buildId)?"Сборка "+buildId.slice(0,7):"";
const LOCAL_FIXTURE = location.origin==="http://127.0.0.1:4173" && new URLSearchParams(location.search).get("fixture")==="1";
// Capture authorization code in memory only and remove query before remote imports.
let googleCallback=null;
let yandexCallback=null;
{
 const q=new URLSearchParams(location.hash.slice(1));
 if(q.has("yandex_ticket")||q.has("yandex_error")){yandexCallback={ticket:q.get("yandex_ticket"),error:q.has("yandex_error")};history.replaceState({},"",location.pathname+location.search);}
}
{
 const q=new URLSearchParams(location.search);
 if(q.has("state")&&(q.has("code")||q.has("error"))){
  googleCallback={state:q.get("state"),code:q.get("code"),denied:q.has("error")};
  history.replaceState({}, "", location.pathname);
 }
}
// MCP drafts are untrusted prefills, not authorization. No automatic task creation or send.
let mcpTaskDraft=null;
{
 const q=new URLSearchParams(location.hash.slice(1));
 if(yandexCallback){
  try{
   const pending=sessionStorage.getItem("dumich.pendingTask");
   sessionStorage.removeItem("dumich.pendingTask");
   const saved=JSON.parse(pending);
   if(!yandexCallback.error&&saved?.expires>Date.now()&&typeof saved.raw==="string")q.set("taskDraft",saved.raw);
  }catch{}
 }
 if(q.has("taskDraft")){
  try{
   const raw=q.get("taskDraft");
   const v=raw.length<=3000?JSON.parse(raw):null;
   const uuid=x=>typeof x==="string"&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
   if(v&&uuid(v.id)&&(v.objectId===null||uuid(v.objectId))&&uuid(v.boardId)&&typeof v.title==="string"&&v.title.trim()&&v.title.length<=200&&typeof v.criterion==="string"&&v.criterion.trim()&&v.criterion.length<=500&&/^20\d{2}-\d{2}-\d{2}$/.test(v.due)&&Number.isFinite(Date.parse(v.due))&&new Date(v.due).toISOString().slice(0,10)===v.due&&["normal","high","critical"].includes(v.priority))
    mcpTaskDraft={id:v.id,objectId:v.objectId,boardId:v.boardId,title:v.title,criterion:v.criterion,due:v.due,priority:v.priority};
  }catch{}
  history.replaceState({},"",location.pathname+location.search);
 }
}
const createInternalNeonAuth = LOCAL_FIXTURE ? null : (await import("https://esm.sh/@neon/auth@0.8.2")).createInternalNeonAuth;
const NAV = [
  {
    "id": "home",
    "label": "Главная",
    "path": "/home",
    "icon": "home",
    "mobile": true
  },
  {
    "id": "alex",
    "label": "ALEX",
    "path": "/alex",
    "icon": "spark",
    "mobile": true
  },
  {
    "id": "finance",
    "label": "Финансы и экономика",
    "path": "/finance",
    "icon": "wallet"
  },
  {
    "id": "operations",
    "label": "Операции",
    "path": "/operations",
    "icon": "clipboard"
  },
  {
    "id": "tasks",
    "label": "Задачи",
    "path": "/tasks",
    "icon": "check",
    "mobile": true
  },
  {
    "id": "people",
    "label": "Персонал",
    "path": "/people",
    "icon": "users"
  },
  {
    "id": "guests",
    "label": "Гости и лояльность",
    "path": "/guests",
    "icon": "heart"
  },
  {
    "id": "marketing",
    "label": "Маркетинг и репутация",
    "path": "/marketing",
    "icon": "megaphone"
  },
  {
    "id": "audits",
    "label": "Аудиты и стандарты",
    "path": "/audits",
    "icon": "shield"
  },
  {
    "id": "knowledge",
    "label": "Документы и знания",
    "path": "/knowledge",
    "icon": "book"
  },
  {
    "id": "communications",
    "label": "Рабочие коммуникации",
    "path": "/communications",
    "icon": "messages"
  },
  {
    "id": "analytics",
    "label": "Аналитика и отчёты",
    "path": "/analytics",
    "icon": "chart",
    "mobile": true
  },
  {
    "id": "integrations",
    "label": "Интеграции",
    "path": "/integrations",
    "icon": "plug"
  },
  {
    "id": "objects",
    "label": "Организация и объекты",
    "path": "/objects",
    "icon": "building",
    "mobile": true
  },
  {
    "id": "settings",
    "label": "Настройки и доступ",
    "path": "/settings",
    "icon": "settings"
  }
];
const MOBILE = ["home","tasks","finance","alex","more"];
const NAV_GROUPS=[
 ["Рабочий день",["home","tasks","alex"]],
 ["Управление бизнесом",["finance","operations","people","guests","marketing","audits","communications"]],
 ["Аналитика и знания",["analytics","knowledge"]],
 ["Администрирование",["objects","integrations","settings"]]
];
const MORE_GROUPS=NAV_GROUPS.map(([label,ids])=>[label,ids.filter(id=>!MOBILE.includes(id)).map(id=>[id,NAV.find(n=>n.id===id).label])]).filter(([,rows])=>rows.length);
const MOBILE_LABELS={home:"Главная",alex:"ALEX",tasks:"Задачи",finance:"Финансы"};
const app = document.querySelector("#app");
const BASE_PATH = document.querySelector('meta[name="app-base-path"]')?.content || "/";
const appUrl = path => `${BASE_PATH}${String(path).replace(/^\/+/, "")}${LOCAL_FIXTURE?"?fixture=1":""}`;
function readRoute() {
  const params = new URLSearchParams(location.search);
  const redirected = params.get("route");
  if (redirected) {
    const route = NAV.some(item => item.path === redirected) ? redirected : "/home";
    history.replaceState({}, "", appUrl(route)+(/^#task-[0-9a-f-]{36}\.[0-9a-f-]{36}$/.test(location.hash)?location.hash:""));
    return route;
  }
  let path = location.pathname;
  if (BASE_PATH !== "/" && path.startsWith(BASE_PATH)) path = "/" + path.slice(BASE_PATH.length);
  return path === "/" ? "/home" : path.replace(/\/$/,"");
}
let activePath = mcpTaskDraft ? "/tasks" : googleCallback ? "/integrations" : readRoute();
let searchOpen = false;
let noticeOpen = false;
let profileOpen = false;
let moreOpen = false;
const CONFIG = LOCAL_FIXTURE ? {} : (window.DUMICH_CONFIG || {});
// Monthly closing is stage two; do not expose controls or call a missing migration.
const FINANCE_PERIOD_UI=CONFIG.financePeriodsEnabled===true;
const API_BASE = String(CONFIG.apiBaseUrl || "").replace(/\/$/, "");
const neonAuth = CONFIG.neonAuthBaseUrl ? createInternalNeonAuth(CONFIG.neonAuthBaseUrl) : null;
const authClient = neonAuth?.adapter || null;
let yandexToken=null;
let authReady = false;
let authSession = null;
let authError = "";
let authBusy = false;
let authMode = "signin";
let currentUser = null;
let currentRole = null;
let currentOrganization = null;
let conversations = [];
let activeConversationId = null;
let activeConversation = null;
let conversationMessages = [];
let conversationError = "";
let lastExpertKnowledge = null;
let conversationsLoading = false;
let memoryResult = null;
let memoryError = "";
let memoryBusy = false;
let chatBusy = false;
let chatDraft = "";
let sessionEpoch = 0;
let integrationStatus = null, integrationBusy = false;
function clearPrivateState() {
 businessUI.reset();marketingUI.reset();currentRole=null;chatgptAccessState={epoch:-1,data:null,busy:false,error:"",link:null,code:null};
 premiumImport={epoch:-1,objects:[],result:null,error:"",busy:false};
 notifyState={epoch:-1,data:null,error:"",busy:false,command:null};
 replyConsentState={epoch:-1,data:null,error:"",busy:false};
 engineState={epoch:-1,data:null,error:"",busy:false};
 googleCallback=null;googleOAuthMessage="";googleView={epoch:-1};guestSource="remarked";
 integrationStatus=null; integrationBusy=false; remarkedReport={epoch:-1,report:null,error:"",busy:false}; connectState={epoch:-1,busy:false,data:null,error:""};
 unifiedResult=null;
 staff={epoch:-1,items:[],busy:false,error:""};decisionDraft=null;boardZone="";boardFilters={};boardImport=null;nativeBoards={epoch:-1,boards:[],detail:null,error:"",busy:false};
 periodCompare={epoch:-1,form:{},objects:[],busy:false,result:null,error:""};
 alexTaskStates.clear(); alexSelectedMessage=null;
 alexAnalysisSelection={source:"",focus:"diagnosis"};
 financeResults = {}; financeContexts = {}; financeDrafts = {}; iikoReport = null; localDocument = null; documentError = ""; documentGeneration++;
 yandexToken=null;
 mcpTaskDraft=null; sessionEpoch++; authSession = null; currentUser = null; currentOrganization = null;
 conversations = []; activeConversationId = null; activeConversation = null; conversationMessages = []; lastExpertKnowledge = null;
 conversationError = ""; conversationsLoading = false; memoryResult = null; memoryError = ""; memoryBusy = false; chatBusy = false; chatDraft = "";
}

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
function userError(value,status=value?.status){
 const code=value?.code||value;
 if(["tenant_membership_required","membership_required"].includes(code))return "Вход выполнен, но нет доступа к организации (403). Войдите под аккаунтом владельца или попросите администратора проверить привязку.";
 if(["forbidden_origin","INVALID_ORIGIN"].includes(code))return "Адрес входа отклонён (403). Откройте приложение по ссылке ниже в обычном браузере.";
 if(code==="EMAIL_NOT_VERIFIED")return "Подтвердите адрес электронной почты и повторите вход.";
 const s=String(value?.message||value||"");
 const labels={feature_disabled:"Раздел пока недоступен.",forbidden:"У вас нет прав на это действие.",record_conflict:"Запись уже изменена. Обновите данные.",invalid_record:"Проверьте заполненные поля.",invalid_filter:"Проверьте выбранный период.",invalid_credentials:"Неверная электронная почта или пароль.",tenant_membership_required:"Нет доступа к организации. Обратитесь к администратору."};
 if(labels[s])return labels[s];
 if(status===401||/invalid email or password|invalid credentials/i.test(s))return "Неверные данные для входа или срок входа истёк. Войдите повторно.";
 if(status===403)return "У вас нет прав на это действие.";
 if(status===429)return "Слишком много запросов. Повторите позже.";
 if(status>=500)return "Сервис временно недоступен. Повторите позже.";
 if(status===400||status===422)return "Проверьте заполненные поля и повторите.";
 if(status===409)return "Данные уже изменились. Обновите страницу.";
 return /^[^A-Za-z]*[А-Яа-яЁё]/.test(s)&&!/[A-Za-z]{3,}/.test(s.replace(/Номер заявки: [a-f0-9-]+/i,""))?s:"Не удалось выполнить действие. Проверьте данные и повторите.";
}
const ruStatus=s=>({ok:"Успешно",available:"Доступно",active:"Активен",completed:"Завершено",normalized:"Обработано",partial:"Частично",invalid:"Проверьте данные",success:"Успешно",error:"Ошибка",failed:"Не выполнено",verified:"Проверено",unverified:"Не проверено",disabled:"Отключено",pending:"Ожидает",public:"Открытый",internal:"Внутренний",confidential:"Конфиденциальный",restricted:"Ограниченный",healthy:"Работает",in_progress:"В работе",done:"Завершено",open:"Открыто"})[s]||"Нет подтверждения";
const ruCurrency=s=>({RUB:"₽",USD:"долл. США",EUR:"евро",GBP:"фунты"})[s]||s||"";
function authScreen() {
  const signup = authMode === "signup";
  return `<main class="auth-screen"><section class="auth-card">
    <div class="auth-brand"><span class="brand-mark">${brandMark()}</span><div><b>${PRODUCT.workspace}</b><small>${buildLabel||"ОПЕРАЦИОННОЕ УПРАВЛЕНИЕ"}</small></div></div>
    <div class="eyebrow">ЗАЩИЩЁННЫЙ ДОСТУП</div>
    <h1>${signup ? "Создать аккаунт" : "Войти в "+PRODUCT.workspace}</h1>
    <p>Единое рабочее пространство для управления бизнесом. Войдите по электронной почте или через Яндекс ID.</p>
    ${!authClient || !API_BASE ? '<div class="auth-error">Вход пока недоступен. Обратитесь к администратору.</div>' : ''}
    <form id="auth-form">
      ${signup ? '<label>Имя<input name="name" autocomplete="name" required maxlength="120"></label>' : ''}
      <label>Электронная почта<input name="email" type="email" autocomplete="email" required></label>
      <label>Пароль<input name="password" type="password" autocomplete="${signup ? "new-password" : "current-password"}" minlength="8" required></label>
      ${authError ? `<div class="auth-error" role="alert">${escapeHtml(authError)} <a href="https://app.dumrauf.online/tasks/">Открыть доски на сайте</a></div>` : ''}
      <button class="auth-submit" type="submit" ${authBusy || !authClient || !API_BASE ? "disabled" : ""}>${authBusy ? "Проверяем…" : signup ? "Создать аккаунт" : "Войти"}</button>
    </form>
    ${!signup&&CONFIG.yandexAuthEnabled===true?'<div class="auth-divider">или</div><button class="auth-submit" type="button" data-yandex-signin><span class="yandex-logo" aria-hidden="true">Я</span>Войти через Яндекс</button>':""}
    <button class="auth-switch" data-auth-mode="${signup ? "signin" : "signup"}">${signup ? "Уже есть аккаунт? Войти" : "Создать новый аккаунт"}</button>
    <small class="auth-footnote">Доступ к данным получают только действующие участники организации.</small>
  </section></main>`;
}
async function apiRequest(path, options = {}) {
  if (LOCAL_FIXTURE) throw new Error("Live API disabled in fixture mode.");
  const epoch = sessionEpoch;
  if (!authClient || !API_BASE) throw new Error("Вход пока недоступен. Обратитесь к администратору.");
  const token = yandexToken || await neonAuth?.getJWTToken?.();
  if (!token || epoch!==sessionEpoch) throw new Error("Сессия истекла. Войдите повторно.");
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
    if (response.status === 401 && epoch === sessionEpoch) {
      clearPrivateState();
      authReady = true;
      render();
    }
    throw Object.assign(new Error(userError(payload.error||payload.message,response.status)),{code:payload.error,status:response.status});
  }
  return payload;
}
async function startYandex(){
 if(LOCAL_FIXTURE||CONFIG.yandexAuthEnabled!==true||authBusy)return;
 try{
  const bytes=crypto.getRandomValues(new Uint8Array(32)),proof=btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(proof));
  const challenge=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("");
  sessionStorage.removeItem("dumich.pendingTask");
  if(mcpTaskDraft)sessionStorage.setItem("dumich.pendingTask",JSON.stringify({raw:JSON.stringify(mcpTaskDraft),expires:Date.now()+600000}));
  sessionStorage.setItem("dumich.yandex.proof",proof);
  location.assign(API_BASE+"/oauth/yandex/start?challenge="+challenge);
 }catch{authError="Не удалось начать вход через Яндекс.";render();}
}
async function finishYandex(cb){
 const proof=sessionStorage.getItem("dumich.yandex.proof");sessionStorage.removeItem("dumich.yandex.proof");
 if(cb.error||!proof||!cb.ticket)throw Error("Вход через Яндекс не завершён. Попробуйте снова.");
 const r=await fetch(API_BASE+"/oauth/yandex/redeem",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({ticket:cb.ticket,proof}),cache:"no-store",redirect:"error"});
 const d=await r.json().catch(()=>({}));
 if(!r.ok)throw Object.assign(Error(),{status:r.status,code:d.error});
 if(r.ok&&d.status==="link_required"&&/^[a-f0-9-]{36}$/.test(d.requestId))throw Error("Требуется подтверждение привязки администратором. Номер заявки: "+d.requestId);
 if(!r.ok||d.status!=="authenticated"||!/^dy1\.[A-Za-z0-9_-]{43}$/.test(d.token))throw Error("Не удалось завершить вход через Яндекс.");
 yandexToken=d.token;
 const me=await apiRequest("/v1/me");
 return {session:{user:me.user},me};
}
async function restoreSession() {
 if(LOCAL_FIXTURE){authReady=true;authSession={user:{id:"fixture-user",name:"Synthetic fixture"}};currentUser=authSession.user;currentOrganization={id:"fixture-tenant",name:"Synthetic fixture"};render();return;}
  authReady = false;
  render();
  if (!authClient || !API_BASE) {
    authReady = true;
    authError = "Вход пока недоступен. Обратитесь к администратору.";
    render();
    return;
  }
  try {
    const restored = await withTimeout((async () => {
      if(yandexCallback){const cb=yandexCallback;yandexCallback=null;return await finishYandex(cb);}
      if(yandexToken){const me=await apiRequest("/v1/me");return {session:{user:me.user},me};}
      const result = await authClient.getSession();
      if (result?.error) throw result.error;
      const data = result?.data;
      const session = data?.session && data?.user ? { ...data.session, user: data.user } : null;
      if (!session?.user) return { session: null, me: null };
      const me = await apiRequest("/v1/me");
      return { session, me };
    })(), 15000, "Не удалось подключиться. Проверьте интернет и повторите вход.");
    authSession = restored.session;
    currentUser = restored.me?.user ?? null;
    currentOrganization = restored.me?.organization ?? null;
    currentRole=restored.me?.membership?.role??null;
  } catch (error) {
    yandexToken=null;
    authSession = null;
    currentUser = null;
    currentOrganization = null;
    currentRole=null;
    authError = userError(error);
  }
  authBusy = false;
  authReady = true;
  render();
  if(googleCallback){const cb=googleCallback;googleCallback=null;if(authSession?.user)void finishGoogleOAuth(cb);else{authError="Сессия DUMICH истекла. Войдите и начните подключение Google заново.";render();}}
  if (authSession?.user && activePath === "/alex") loadConversations();
}
async function loadConversations() {
  if (chatBusy || conversationsLoading) return;
  const epoch = sessionEpoch;
  conversationsLoading = true;
  conversationError = "";
  render();
  try {
    const result = await apiRequest("/v1/conversations");
    if (epoch !== sessionEpoch) return;
    conversations = Array.isArray(result.conversations) ? result.conversations : [];
    if (activeConversationId && !conversations.some(item => item.id === activeConversationId)) {
      activeConversationId = null;
      activeConversation = null;
      conversationMessages = [];
    }
    if (activeConversationId) await loadConversation(activeConversationId, false);
  } catch (error) {
    if (epoch === sessionEpoch) conversationError = error.message;
  } finally {
    if (epoch !== sessionEpoch) return;
    conversationsLoading = false;
    render();
  }
}
async function loadConversation(id, rerender = true) {
  const epoch = sessionEpoch;
  try {
    const result = await apiRequest(`/v1/conversations/${encodeURIComponent(id)}`);
    if (epoch !== sessionEpoch) return;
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
  if (chatBusy || conversationsLoading) return;
  const epoch = sessionEpoch;
  conversationsLoading = true;
  render();
  conversationError = "";
  try {
    const result = await apiRequest("/v1/conversations", {
      method: "POST",
      body: JSON.stringify({ title: "Новый диалог" })
    });
    if (epoch !== sessionEpoch) return;
    const conversation = result.conversation;
    conversations = [conversation, ...conversations.filter(item => item.id !== conversation.id)];
    activeConversationId = conversation.id;
    activeConversation = conversation;
    conversationMessages = [];
  } catch (error) {
    conversationError = error.message;
  }
  if (epoch === sessionEpoch) { conversationsLoading = false; render(); }
}

async function sendChat(text) {
  if (chatBusy || conversationsLoading || !activeConversationId || !currentOrganization || !text || text.length > 12000) return;
  const epoch = sessionEpoch, id = activeConversationId;
  chatBusy = true; conversationError = ""; chatDraft = text; lastExpertKnowledge = null; render();
  let failure = "";
  try {
    const result = await apiRequest("/v1/agent/run", { method: "POST", body: JSON.stringify({ conversation_id: id, message: text }) });
    if (epoch !== sessionEpoch) return;
    chatDraft = "";
    if(result.knowledge&&typeof result.knowledge==="object")lastExpertKnowledge={id,summary:result.knowledge};
    if (result.status !== "completed" || typeof result.response !== "string" || !result.response.trim()) failure = "Не удалось получить ответ помощника. Проверьте историю диалога.";
  } catch (error) { failure = error.message; }
  finally {
    if (epoch === sessionEpoch) {
      await loadConversation(id, false);
      if (epoch === sessionEpoch) { if (failure) conversationError = failure + (conversationError ? " · История: " + conversationError : ""); chatBusy = false; render(); }
    }
  }
}

const icon = (name, cls = "") => `<svg class="icon icon--${name} ${cls}" aria-hidden="true" focusable="false"><use href="#i-${name}"></use></svg>`;
const brandMark = () => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><use href="#i-dumich"></use></svg>`;
const navItem = (item, compact = false) => `<a class="nav-link ${activePath === item.path ? "is-active" : ""} ${compact ? "nav-link--mobile" : ""}" href="${appUrl(item.path)}" data-route="${item.path}" aria-current="${activePath === item.path ? "page" : "false"}">${icon(item.icon)}<span>${item.label}</span></a>`;
const navVisible = id => id!=="integrations"||LOCAL_FIXTURE||["owner","admin"].includes(currentRole);
const pageTitle = (label,actions="") => `<div class="page-heading"><h1>${label}</h1>${actions?`<div class="page-heading-actions">${actions}</div>`:""}</div>`;

function sidebar() {
  return `<aside class="sidebar">
    <a class="brand" href="${appUrl("/home")}" data-route="/home" aria-label="${PRODUCT.workspace} — Главная">
      <span class="brand-mark">${brandMark()}</span><span class="brand-copy"><b>${PRODUCT.workspace}</b><small>Операционное управление</small></span>
    </a>
    <nav class="side-nav" aria-label="Основная навигация">${NAV_GROUPS.map(([label,ids])=>`<div class="nav-section"><div class="nav-group-label">${label}</div>${ids.filter(navVisible).map(id=>navItem(NAV.find(n=>n.id===id))).join("")}</div>`).join("")}</nav>
    <button class="profile-button" data-action="profile"><span class="avatar">D</span><span class="profile-copy"><b>Профиль</b><small>Настройки аккаунта</small></span>${icon("chevron")}</button>
  </aside>`;
}
function topbar() {
  return `<header class="topbar">
    <a class="mobile-brand" href="${appUrl("/home")}" data-route="/home" aria-label="${PRODUCT.workspace} — Главная"><span class="brand-mark">${brandMark()}</span><span class="brand-copy"><b>${PRODUCT.workspace}</b><small>${buildLabel||"by DUMICH AI"}</small></span></a>
    <div class="search-wrap">${icon("search")}<input id="global-search" type="search" placeholder="Найти раздел…" autocomplete="off" aria-label="Поиск по разделам"><div id="search-results" class="search-results" hidden></div></div>
    <div class="topbar-actions">
      <span class="organization-label">${escapeHtml(currentOrganization?.name||"")}</span>
      <span class="date-label">${icon("calendar")}<span id="today-label"></span></span>
      <button class="icon-button" data-action="notifications" aria-label="Уведомления">${icon("bell")}</button>
      <button class="icon-button profile-icon" data-action="profile" aria-label="Профиль">${icon("user")}</button>
    </div>
    <div class="popover notice-popover" id="notice-popover" hidden><b>Уведомления</b><p>Пока нет подключённых источников событий.</p></div>
    <div class="popover profile-popover" id="profile-popover" hidden><b>${escapeHtml(authSession?.user?.name || authSession?.user?.email || "Профиль")}</b><span>${escapeHtml(currentOrganization?.name || currentOrganization?.id || "Организация")}</span><a href="${appUrl("/settings")}" data-route="/settings">Настройки</a><a href="${appUrl("/integrations")}" data-route="/integrations">Подключения</a><button data-action="signout">Выйти</button></div>
  </header>`;
}
function alexFeature(available=false) {
  return `<section class="card director-alex">
    <div class="director-panel-head"><span class="director-icon">${icon("spark")}</span><h2>ALEX</h2></div>
    <p>Проанализируйте показатели и подготовьте управленческие решения.</p>
    <div class="director-actions"><a class="outline-button" href="${appUrl("/alex")}" data-route="/alex">Открыть ALEX ${icon("arrow")}</a><button type="button" data-management-share ${available?"":"disabled"}>Разобрать показатели</button></div>
  </section>`;
}

let dashboardScope={epoch:-1};
function dashboardDate(){return new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date()).reduce((a,p)=>(a[p.type]=p.value,a),{});}
function dashboardPeriod(){const d=dashboardDate(),end=d.year+"-"+d.month+"-"+d.day;return {start:end.slice(0,8)+"01",end};}
function dashboardAllowed(){return !LOCAL_FIXTURE&&["owner","admin"].includes(currentRole);}
function dashboardState(){
 if(dashboardScope.epoch!==sessionEpoch)dashboardScope={epoch:sessionEpoch,...dashboardPeriod(),objectId:"",objects:[],mode:"operational",attempted:false,busy:false,error:"",summary:null};
 return dashboardScope;
}
async function loadDashboard(change=null){
 if(!dashboardAllowed())return;
 const s=dashboardState();if(s.busy)return;
 if(change){
  const switching=change.mode&&change.mode!==s.mode;
  Object.assign(s,change);
  if(switching&&s.mode==="accounting"){const d=new Date(s.start),last=new Date(s.end);if(Number.isFinite(d.getTime())&&Number.isFinite(last.getTime())){s.start=s.start.slice(0,8)+"01";s.end=monthEnd(s.end.slice(0,8)+"01");if(s.start===moscowMonth()){const prev=new Date(s.start);prev.setUTCMonth(prev.getUTCMonth()-1);s.start=prev.toISOString().slice(0,10);s.end=monthEnd(s.start);}}}
 }
 if(!FINANCE_PERIOD_UI)s.mode="operational";
 const {start,end}=s;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!/^\d{4}-\d{2}-\d{2}$/.test(end)||end<start||(Date.parse(end)-Date.parse(start))/86400000>366){s.error="Проверьте период (до 366 дней).";s.summary=null;render();return;}
 const epoch=sessionEpoch;
 s.busy=true;s.attempted=true;s.error="";s.summary=null;
 if(activePath==="/home")render();
 const q=new URLSearchParams({start,end});
 try{
  let data;
  if(s.mode==="accounting"){
   const from=start.slice(0,8)+"01",to=end.slice(0,8)+"01";
   const params=new URLSearchParams({from,to,...(s.objectId?{objectId:s.objectId}:{})});
   data=await apiRequest("/v1/business/finance-periods?"+params);
   if(epoch!==sessionEpoch||dashboardScope!==s)return;
   s.objects=data.objects||[];
   if(!s.objectId&&s.objects.filter(o=>o.active).length===1){s.objectId=s.objects.find(o=>o.active).id;params.set("objectId",s.objectId);data=await apiRequest("/v1/business/finance-periods?"+params);}
   if(epoch!==sessionEpoch||dashboardScope!==s)return;
   if(s.objectId)s.summary=summarizeApprovedPeriods(data,{objectId:s.objectId,start,end});
   return;
  }
  if(s.objectId){q.set("objectId",s.objectId);data=await apiRequest("/v1/business/finance?"+q);}
  else{
   const catalog=await apiRequest("/v1/business/finance?"+q);
   if(epoch!==sessionEpoch||dashboardScope!==s)return;
   s.objects=catalog.objects||[];
   const active=s.objects.filter(o=>o.active);
   const withRecords=new Set((catalog.records||[]).filter(r=>r.status!=="archived"&&active.some(o=>o.id===r.objectId)).map(r=>r.objectId));
   // Default only when one active object or one unambiguous source has records; never sum network and child objects.
   const choice=active.length===1?active[0].id:catalog.total===catalog.records?.length&&withRecords.size===1?[...withRecords][0]:"";
   if(choice){s.objectId=choice;q.set("objectId",choice);data=await apiRequest("/v1/business/finance?"+q);}
  }
  if(epoch!==sessionEpoch||dashboardScope!==s)return;
  if(data){s.objects=data.objects||[];if(!s.objects.some(o=>o.id===s.objectId))throw Error("scope");s.summary=summarizeJournalFinance(data,{objectId:s.objectId,start,end});}
 }catch(e){if(epoch===sessionEpoch&&dashboardScope===s){s.summary=null;s.error="Не удалось загрузить выбранный финансовый источник. Проверьте доступ и обновите данные.";}}
 finally{if(epoch===sessionEpoch&&dashboardScope===s){s.busy=false;if(activePath==="/home")render();}}
}
function dashboardSelector(){
 const s=dashboardState(),disabled=s.busy||!dashboardAllowed()?"disabled":"";
 const reason={whole_months:"Бухгалтерские показатели доступны только за полные календарные месяцы.",not_approved:"Не все выбранные месяцы утверждены.",empty:"За выбранный период нет записей.",truncated:"Более 200 записей: сократите период.",scope:"Проверьте объект.",duplicate:"Есть несколько записей за день.",basis:"Валюта или учёт НДС различаются. Суммирование отключено."};
 const f=s.summary?.finance,check=s.summary?.reason==="ok";
 const status=!dashboardAllowed()?"Данные доступны владельцу и администратору.":s.busy?"Загрузка…":s.error||(!s.objectId?"Выберите объект.":f?(s.mode==="accounting"?"Утверждённые отчёты · "+s.summary.records+" мес. · "+(s.summary.pendingCorrections?"есть версии на пересмотре · ":""):"Финансовый журнал · "+s.summary.days+" дней с записями · ")+f.taxBasis:reason[s.summary?.reason]||"");
 return `<section class="card dashboard-scope director-scope" aria-label="Объект и период отчёта">
 <form data-dashboard-scope>
 <label class="scope-object">Объект<select name="objectId" aria-label="Объект дашборда" ${disabled}><option value="">Выберите объект</option>${s.objects.map(o=>`<option value="${escapeHtml(o.id)}" ${o.id===s.objectId?"selected":""}>${escapeHtml(o.name+(o.active?"":" (неактивен)"))}</option>`).join("")}</select></label>
 ${FINANCE_PERIOD_UI?`<label>Учёт<select name="mode" aria-label="Вид финансового учёта" ${disabled}><option value="operational" ${s.mode==="operational"?"selected":""}>Оперативные</option><option value="accounting" ${s.mode==="accounting"?"selected":""}>Бухгалтерские</option></select></label>`:""}
 <label>С<input type="date" name="start" value="${escapeHtml(s.start)}" required ${disabled}></label><label>По<input type="date" name="end" value="${escapeHtml(s.end)}" required ${disabled}></label>
 <button class="scope-refresh" type="submit" ${disabled}>Обновить</button></form>
 <p class="scope-status ${check?"scope-status--ready":""}" role="status">${escapeHtml(status)}</p></section>`;
}
document.addEventListener("submit",e=>{const f=e.target;if(!f.matches("[data-dashboard-scope]"))return;e.preventDefault();const d=new FormData(f);void loadDashboard({mode:String(d.get("mode")||"operational"),objectId:String(d.get("objectId")||""),start:String(d.get("start")||""),end:String(d.get("end")||"")});});
document.addEventListener("change",e=>{const f=e.target.closest("[data-dashboard-scope]");if(!f||!["objectId","mode"].includes(e.target.name))return;if(f.checkValidity())f.requestSubmit();});
function scopedDashboardOverview(){
 const s=dashboardState(),f=dashboardAllowed()?s.summary?.finance:null;
 const board=nativeBoards.epoch===sessionEpoch&&s.objectId&&nativeBoards.detail?.objectId===s.objectId?nativeBoards.detail:null;
 const base=buildManagementOverview({finance:f,guests:null,board});
 return {...base,finance:f||null,scope:s.mode==="accounting"?"selected_object_approved_accounting":"selected_object_finance_journal"};
}

function managementOverview(){
 if(activePath==="/home")return scopedDashboardOverview();
 return buildManagementOverview({finance:iikoLive.epoch===sessionEpoch?iikoLive.report:null,guests:guestAnalytics?.epoch===sessionEpoch?guestAnalytics.result:null,board:nativeBoards.epoch===sessionEpoch?nativeBoards.detail:null});
}
function managementPanel(){
 const o=managementOverview(),fmt=v=>v===null||v===undefined?"Нет данных":escapeHtml(Number(v).toLocaleString("ru-RU",{maximumFractionDigits:2}));
 const card=(title,path,scope,rows)=>`<article class="card memory-card"><h2>${title}</h2><p>${escapeHtml(scope)}</p><dl>${rows.map(([k,v])=>`<dt>${k}</dt><dd>${fmt(v)}</dd>`).join("")}</dl><a data-route="${path}" href="${appUrl(path)}">Открыть раздел</a></article>`;
 const f=o.finance,g=o.guests,b=o.operations;
 return `<section class="card memory-card"><h2>Единый управленческий центр</h2><p>Обзор доступных данных текущего сеанса. Источники показаны отдельно: не является сводным отчётом сети.</p><div class="integration-grid">${card("Финансы и экономика","/finance",f?(activePath==="/home"?(dashboardState().objects.find(o=>o.id===f.objectId)?.name||"Объект"):f.objectId)+" · "+f.period.start+" — "+f.period.end+" · "+ruCurrency(f.currency):"Загрузите финансовый отчёт", [["Выручка",f?.revenue],["Себестоимость",f?.cost],["Доля себестоимости, %",f?.foodCost],["Операционная прибыль",f?.operatingProfit]])}${card("Операционное управление","/tasks",b?"Только выбранная доска и загруженные строки":"Выберите рабочую доску",[["Открыто",b?.open],["Выполнено",b?.completed],["Просрочено",b?.overdue]])}${card("Гости и лояльность","/guests",g?g.period.start+" — "+g.period.end+" · "+ruCurrency(g.currency)+" · объект не подтверждён":"Импортируйте гостевые данные",[["Гости",g?.guests],["Повторные гости, %",g?.repeatRate],["Накопленная выручка на гостя",g?.observedLtv]])}</div><button data-management-share ${!f&&!g&&!b?"disabled":""}>Подготовить анализ для АЛЕКСА</button><p>Данные передаются только после отправки черновика пользователем.</p></section>`;
}
document.addEventListener("click",e=>{if(!e.target.closest("[data-management-share]")||chatBusy)return;const o=managementOverview();if(!o.finance&&!o.guests&&!o.operations)return;if(chatDraft&&!confirm("Заменить текущий черновик АЛЕКС?"))return;chatDraft="Проанализируй доступные агрегированные показатели. Не объединяй разные периоды и объекты, укажи ограничения и предложи действия.\n"+JSON.stringify(o,null,2);navigate("/alex");});
function overviewKpi(label,value,glyph,note,unit=""){
 const shown=typeof value==="number"&&Number.isFinite(value)?value.toLocaleString("ru-RU",{maximumFractionDigits:2})+(unit?" "+ruCurrency(unit):""):"—";
 return `<article class="card kpi-card"><div class="kpi-top"><span>${label}</span>${icon(glyph)}</div><div class="kpi-empty">${escapeHtml(shown)}</div><p>${escapeHtml(note)}</p></article>`;
}
function sectionIndex(items){return items.length>1?`<nav class="section-index" aria-label="Разделы страницы">${items.map(([id,label])=>`<button type="button" aria-controls="${id}" data-scroll-section="${id}">${label}</button>`).join("")}</nav>`:"";}
function workspaceSection(id,html){return html?`<div class="workspace-section" id="${id}" tabindex="-1">${html}</div>`:"";}
document.addEventListener("click",e=>{const b=e.target.closest("[data-scroll-section]");if(!b)return;const el=document.getElementById(b.dataset.scrollSection);if(el){el.scrollIntoView({block:"start",behavior:"auto"});el.focus({preventScroll:true});}});
function quickLinks(items){
 return `<div class="quick-actions">${items.map(([path,glyph,label])=>`<a class="quick-action" href="${appUrl(path)}" data-route="${path}">${icon(glyph)}<span>${label}</span></a>`).join("")}</div>`;
}
function dashboard() {
 const o=managementOverview(),f=o.finance,b=o.operations,s=dashboardState();
 const basis=f?.currency,source=s.mode==="accounting"?"Утверждённый отчёт":"Оперативный учёт";
 const num=v=>typeof v==="number"&&Number.isFinite(v)?v.toLocaleString("ru-RU",{maximumFractionDigits:2}):"—";
 const metric=(label,v,glyph,unit=basis)=>overviewKpi(label,v,glyph,v==null?"Нет данных":source,unit);
 return `<main class="workspace graphite-dashboard director-dashboard">
 <div class="director-header"><div><h1>Обзор бизнеса</h1><p><span id="today-context"></span></p></div><a class="outline-button director-report-link" data-route="/analytics" href="${appUrl("/analytics")}">${icon("chart")} Отчёты</a></div>
 ${dashboardSelector()}
 <section class="director-metrics"><div class="director-section-head"><div><h2>Финансы</h2><p>${source}</p></div><a href="${appUrl("/finance")}" data-route="/finance">Подробнее ${icon("arrow")}</a></div>
 <div class="kpi-grid" aria-label="Ключевые финансовые показатели">
 ${metric("Выручка",f?.revenue,"wallet")}
 ${metric("Операционная прибыль",f?.operatingProfit,"chart")}
 ${metric("Себестоимость",f?.cost,"receipt")}
 ${metric("ФОТ",f?.labor,"users")}
 ${metric("Себестоимость / выручка",f?.foodCost,"database","%")}
 ${metric("ФОТ / выручка",f?.laborCost,"chart","%")}
 ${s.mode==="accounting"?metric("Чистая прибыль",f?.netProfit,"chart"):""}
 </div></section>
 ${s.mode==="accounting"&&f?'<section class="card memory-card"><h2>Расходы утверждённого отчёта</h2><dl>'+[["Себестоимость",f.cost],["ФОТ",f.labor],["Аренда",f.rent],["Прочие операционные",f.other],["Внереализационные расходы",f.nonOperatingExpense],["Налог на прибыль",f.incomeTax]].map(([label,v])=>'<dt>'+label+'</dt><dd>'+(v==null?"—":escapeHtml(v.toLocaleString("ru-RU",{maximumFractionDigits:2})+" "+ruCurrency(f.currency)))+'</dd>').join("")+'</dl><a data-route="/finance" href="'+appUrl("/finance")+'">Статьи, сверка и архив</a></section>':""}
 <section class="director-decision-grid">
  <article class="card director-tasks">
   <div class="director-panel-head"><span class="director-icon">${icon("check")}</span><h2>Контроль исполнения</h2></div>
   <div class="director-counts"><div><span>Открыто</span><strong>${num(b?.open)}</strong></div><div><span>Просрочено</span><strong class="${b?.overdue>0?"director-overdue":""}">${num(b?.overdue)}</strong></div><div><span>Выполнено</span><strong>${num(b?.completed)}</strong></div></div>
   <p>${b?"Только выбранная доска и загруженные задачи.":"Выберите рабочую доску для этого объекта."}</p>
   <a class="outline-button" href="${appUrl("/tasks")}" data-route="/tasks">Открыть задачи ${icon("arrow")}</a>
  </article>
  ${alexFeature(!!(f||b))}
 </section>
 <section class="director-workspaces"><h2>Рабочие разделы</h2>${quickLinks([["/operations","clipboard","Операции"],["/people","users","Персонал"],["/guests","heart","Гости и лояльность"],["/marketing","megaphone","Маркетинг"],["/audits","shield","Аудиты"],["/objects","building","Организация и объекты"]])}</section>
 </main>`;
}

let periodCompare={epoch:-1,form:{},objects:[],busy:false,result:null,error:""};
function periodComparisonPanel(){
 const s=periodCompare.epoch===sessionEpoch?periodCompare:{form:{},objects:[],busy:false,result:null,error:""};
 const v=k=>escapeHtml(s.form[k]||""),r=s.result,fmt=n=>n==null?"—":Number(n).toLocaleString("ru-RU",{maximumFractionDigits:2}),delta=n=>n==null?"—":(n>0?"+":"")+fmt(n);
 const disabled=s.busy||LOCAL_FIXTURE?"disabled":"";
 return `<section class="card memory-card period-comparison"><div class="section-head"><div><span class="eyebrow">АНАЛИТИКА</span><h2>Сравнение периодов</h2></div></div><form class="memory-form" data-period-compare>
 <label>Источник<select name="source"><option value="remarked" ${s.form.source==="iiko"?"":"selected"}>ReMarked · гости и лояльность</option><option value="iiko" ${s.form.source==="iiko"?"selected":""}>iiko · продажи и себестоимость</option></select></label>
 <button type="button" class="outline-button" data-compare-objects ${disabled}>Загрузить предприятия</button>
 <label>Предприятие<select name="objectId" required><option value="">Выберите предприятие</option>${s.objects.map(o=>`<option value="${escapeHtml(o.id)}" ${s.form.objectId===o.id?"selected":""}>${escapeHtml(o.name)}</option>`).join("")}</select></label>
 <label>Способ сравнения<select name="preset" data-compare-preset><option value="custom" ${!s.form.preset||s.form.preset==="custom"?"selected":""}>Произвольные периоды</option><option value="previous" ${s.form.preset==="previous"?"selected":""}>Предыдущий равный период</option><option value="year" ${s.form.preset==="year"?"selected":""}>Те же даты прошлого года</option></select></label>
 <div class="period-pair"><fieldset><legend>Период A · отчётный</legend><label>С<input name="aStart" type="date" required value="${v("aStart")}"></label><label>По<input name="aEnd" type="date" required value="${v("aEnd")}"></label></fieldset><fieldset><legend>Период B · базовый</legend><label>С<input name="bStart" type="date" required value="${v("bStart")}"></label><label>По<input name="bEnd" type="date" required value="${v("bEnd")}"></label></fieldset></div>
 <button ${disabled}>Сравнить периоды</button></form><p role="status">${escapeHtml(s.error|| (s.busy?"Загрузка двух отчётов…":""))}</p>
 ${r?`<p>${escapeHtml(r.a.start)} — ${escapeHtml(r.a.end)} против ${escapeHtml(r.b.start)} — ${escapeHtml(r.b.end)} · ${r.a.days} / ${r.b.days} дней</p>${r.warning?`<p role="alert">${escapeHtml(r.warning)}</p>`:""}<div class="period-metrics">${r.rows.map(m=>`<article class="card period-metric"><h3>${escapeHtml(m.label)}</h3><div class="period-values"><div><small>Период A</small><b>${fmt(m.a)} ${escapeHtml(m.unit)}</b></div><div><small>Период B</small><b>${fmt(m.b)} ${escapeHtml(m.unit)}</b></div></div><p>Изменение: <strong>${delta(m.delta)} ${m.rate?"п.п.":escapeHtml(m.unit)}</strong>${m.relative==null?"":` · ${delta(m.relative)}%`}</p></article>`).join("")}</div><button class="outline-button" data-compare-alex ${r.comparable&&!chatBusy?"":"disabled"}>Разобрать изменения с ALEX</button>`:""}<p>Периоды включают обе даты. Отсутствие данных не означает ноль. ReMarked — маркетинговая выборка, не общая выручка.</p></section>`;
}
function compareDate(v){return /^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;}
function applyComparePreset(form){
 const a=form.elements.aStart.value,b=form.elements.aEnd.value,mode=form.elements.preset.value;
 if(!compareDate(a)||!compareDate(b)||a>b||mode==="custom")return;
 const day=86400000,iso=t=>new Date(t).toISOString().slice(0,10);
 if(mode==="previous"){form.elements.bEnd.value=iso(Date.parse(a)-day);form.elements.bStart.value=iso(Date.parse(a)-(1+(Date.parse(b)-Date.parse(a))/day)*day);}
 else if(mode==="year"){const prev=v=>{const [y,m,d]=v.split("-").map(Number);return iso(Date.UTC(y-1,m-1,Math.min(d,new Date(Date.UTC(y-1,m,0)).getUTCDate())));};form.elements.bStart.value=prev(a);form.elements.bEnd.value=prev(b);}
}
document.addEventListener("change",e=>{const f=e.target.form;if(!f?.matches("[data-period-compare]"))return;if(["preset","aStart","aEnd"].includes(e.target.name))applyComparePreset(f);if(periodCompare.epoch!==sessionEpoch)periodCompare={epoch:sessionEpoch,form:{},objects:[],busy:false,result:null,error:""};if(periodCompare.busy)return;periodCompare.form=Object.fromEntries(new FormData(f));if(periodCompare.result){periodCompare.result=null;render();}});
document.addEventListener("click",async e=>{
 const button=e.target.closest("[data-compare-objects]");if(!button||LOCAL_FIXTURE||periodCompare.busy&&periodCompare.epoch===sessionEpoch)return;
 const epoch=sessionEpoch,form=Object.fromEntries(new FormData(button.form));periodCompare={epoch,form,objects:[],busy:true,result:null,error:""};const state=periodCompare;render();
 try{const d=await apiRequest("/v1/integrations/connections");if(epoch===sessionEpoch&&state===periodCompare)state.objects=(d.objects||[]).filter(o=>o.active!==false);}
 catch{if(epoch===sessionEpoch&&state===periodCompare)state.error="Не удалось загрузить предприятия.";}
 finally{if(epoch===sessionEpoch&&state===periodCompare){state.busy=false;if(activePath==="/analytics"||activePath==="/alex")render();}}
});
document.addEventListener("submit",async e=>{
 const f=e.target;if(!f.matches("[data-period-compare]"))return;e.preventDefault();
 if(LOCAL_FIXTURE||periodCompare.busy&&periodCompare.epoch===sessionEpoch)return;
 const v=Object.fromEntries(new FormData(f)),epoch=sessionEpoch,objects=periodCompare.objects||[],max=v.source==="iiko"?31:365;
 const range=(start,end)=>({start,end,days:compareDate(start)&&compareDate(end)?(Date.parse(end)-Date.parse(start))/86400000+1:0});
 const a=range(v.aStart,v.aEnd),b=range(v.bStart,v.bEnd);
 periodCompare={epoch,form:v,objects,busy:false,result:null,error:""};const state=periodCompare;
 if(!["iiko","remarked"].includes(v.source)||!objects.some(o=>o.id===v.objectId)||[a,b].some(p=>p.days<1||p.days>max)){state.error="Выберите предприятие и два корректных периода до "+max+" дней.";render();return;}
 state.busy=true;render();
 try{
 const load=async p=>{const d=await apiRequest(v.source==="iiko"?"/v1/finance/iiko/sales":"/v1/integrations/connections/remarked/analytics",{method:"POST",body:JSON.stringify({objectId:v.objectId,start:p.start,end:p.end})});if(d.report?.period?.start!==p.start||d.report?.period?.end!==p.end)throw Error("period");return d.report;};
 const x=await load(a);if(epoch!==sessionEpoch||state!==periodCompare)return;const y=await load(b);if(epoch!==sessionEpoch||state!==periodCompare)return;
 const iiko=v.source==="iiko";
 if(iiko&&(x.objectId!==v.objectId||y.objectId!==v.objectId||x.currency!==y.currency||x.taxBasis!==y.taxBasis||!x.currency||!["net","gross"].includes(x.taxBasis)))throw Error("scope");
 if(!iiko&&(x.objectId!==v.objectId||y.objectId!==v.objectId||!x.sourceRevision||x.sourceRevision!==y.sourceRevision||x.method!==y.method))throw Error("scope");
 const complete=iiko?true:x.coverage?.complete===true&&y.coverage?.complete===true;
 const comparable=complete&&a.days===b.days;
 const defs=iiko?[["Выручка",x.revenue,y.revenue,x.currency,false],["Себестоимость",x.cost,y.cost,x.currency,false],["Доля себестоимости",x.foodCost,y.foodCost,"%",true],["Выручка в день",x.revenue==null?null:x.revenue/a.days,y.revenue==null?null:y.revenue/b.days,x.currency,false]]:[["Продажи в выборке",x.observedSalesAmount,y.observedSalesAmount,"ед. источника",false],["Чеки",x.salesReceipts,y.salesReceipts,"",false],["Идентифицированные гости",x.identifiedGuests,y.identifiedGuests,"",false],["Идентификация чеков",x.identificationRate,y.identificationRate,"%",true],["Выручка за период на гостя",x.ltv?.averageRevenue,y.ltv?.averageRevenue,"ед. источника",false],["Повторные гости",x.retention?.repeatRate,y.retention?.repeatRate,"%",true],["Средний чек",x.salesReceipts>0?x.observedSalesAmount/x.salesReceipts:null,y.salesReceipts>0?y.observedSalesAmount/y.salesReceipts:null,"ед. источника",false]];
 const num=n=>typeof n==="number"&&Number.isFinite(n)?n:null;
 state.result={source:v.source,objectId:v.objectId,a,b,comparable,warning:!complete?"История неполная: изменения не рассчитываются.":a.days!==b.days?"Разная длительность: изменения не рассчитываются. Выберите равные периоды.":"",rows:defs.map(([label,va,vb,unit,rate])=>{const aa=num(va),bb=num(vb),delta=comparable&&aa!==null&&bb!==null?aa-bb:null;return {label,a:aa,b:bb,unit,rate,delta,relative:delta!==null&&!rate&&bb>0?delta/bb*100:null};})};
 }catch{if(epoch===sessionEpoch&&state===periodCompare)state.error="Сравнение недоступно: проверьте подключение, права и сопоставимость отчётов.";}
 finally{if(epoch===sessionEpoch&&state===periodCompare){state.busy=false;if(activePath==="/analytics"||activePath==="/alex")render();}}
});
document.addEventListener("click",e=>{if(!e.target.closest("[data-compare-alex]")||chatBusy||periodCompare.epoch!==sessionEpoch||!periodCompare.result?.comparable)return;if(chatDraft&&!confirm("Заменить черновик ALEX?"))return;chatDraft="Проанализируй сравнение периодов одного предприятия. Отдели факты от причин-гипотез, предложи проверяемые действия. Не создавай задач без подтверждения. "+JSON.stringify(periodCompare.result);alexAnalysisSelection={source:"comparison",focus:"diagnosis"};if(activePath==="/alex"){render();document.querySelector("#alex-form")?.scrollIntoView({block:"center"});}else navigate("/alex");});

function reportsPage(){
 const o=managementOverview(),f=o.finance;
 return `<main class="workspace">${pageTitle("Аналитика и отчёты")}${sectionIndex([["report-sources","Источники"],["report-periods","Сравнение"],["report-journals","Журналы"],["report-management","Сводка"],["report-forecast","Прогноз"]])}
 <section class="card workspace-section" id="report-sources" tabindex="-1"><h2>Источники и отчёты</h2><div class="report-links">${[["/finance","wallet","Финансы и экономика","Доходы, расходы и инвестиции"],["/guests","users","Гости и лояльность","Посещения и ценность гостей"],["/marketing","chart","Маркетинг","Кампании и результаты"],["/knowledge","book","Документы","Анализ доступных файлов"],["/integrations","link","Подключения","Источники данных и диагностика"]].map(([path,glyph,label,desc])=>`<a class="report-link" href="${appUrl(path)}" data-route="${path}"><span class="section-symbol">${icon(glyph)}</span><div><b>${label}</b><small>${desc}</small></div>${icon("arrow")}</a>`).join("")}</div></section>
 <div class="workspace-section" id="report-periods" tabindex="-1">${periodComparisonPanel()}</div><div class="workspace-section" id="report-journals" tabindex="-1">${businessUI.reportPanel()}</div><div class="workspace-section" id="report-management" tabindex="-1">${managementPanel()}</div><section class="card workspace-section" id="report-forecast" tabindex="-1"><h2>Прогнозирование</h2><p>Сценарные инвестиционные расчёты доступны в финансовом разделе. Прогноз динамики выручки требует исторического ряда; автоматический прогноз пока недоступен.</p><a class="outline-button" href="${appUrl("/finance")}" data-route="/finance">Перейти к расчётам ${icon("arrow")}</a></section></main>`;
}
function memoryPage() {
 return `<main class="workspace memory-workspace">
  ${pageTitle("Память организации")}
  <p class="welcome-subtitle">Рабочие сведения организации сохраняются отдельно от истории диалогов и доступны только вашей организации.</p>
  <section class="card memory-card">
   <div class="section-head"><div><span class="eyebrow">РАБОЧИЕ СВЕДЕНИЯ</span><h2>Сохранение и просмотр сведений</h2></div><span class="status-tag status-tag--muted">Защищённое хранилище</span></div>
   <form id="memory-form" class="memory-form">
    <label>Группа сведений<input name="namespace" value="profile" maxlength="160" required></label>
    <label>Название записи<input name="key" placeholder="например, основной ресторан" maxlength="160" required></label>
    <label class="memory-value">Содержание записи<textarea name="value" rows="5" placeholder='{"ресторан":"Название","город":"Город"}'></textarea><small>Сохраняйте только рабочие сведения. Не записывайте пароли, ключи доступа и платёжные секреты.</small></label>
    <div class="memory-actions"><button type="submit" name="intent" value="read" class="outline-button" ${memoryBusy ? "disabled" : ""}>Прочитать факт</button><button type="submit" name="intent" value="save" class="auth-submit" ${memoryBusy ? "disabled" : ""}>Сохранить в память</button></div>
   </form>
   ${memoryError ? `<div class="auth-error" role="alert">${escapeHtml(memoryError)}</div>` : ""}
   ${memoryResult ? `<div class="memory-result"><b>Результат: ${escapeHtml(memoryResult.status?ruStatus(memoryResult.status):"Получено")}</b><pre>${escapeHtml(typeof memoryResult.value==="string"?memoryResult.value:JSON.stringify(memoryResult.value??null,null,2))}</pre></div>` : ""}
  </section>
  <p class="memory-note">Сохранённые сведения можно прочитать в этом разделе. Автоматическое использование сведений помощником пока не подтверждено.</p>
 </main>`;
}

function alexTaskSource(){
 const p=alexSelectedMessage;
 if(p&&p.conversationId===activeConversationId){
  const m=conversationMessages.find(m=>m.role==="assistant"&&String(m.id)===p.messageId);
  if(m&&typeof m.content==="string"&&m.content.trim())return {key:"message:"+p.conversationId+":"+p.messageId,kind:"message",text:m.content,caption:"Ответ ALEX от "+new Date(m.created_at).toLocaleString("ru-RU")};
 }
 if(decisionDraft?.deviation)return {key:decisionDraft,kind:"deviation",text:decisionDraft.metric+" · "+decisionDraft.scope+" · "+decisionDraft.period,caption:"Отклонение от утверждённой цели"};
 return null;
}
function alexTaskStateFor(source){
 if(!alexTaskStates.has(source.key)){
  const suggested=source.kind==="message"?source.text.match(/^\s*(?:[-*]\s*)?(?:\*\*)?Поручение(?:\*\*)?\s*:\s*(?:\*\*)?([^\n]+)$/mi)?.[1]?.replace(/\*\*/g,"").trim()||"":"";
  alexTaskStates.set(source.key,{phase:"draft",draft:{action:suggested.length<=177?suggested:"",assigneeId:"",due:""},review:null,status:"",taskId:null});
 }
 return alexTaskStates.get(source.key);
}
const decisionPriorities={normal:"Обычный",high:"Высокий",critical:"Критический"};
const deliveryLabels={pending:"В очереди",sending:"Отправляется",sent:"Доставлено",failed:"Ошибка отправки",uncertain:"Результат не подтверждён",cancelled:"Отменено"};
const deliveryKey=r=>JSON.stringify([r.connectionId,r.chatId,r.revision]);
function boardDeliveryFields(values={}){
 const b=nativeBoards.detail,d=nativeBoards.telegram;
 if(LOCAL_FIXTURE||!b||!["owner","admin"].includes(currentRole))return "";
 if(!b.objectId)return '<small>Для Telegram нужна доска с точной привязкой к ресторану.</small>';
 if(!d)return '<small>Состояние Telegram не проверено. Создание задачи без отправки доступно.</small>';
 if(!d.routes?.length)return '<small>Нет разрешённых групп для этой доски. Настройте Telegram в интеграциях.</small>';
 return `<label>Доставка поручения<select name="telegramRoute"><option value="">Только в Dumich COO</option>${d.routes.map(r=>`<option value="${escapeHtml(deliveryKey(r))}" ${values.telegramRoute===deliveryKey(r)?"selected":""}>${escapeHtml(r.label)}</option>`).join("")}</select></label><small>После подтверждения задача попадёт в очередь выбранной группы. Ответственный должен заранее подключить уведомления бота.</small>`;
}
function decisionFields(values={}){
 return `<label>Срок исполнения по Москве<input type="date" name="due" required value="${escapeHtml(values.due||"")}"></label><label>Критерий закрытия<input name="criterion" maxlength="500" required value="${escapeHtml(values.criterion??"Представить результат и подтверждение руководителю")}"></label><label>Приоритет<select name="priority">${Object.entries(decisionPriorities).map(([v,l])=>`<option value="${v}" ${v===values.priority?"selected":""}>${l}</option>`).join("")}</select></label>${boardDeliveryFields(values)}`;
}
function decisionPlan(values,objectId,source){
 const route=values.telegramRoute?nativeBoards.telegram?.routes?.find(r=>deliveryKey(r)===values.telegramRoute):null;
 if(values.telegramRoute&&(!route||!objectId||nativeBoards.detail?.objectId!==objectId))throw Error("Маршрут Telegram изменился. Обновите доску.");
 return {confirm:true,objectId:objectId||null,criterion:values.criterion,priority:values.priority,dueDate:values.due,source,...(route?{dispatch:{confirm:true,connectionId:route.connectionId,chatId:route.chatId,revision:Number(route.revision)}}:{})};
}
function alexDecisionTask(){
 const source=alexTaskSource();if(!source)return "";
 const state=alexTaskStateFor(source),s=nativeBoards.epoch===sessionEpoch?nativeBoards:{boards:[],detail:null,busy:false,error:""};
 const b=s.detail,canEdit=b&&["owner","editor"].includes(b.role)&&b.members?.length>0;
 const r=state.review,locked=["sending","created","uncertain"].includes(state.phase),disabled=LOCAL_FIXTURE||s.busy||locked;
 const fmt=v=>escapeHtml(v||"");
 const sourceBlock=source.kind==="message"?`<details data-persist-panel="alex-task-source"><summary>Исходная рекомендация ALEX</summary><p class="alex-source-text">${fmt(source.text)}</p></details><button type="button" class="outline-button" data-alex-clear-source ${state.phase==="sending"?"disabled":""}>Выбрать другую рекомендацию</button>`:`<p>${fmt(source.text)}</p><button type="button" class="outline-button" data-decision-alex>Подготовить решение с ALEX</button>`;
 const review=r?`<div class="alex-task-review"><h4>Проверьте поручение перед созданием</h4><dl><dt>Поручение</dt><dd>${fmt(r.title)} · срок ${fmt(r.due)}</dd><dt>Критерий</dt><dd>${fmt(r.plan.criterion)}</dd><dt>Приоритет</dt><dd>${fmt(decisionPriorities[r.plan.priority])}</dd><dt>Доска</dt><dd>${fmt(r.boardTitle)}</dd><dt>Объект</dt><dd>${fmt(boardObjectName(r))}</dd><dt>Ответственный</dt><dd>${fmt(memberName(r.assigneeId))}</dd><dt>Срок</dt><dd>${fmt(r.due)}</dd><dt>Telegram</dt><dd>${fmt(r.deliveryLabel||"Без отправки")}</dd></dl>${state.phase==="review"?`<form class="memory-form" data-alex-task-confirm><label><input type="checkbox" name="confirm" required> Подтверждаю поручение, доску, объект, исполнителя, срок и выбранный маршрут отправки</label><button ${LOCAL_FIXTURE?"disabled":""}>Подтвердить и создать задачу</button><button type="button" class="outline-button" data-alex-task-edit>Редактировать</button></form>`:""}</div>`:"";
 const draft=state.phase==="draft"?`<button type="button" class="outline-button" data-native-board="list" ${disabled?"disabled":""}>Загрузить рабочие доски</button><p role="status">${fmt(s.error)}</p><div class="alex-board-choices">${s.boards.map(x=>`<button type="button" class="outline-button" data-native-board="detail" data-board-id="${fmt(x.id)}" ${disabled?"disabled":""}>${fmt(x.title)}</button>`).join("")}</div>${canEdit?`<form class="memory-form" data-alex-task><p>Доска: ${fmt(b.title)} · объект: ${fmt(boardObjectName(b))}</p><label>Поручение<input name="action" required maxlength="177" value="${fmt(state.draft.action)}" placeholder="Укажите конкретное действие"></label><label>Ответственный<select name="assigneeId" required><option value="">Выберите участника</option>${b.members.map(m=>`<option value="${fmt(m.actorId)}" ${state.draft.assigneeId===m.actorId?"selected":""}>${fmt(personName(m))}</option>`).join("")}</select></label>${decisionFields(state.draft)}<button ${s.busy||locked?"disabled":""}>Проверить поручение</button></form>`:"<p>Выберите доску с правом редактирования.</p>"}`:"";
 return `<section class="alex-decision-actions" data-alex-task-workflow><div class="section-head"><div><span class="eyebrow">03 · ИСПОЛНЕНИЕ</span><h3>Поручение из рекомендации</h3></div><span class="status-tag">${({draft:"Черновик",review:"На подтверждении",sending:"Создание",created:"Создано",uncertain:"Проверьте доску"})[state.phase]}</span></div><p>${fmt(source.caption)}</p>${sourceBlock}${draft}${review}<p role="status">${fmt(state.status)}</p>${state.taskId?`<p>Номер задачи: ${fmt(state.taskId)}</p>`:""}<a class="outline-button" data-route="/tasks" href="${appUrl("/tasks")}">Открыть задачи</a></section>`;
}
document.addEventListener("click",e=>{
 const pick=e.target.closest("[data-alex-pick]");
 if(pick){
  if(chatBusy||conversationsLoading||!activeConversationId)return;
  const m=conversationMessages.find(m=>m.role==="assistant"&&String(m.id)===pick.dataset.alexPick);
  if(!m||typeof m.content!=="string"||!m.content.trim())return;
  alexSelectedMessage={conversationId:activeConversationId,messageId:String(m.id)};
  render();document.querySelector("[data-alex-task-workflow]")?.scrollIntoView({block:"start"});return;
 }
 if(e.target.closest("[data-alex-clear-source]")){alexSelectedMessage=null;render();return;}
 if(e.target.closest("[data-alex-task-edit]")){const source=alexTaskSource();if(!source)return;const state=alexTaskStateFor(source);if(state.phase!=="review")return;state.phase="draft";state.review=null;state.status="";render();}
});
function saveAlexTaskDraft(e){const form=e.target.form;if(!form?.matches("[data-alex-task]"))return;const source=alexTaskSource();if(!source)return;const state=alexTaskStateFor(source);if(state.phase==="draft")state.draft=Object.fromEntries(new FormData(form));}
document.addEventListener("input",saveAlexTaskDraft);
document.addEventListener("change",saveAlexTaskDraft);
document.addEventListener("submit",async e=>{
 const form=e.target,prepare=form.matches("[data-alex-task]"),approve=form.matches("[data-alex-task-confirm]");if(!prepare&&!approve)return;e.preventDefault();
 const epoch=sessionEpoch,source=alexTaskSource();if(!source||(nativeBoards.epoch===epoch&&nativeBoards.busy)||(LOCAL_FIXTURE&&approve))return;
 const state=alexTaskStateFor(source);
 if(prepare){
  const b=nativeBoards.epoch===epoch?nativeBoards.detail:null,v=Object.fromEntries(new FormData(form)),action=String(v.action||"").trim(),due=String(v.due||"");
  if(state.phase!=="draft"||!b||!["owner","editor"].includes(b.role)||!action||action.length>177||!compareDate(due)||!b.members.some(m=>m.actorId===v.assigneeId))return;
  const ref=source.kind==="message"?{kind:"message",...alexSelectedMessage}:{kind:"deviation",...decisionDraft};
  let plan;try{plan=decisionPlan(v,b.objectId,ref);}catch(err){state.status=err.message;render();return;}
  state.draft={...v,action,due};state.review=Object.freeze({boardId:b.id,boardTitle:b.title,objectId:b.objectId||null,assigneeId:v.assigneeId,due,title:action,plan,deliveryLabel:nativeBoards.telegram?.routes?.find(r=>deliveryKey(r)===v.telegramRoute)?.label});state.phase="review";state.status="";render();return;
 }
 if(state.phase!=="review"||!state.review||!new FormData(form).has("confirm"))return;
 const r=state.review;
 state.phase="sending";state.status="Проверка прав и создание задачи…";render();
 let sent=false;
 try{
  const path="/v1/task-boards/"+encodeURIComponent(r.boardId);
  const current=(await apiRequest(path)).board;
  if(epoch!==sessionEpoch)return;
  if(!current||current.id!==r.boardId||current.title!==r.boardTitle||(current.objectId||null)!==r.objectId||!["owner","editor"].includes(current.role)||!current.members?.some(m=>m.actorId===r.assigneeId)){
   state.phase="draft";state.review=null;state.status="Доска или участники изменились. Обновите список и подтвердите поручение заново.";return;
  }
  sent=true;
  const result=await apiRequest(path+"/tasks",{method:"POST",body:JSON.stringify({title:r.title,assigneeId:r.assigneeId,plan:r.plan})});
  if(epoch!==sessionEpoch)return;
  if(result?.task?.id){state.phase="created";state.taskId=String(result.task.id);state.status=result.task.duplicate?"Задача уже была создана.":result.task.delivery?"Задача создана. Telegram: "+(deliveryLabels[result.task.delivery]||"Статус уточняется"):"Задача создана на выбранной доске.";}
  else{state.phase="uncertain";state.status="Создание не подтверждено. Проверьте доску перед повтором.";}
 }catch{if(epoch===sessionEpoch){state.phase=sent?"uncertain":"review";state.status=sent?"Создание не подтверждено. Повтор заблокирован в текущем сеансе; проверьте доску.":"Не удалось проверить доску. Задача не отправлена.";}
 }finally{if(epoch===sessionEpoch&&activePath==="/alex")render();}
});

let alexAnalysisSelection={source:"",focus:"diagnosis"};
const alexAnalysisFocus={diagnosis:"Выяви основные изменения, риски и возможные причины",actions:"Предложи приоритетные корректирующие мероприятия и способ проверить результат",questions:"Укажи, какие данные необходимо дополнительно проверить, и почему"};
function alexAnalysisSources(){
 const o=managementOverview(),c=periodCompare.epoch===sessionEpoch?periodCompare.result:null;
 const sources=[];
 const add=(id,label,scope,rows,payload)=>{const metrics=rows.filter(m=>typeof m.value==="number"&&Number.isFinite(m.value));if(metrics.length)sources.push({id,label,scope,metrics,payload});};
 if(c?.comparable)add("comparison","Сравнение периодов",c.a.start+" — "+c.a.end+" / "+c.b.start+" — "+c.b.end,c.rows.filter(m=>m.delta!==null).map(m=>({label:m.label,value:m.delta,unit:m.rate?"п.п.":m.unit})),c);
 if(o.finance){const f=o.finance;add("finance","Финансы · iiko",f.objectId+" · "+f.period.start+" — "+f.period.end,[{label:"Выручка",value:f.revenue,unit:f.currency},{label:"Себестоимость",value:f.cost,unit:f.currency},{label:"Доля себестоимости",value:f.foodCost,unit:"%"},{label:"Операционная прибыль",value:f.operatingProfit,unit:f.currency}],f);}
 const h=historicalGuestState.epoch===sessionEpoch?historicalGuestState.report:null;
 if(h?.coverage?.complete===true)add("history","Гости · ReMarked",h.period.start+" — "+h.period.end+" · сохранённая маркетинговая выборка",[{label:"Чеки",value:h.salesReceipts,unit:""},{label:"Продажи в выборке",value:h.observedSalesAmount,unit:"₽"},{label:"Идентифицированные гости",value:h.identifiedGuests,unit:""},{label:"Повторные гости",value:h.retention?.repeatRate,unit:"%"}],{objectId:historicalGuestState.objectId,period:h.period,coverage:h.coverage,sourceRole:h.sourceRole,financialAuthority:false,salesReceipts:h.salesReceipts,observedSalesAmount:h.observedSalesAmount,identifiedGuests:h.identifiedGuests,repeatRate:h.retention?.repeatRate});
 if(o.guests){const g=o.guests;add("guests","Гости · локальная выгрузка",g.period.start+" — "+g.period.end+" · объект не подтверждён",[{label:"Гости",value:g.guests,unit:""},{label:"Посещения",value:g.visits,unit:""},{label:"Повторные гости",value:g.repeatRate,unit:"%"}],g);}
 if(o.operations){const b=o.operations;add("operations","Исполнение · выбранная доска","Только загруженные задачи выбранной доски",[{label:"Открыто",value:b.open,unit:""},{label:"Выполнено",value:b.completed,unit:""},{label:"Просрочено",value:b.overdue,unit:""}],b);}
 return sources;
}
function alexAnalysisPanel(){
 const sources=alexAnalysisSources(),selected=sources.find(x=>x.id===alexAnalysisSelection.source)||sources[0];
 const fmt=m=>(selected?.id==="comparison"&&m.value>0?"+":"")+m.value.toLocaleString("ru-RU",{maximumFractionDigits:2})+(m.unit?" "+ruCurrency(m.unit):"");
 return `<section class="card memory-card alex-analysis"><div class="section-head"><div><h2>Анализ показателей</h2></div></div><div class="quick-actions"><a class="quick-action" data-route="/finance" href="${appUrl("/finance")}">${icon("wallet")}<span>Финансы</span></a><a class="quick-action" data-route="/guests" href="${appUrl("/guests")}">${icon("users")}<span>Гости</span></a><a class="quick-action" data-route="/tasks" href="${appUrl("/tasks")}">${icon("check")}<span>Исполнение</span></a></div>
 <details data-persist-panel="alex-compare"><summary>Загрузить и сравнить периоды</summary>${periodComparisonPanel()}</details>
 ${selected?`<form class="memory-form" data-alex-analysis><label>Источник анализа<select name="source">${sources.map(x=>`<option value="${escapeHtml(x.id)}" ${selected.id===x.id?"selected":""}>${escapeHtml(x.label)}</option>`).join("")}</select></label><label>Цель анализа<select name="focus">${[["diagnosis","Изменения и причины"],["actions","План действий"],["questions","Что проверить"]].map(([key,label])=>`<option value="${key}" ${alexAnalysisSelection.focus===key?"selected":""}>${label}</option>`).join("")}</select></label><p class="alex-analysis-scope">${escapeHtml(selected.scope)}</p><div class="business-metrics alex-analysis-metrics">${selected.metrics.map(m=>`<div><small>${escapeHtml(m.label)}</small><b>${escapeHtml(fmt(m))}</b></div>`).join("")}</div><button ${chatBusy||LOCAL_FIXTURE?"disabled":""}>Подготовить анализ</button></form><p>Проверьте черновик в диалоге и отправьте его сами. ALEX не получает другие источники автоматически.</p>`:`<p>Пока нет загруженных показателей для анализа. Выберите источник или сравните периоды.</p><button class="outline-button" disabled>Подготовить анализ</button>`}</section>`;
}
document.addEventListener("change",e=>{const f=e.target.form;if(!f?.matches("[data-alex-analysis]"))return;const v=Object.fromEntries(new FormData(f));if(Object.hasOwn(alexAnalysisFocus,v.focus))alexAnalysisSelection={source:v.source,focus:v.focus};if(e.target.name==="source")render();});
document.addEventListener("submit",e=>{
 const f=e.target;if(!f.matches("[data-alex-analysis]"))return;e.preventDefault();
 if(LOCAL_FIXTURE||chatBusy)return;
 const v=Object.fromEntries(new FormData(f)),selected=alexAnalysisSources().find(x=>x.id===v.source);
 if(!selected||!Object.hasOwn(alexAnalysisFocus,v.focus))return;
 if(chatDraft&&!confirm("Заменить текущий черновик ALEX?"))return;
 alexAnalysisSelection={source:v.source,focus:v.focus};
 const context={source:selected.label,scope:selected.scope,metrics:selected.metrics,data:selected.payload};
 const draft="Проведи управленческий анализ только по приведённым агрегированным данным. "+alexAnalysisFocus[v.focus]+". Ответ по структуре: 1. Факты и период. 2. Проблема или возможность с числовым обоснованием. 3. Возможные причины (гипотезы). 4. Рекомендуемое действие. 5. Рекомендуемая роль ответственного, срок и критерий проверки. Отделяй отсутствие данных от нуля, историческую базу от утверждённой цели. Не объединяй источники и не выполняй внешних действий. Не выдумывай факты. Если рекомендуешь конкретное действие, добавь отдельную строку «Поручение:» с кратким названием до 177 символов. Данные:\n"+JSON.stringify(context);
 if(draft.length>12000){conversationError="Слишком большой объём данных для одного анализа.";render();return;}
 chatDraft=draft;render();document.querySelector("#alex-form")?.scrollIntoView({block:"center"});
});

function alexKnowledgeSources(){
 const k=lastExpertKnowledge?.id===activeConversationId?lastExpertKnowledge.summary:null;
 if(!k)return "";
 if(k.status!=="ok")return '<p class="welcome-subtitle">Методический контекст последнего ответа: '+(k.status==="no_match"?"нет совпадений":"не загружен")+'</p>';
 const c=k.counts||{},sources=Array.isArray(k.sources)?k.sources:[];
 return '<details class="memory-card" data-alex-knowledge><summary>Экспертное ядро · источники последнего ответа</summary><p>Версия '+escapeHtml(String(k.revision||"").slice(0,12))+' · '+escapeHtml(String(c.process??"—"))+' карт · '+escapeHtml(String(c.skill??"—"))+' навыков · '+escapeHtml(String(c.project??"—"))+' модулей</p><p>Методические материалы не подтверждают факты предприятия. Карты C требуют проверки и не являются утверждёнными SOP.</p><ul>'+sources.map(s=>'<li>'+escapeHtml(String(s.title||s.id))+' · '+escapeHtml(String(s.id))+' · '+escapeHtml(String(s.maturity))+'</li>').join("")+'</ul></details>';
}
function alexPage() {
 const history = conversations.length
   ? conversations.map(item => `<button class="conversation-item ${item.id === activeConversationId ? "is-active" : ""}" data-conversation="${escapeHtml(item.id)}"><b>${escapeHtml(item.title || "Новый диалог")}</b><small>${escapeHtml(new Date(item.updated_at || item.created_at).toLocaleString("ru-RU"))}</small></button>`).join("")
   : `<div class="conversation-empty"><span class="empty-icon">${icon("book")}</span><b>${conversationsLoading ? "Загрузка истории…" : "История пока пуста"}</b><p>Начните новый диалог.</p></div>`;
 const transcript = conversationMessages.length
   ? conversationMessages.map(message => `<article class="stored-message stored-message--${message.role === "assistant" ? "assistant" : "user"}"><small>${message.role === "assistant" ? PRODUCT.assistant : "ВЫ"} · ${escapeHtml(new Date(message.created_at).toLocaleString("ru-RU"))}</small><p>${escapeHtml(message.content)}</p>${message.role==="assistant"&&message.id!=null?`<button type="button" class="outline-button" data-alex-pick="${escapeHtml(String(message.id))}" ${chatBusy||conversationsLoading?"disabled":""}>Подготовить задачу из ответа</button>`:""}</article>`).join("")
   : `<div class="chat-intro"><div class="alex-symbol">A</div><h2>${activeConversation ? escapeHtml(activeConversation.title) : "Ваш помощник по бизнесу"}</h2><p>Начните с вопроса о бизнесе.</p><div class="capability-chips"><a data-route="/finance" href="${appUrl('/finance')}">Финансы</a><a data-route="/tasks" href="${appUrl('/tasks')}">Задачи</a><a data-route="/guests" href="${appUrl('/guests')}">Гости</a></div></div>`;
 return `<main class="workspace alex-workspace">
  ${pageTitle("ALEX",`<button type="button" data-action="new-conversation" ${LOCAL_FIXTURE||chatBusy||conversationsLoading?"disabled":""}>${icon("plus")} Новый диалог</button>`)}
  ${sectionIndex([["alex-chat","Диалоги"],["alex-analysis","Анализ"],["alex-decisions","Решения"]])}

<section class="alex-layout workspace-section" id="alex-chat" tabindex="-1">
    <aside class="card conversation-sidebar"><div class="section-head"><h2>Диалоги</h2></div>
      ${conversationError ? `<p class="conversation-error" role="alert">${escapeHtml(conversationError)}</p>` : ""}
      <div class="conversation-list">${history}</div><a class="nav-link" data-route="/knowledge" href="${appUrl("/knowledge")}">${icon("book")}<span>Документы</span></a></aside>
    <section class="card chat-panel"><div class="chat-top"><div class="alex-avatar">A</div><div><b>АЛЕКС</b><small>Помощник в управлении</small></div></div>
      ${alexKnowledgeSources()}<div class="chat-transcript">${transcript}</div>
      <form id="alex-form" class="chat-composer"><input name="message" type="text" maxlength="12000" required aria-label="Сообщение АЛЕКСУ" value="${escapeHtml(chatDraft.replace(/\n/g," "))}" placeholder="${activeConversationId ? "Сообщение АЛЕКСУ…" : "Создайте или выберите диалог"}" ${chatBusy || conversationsLoading || !activeConversationId ? "disabled" : ""}><button type="submit" aria-label="Отправить" ${chatBusy || conversationsLoading || !activeConversationId ? "disabled" : ""}>${icon("arrow")}</button></form><small role="status">${chatBusy ? "Запрос выполняется…" : ""}</small>
    </section>
  </section>
 <div class="workspace-section" id="alex-analysis" tabindex="-1">${alexAnalysisPanel()}</div>
 <div class="workspace-section" id="alex-decisions" tabindex="-1"><section class="card memory-card"><h2>Центр решений</h2>${decisionDraft?.deviation?`<h3>${escapeHtml(decisionDraft.metric)} · отклонение</h3><p>${escapeHtml(decisionDraft.scope)} · ${escapeHtml(decisionDraft.period)}</p><dl><dt>Факт</dt><dd>${escapeHtml(decisionDraft.actual)} ${escapeHtml(decisionDraft.unit)}</dd><dt>Цель</dt><dd>${escapeHtml(decisionDraft.target)}</dd><dt>Разница</dt><dd>${escapeHtml(decisionDraft.delta)}</dd></dl>`:`<p>Нет выявленного отклонения в текущем сеансе.</p>`}${alexTaskSource()?alexDecisionTask():"<p>Выберите ответ ALEX в диалоге, чтобы подготовить поручение.</p>"}<details data-persist-panel="alex-plan-fact"><summary>Проверить план и факт</summary>${decisionPanel()}</details></section></div>
 </main>`;
}

let financeResults = {};
let financeContexts = {};
let financeDrafts = {}, iikoReport = null;
function restoreFinanceDrafts(){for(const form of document.querySelectorAll('form[data-finance]')){const draft=financeDrafts[form.dataset.finance]||{};for(const el of form.elements){if(!el.name||el.type==='file'||!Object.hasOwn(draft,el.name))continue;if(el.type==='checkbox')el.checked=draft[el.name]===true;else el.value=draft[el.name];}}}
function saveFinanceDraft(form){financeDrafts[form.dataset.finance]=Object.fromEntries(Array.from(form.elements).filter(el=>el.name&&el.type!=='file'&&el.type!=='submit').map(el=>[el.name,el.type==='checkbox'?el.checked:el.value]));}
function mappingForm(report){if(report.profile.id!=='pnl_expenses'||report.status!=='normalized')return '';const articles=[...new Set(report.detailRows.map(r=>String(r.dimensions.article)))];if(articles.length>500)return '<p>Слишком много статей для ручного сопоставления.</p>';return `<form class="memory-form" data-finance="mapping"><h3>Перенос факта в отчёт о доходах и расходах</h3><p>Используется контекст из формы отчёт о доходах и расходах. Проверьте объект, период, валюту, НДС и отсутствие повторного учёта.</p>${articles.map((a,i)=>`<label>${escapeHtml(a)}<select name="map_${i}" required><option value="">Выберите</option><option value="skip">Исключить</option>${financeCategories.map(k=>`<option value="${k}">${escapeHtml(financeLabels[k]||"Дополнительный показатель")}</option>`).join('')}</select></label>`).join('')}<label>Знаки<select name="signMode" required><option value="">Выберите</option><option value="preserve">Расходы отрицательные</option><option value="expense_positive">Расходы положительные</option></select></label><label><input type="checkbox" name="confirm" required> Подтверждаю замену всех сумм отчёт о доходах и расходах выбранным фактом</label><button class="outline-button">Перенести в таблицу</button></form>`;}
const financeCategories = ["revenue","discounts_refunds","cogs","food_revenue","food_cogs","labor","overtime","opex","depreciation","interest","tax"];
const financeTable = () => `<table class="finance-table"><thead><tr><th>Статья</th><th>Сумма</th></tr></thead><tbody>${financeCategories.map(k=>`<tr><td>${escapeHtml(financeLabels[k]||"Дополнительный показатель")}</td><td><input aria-label="${escapeHtml(financeLabels[k]||"Сумма")}" name="amount_${k}" type="number" step="any" placeholder="Нет данных"></td></tr>`).join("")}</tbody></table>`;
const financeShare = kind => `<button type="button" class="outline-button" data-finance-share="${kind}">Подготовить сообщение АЛЕКСУ</button>`;
const financeChart = metrics => `<div class="finance-chart">${Object.entries(metrics).filter(([k,m])=>k.endsWith("Percent")&&Number.isFinite(m.value)).map(([k,m])=>`<div><span>${escapeHtml(financeLabels[k]||"Дополнительный показатель")} · ${financeNumber(m.value)}%</span><meter min="0" max="${Math.max(100,m.value)}" value="${Math.max(0,m.value)}"></meter></div>`).join("")}</div>`;
const financeLabels = {revenue:"Выручка",discounts_refunds:"Скидки и возвраты",food_revenue:"Выручка кухни",food_cogs:"Себестоимость кухни",overtime:"Переработки",depreciation:"Амортизация",interest:"Проценты",tax:"Налоги",netRevenue:"Выручка нетто",foodCostPercent:"Доля себестоимости, %",laborPercent:"ФОТ %",ebitda:"Прибыль до процентов, налогов и амортизации",netProfit:"Чистая прибыль",grossProfit:"Валовая прибыль",cogs:"Себестоимость",labor:"ФОТ",opex:"Операционные расходы",primeCost:"Основные затраты",primeCostPercent:"Доля основных затрат, %",cogsPercent:"Доля себестоимости, %"};
const financeNumber = v => Number.isFinite(v) ? v.toLocaleString("ru-RU",{maximumFractionDigits:2}) : "Нет данных";
function businessConnectionSelect(provider,selected){
 const d=connectState.epoch===sessionEpoch?connectState.data:null;
 const choices=(d?.connections||[]).filter(c=>c.provider===provider&&c.enabled&&c.state==="verified").flatMap(c=>{
  const obj=d.objects.find(o=>o.id===c.object_id);
  return obj?[{id:provider==="iiko"?obj.id:c.connection_id,name:obj.name}]:[];
 });
 const status=connectState.error?"Не удалось проверить доступ":!d?"Загрузка подключений…":!choices.length?"Нет подтверждённых подключений":"Выберите ресторан";
 return `<label>Ресторан<select name="${provider==="iiko"?"objectId":"connectionId"}" required><option value="">${status}</option>${choices.map(o=>`<option value="${escapeHtml(o.id)}" ${o.id===selected?"selected":""}>${escapeHtml(o.name)}</option>`).join("")}</select></label>
 ${!choices.length?`<a data-route="/integrations" href="${appUrl("/integrations")}">Мои подключения</a>`:""}`;
}
let iikoLive={epoch:-1,report:null,error:"",busy:false};
async function loadIikoLive(form){
 const epoch=sessionEpoch;if(LOCAL_FIXTURE)return;if(iikoLive.epoch!==epoch)iikoLive={epoch,report:null,error:"",busy:false};if(iikoLive.busy)return;iikoLive.busy=true;iikoLive.report=null;iikoLive.error="";
 try{const b=Object.fromEntries(new FormData(form));iikoLive.objectId=b.objectId;const data=await apiRequest("/v1/finance/iiko/sales",{method:"POST",body:JSON.stringify(b)});if(epoch===sessionEpoch)iikoLive.report=data.report;}catch(e){if(epoch===sessionEpoch)iikoLive.error=e.message;}finally{if(epoch===sessionEpoch){iikoLive.busy=false;if(activePath==="/finance")render();}}
}
function iikoLivePanel(){
 const s=iikoLive.epoch===sessionEpoch?iikoLive:{report:null,error:"",busy:false};const r=s.report;
 return `<section class="card memory-card"><h2>iiko · Продажи и себестоимость</h2><form data-iiko-live>${businessConnectionSelect("iiko",s.objectId)}<label>Начало периода<input name="start" type="date" required></label><label>Конец периода<input name="end" type="date" required></label><button ${s.busy||LOCAL_FIXTURE?"disabled":""}>Загрузить отчёт</button><button type="button" data-iiko-snapshot ${s.busy||LOCAL_FIXTURE?"disabled":""}>Последняя синхронизация</button></form><p role="status">${escapeHtml(s.error)}</p>${r?`<p>${escapeHtml(r.period.start)} — ${escapeHtml(r.period.end)} · ${escapeHtml(ruCurrency(r.currency))} · ${r.taxBasis==="net"?"Без НДС":"С НДС"}</p><dl>${[["Выручка",r.revenue],["Себестоимость",r.cost],["Доля себестоимости, %",r.foodCost],["Блюда",r.dishCount],["Чеки",r.checks],["Гости",r.guestCount],["Скидки",r.discounts],["ФОТ",r.payroll],["Аренда",r.rent],["Прочие расходы",r.otherExpenses],["Операционная прибыль",r.operatingProfit]].map(([k,v])=>`<dt>${k}</dt><dd>${v==null?"Нет данных":escapeHtml(Number(v).toLocaleString("ru-RU",{maximumFractionDigits:2}))}</dd>`).join("")}</dl><p>Неполный отчёт о доходах и расходах. Дополните расходы в существующей финансовой форме после сверки периода и налоговой базы.</p>`:""}</section>`;
}
document.addEventListener("click",async e=>{const b=e.target.closest("[data-iiko-snapshot]");if(!b||LOCAL_FIXTURE||iikoLive.busy)return;const objectId=b.form.elements.objectId.value;if(!objectId)return;const epoch=sessionEpoch;iikoLive={epoch,objectId,busy:true,report:null,error:""};try{const data=await apiRequest("/v1/finance/iiko/latest?objectId="+encodeURIComponent(objectId));if(epoch===sessionEpoch){iikoLive.report=data.snapshot?.report??null;if(!iikoLive.report)iikoLive.error="Загруженных данных пока нет";}}catch{if(epoch===sessionEpoch)iikoLive.error="Сохранённый отчёт недоступен";}finally{if(epoch===sessionEpoch){iikoLive.busy=false;if(activePath==="/finance")render();}}});
document.addEventListener("submit",e=>{if(e.target.matches("[data-iiko-live]")){e.preventDefault();void loadIikoLive(e.target);}});
function financePage() {
 return `<main class="workspace finance-workspace">${pageTitle("Финансы и экономика")}${sectionIndex([["finance-journal","Оперативный журнал"],["finance-catalog","Статьи расходов"],["finance-iiko","iiko"],["finance-iiko-upload","Выгрузки"],["finance-calculations","Расчёты"],["finance-investment","Инвестиции"],...(FINANCE_PERIOD_UI?[["finance-close","Закрытие месяца"]]:[])])}<div class="workspace-section" id="finance-journal" tabindex="-1">${businessUI.panel("finance")}</div>${workspaceSection("finance-catalog",financePeriodsUI.catalogPanel())}${FINANCE_PERIOD_UI?`<div id="finance-close" class="workspace-section" tabindex="-1">${financePeriodsUI.panel()}</div>`:""}<div class="workspace-section" id="finance-iiko" tabindex="-1">${iikoLivePanel()}</div>
 <section class="card memory-card workspace-section" id="finance-iiko-upload" tabindex="-1"><h2>Проверка выгрузок iiko</h2><form class="memory-form" data-finance="iiko"><label>Вид отчёта<select name="profile"><option value="sales_revenue">Продажи</option><option value="cost_prices">Закупочные цены</option><option value="incoming_invoices">Накладные</option><option value="labor_payroll">ФОТ</option><option value="pnl_expenses">Расходы</option></select></label><label>Файл выгрузки<input name="file" type="file" accept=".json,.csv,.xlsx" required></label><label>Разделитель столбцов в текстовом файле<select name="delimiter"><option value=";">;</option><option value=",">,</option></select></label><label>Номер листа таблицы<input name="sheet" type="number" min="1" value="1" required></label><button class="outline-button">Проверить выгрузку</button></form>${financeResults.iiko||""}${iikoReport?mappingForm(iikoReport):""}${financeResults.mapping||""}</section>
 <section class="card memory-card workspace-section" id="finance-calculations" tabindex="-1"><h2>Доходы, расходы и показатели</h2><p>Локальные расчёты не сохраняются автоматически. Передача данных ALEX — только после отправки сообщения.</p><form class="memory-form" data-finance="pnl"><label>Объект<input name="scope" required></label><label>Период<input name="period" placeholder="2026-12" required></label><label>Валюта<input name="currency" placeholder="RUB" required></label><label>Учёт НДС<select name="taxBasis" required><option value="">Выберите</option><option value="net">Без НДС</option><option value="gross">С НДС</option></select></label>${financeTable()}<label><input type="checkbox" name="confirm" required> Доходы положительные, расходы отрицательные; один объект и период</label><button class="outline-button">Рассчитать</button></form>${financeResults.pnl||""}</section>
 <section class="card memory-card workspace-section" id="finance-investment" tabindex="-1"><h2>Инвестиционная модель · прогноз</h2><form class="memory-form" data-finance="investment"><label>Начало проекта<input name="start" type="month" required></label><label>Выручка<select name="revenueBasis" required><option value="">Выберите</option><option value="net">Без НДС</option><option value="gross">С НДС</option></select></label><label>Месяцев прогноза<input name="months" type="number" min="1" max="120" required></label>${[["revenue","Выручка в месяц"],["capex","Начальные инвестиции"],["foodCost","Себестоимость %"],["payroll","ФОТ %"],["undistributed","Операционные расходы %"],["fixed","Постоянные расходы %"],["discountRate","Дисконтирование %"],["profitTaxRate","Налог на прибыль %"],["vatRate","НДС %"]].map(([k,label])=>`<label>${label}<input name="${k}" type="number" min="0" step="any" required ${["foodCost","payroll","undistributed","fixed","profitTaxRate","vatRate"].includes(k)?`max="100"`:""}></label>`).join("")}<p>Ставки вводятся в процентах. Незаполненные допущения могут приниматься за ноль; проверяйте предупреждения.</p><button class="outline-button">Рассчитать прогноз</button></form>${financeResults.investment||""}</section></main>`;
}
const financeDetails = v => {
 const labels={...financeLabels,missing:"Недостающие данные",metrics:"Показатели",mapping:"Сопоставление столбцов",warnings:"Предупреждения",rejected:"Отклонённые строки",preview:"Пример строк",errors:"Ошибки",completeness:"Полнота данных",npv:"Чистая приведённая стоимость",irr:"Внутренняя норма доходности",payback:"Окупаемость",periods:"Периоды",value:"Значение",status:"Состояние",reason:"Причина",row:"Строка",column:"Столбец",amount:"Сумма",category:"Статья",source:"Источник",dimensions:"Разрезы",article:"Статья",id:"Номер",code:"Причина",message:"Описание"};
 const readable=(x,depth=0)=>{
 if(depth>6)return "…";
 if(x===null||x===undefined)return "Нет данных";
 if(typeof x==="number")return financeNumber(x);
 if(typeof x==="boolean")return x?"Да":"Нет";
 if(typeof x==="string"){if(Object.hasOwn(labels,x))return labels[x];if(/^[a-z_]+$/i.test(x))return ruStatus(x);return x;}
 if(Array.isArray(x))return x.length?x.slice(0,100).map(t=>readable(t,depth+1)).join("\n"):"Нет";
 return Object.entries(x).map(([k,t],i)=>(labels[k]||"Поле "+(i+1))+": "+readable(t,depth+1)).join("\n");
 };
 return `<details class="memory-result"><summary>Подробности расчёта</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:360px;overflow:auto">${escapeHtml(readable(v))}</pre></details>`;
};
function financeRows(raw) { const rows=JSON.parse(raw); if(!Array.isArray(rows)||!rows.length||rows.length>50000) throw Error("Требуется массив из 1–50000 строк"); return rows; }
async function handleFinance(form) {
 const kind=form.dataset.finance, data=new FormData(form), epoch=sessionEpoch;
 let html;
 saveFinanceDraft(form);
 delete financeContexts[kind];
 if(kind==='iiko'){iikoReport=null;delete financeDrafts.mapping;delete financeResults.mapping;}
 if(kind==='mapping'){try{if(!iikoReport||!data.has('confirm'))throw Error('Подтвердите перенос');const draft=financeDrafts.pnl||{};const context=Object.fromEntries(['scope','period','currency','taxBasis'].map(k=>[k,String(draft[k]||'').trim()]));context.currency=context.currency.toUpperCase();const articles=[...new Set(iikoReport.detailRows.map(r=>String(r.dimensions.article)))];const mapping=Object.fromEntries(articles.map((a,i)=>[a,data.get('map_'+i)]));const sums=mapIikoActual(iikoReport,mapping,context,data.get('signMode'));financeDrafts.pnl={...draft,...context,confirm:false,...Object.fromEntries(financeCategories.map(k=>['amount_'+k,Object.hasOwn(sums,k)?String(sums[k]):'']))};delete financeResults.pnl;delete financeContexts.pnl;financeResults.mapping='<p role="status">Суммы перенесены. Проверьте таблицу и рассчитайте отчёт о доходах и расходах.</p>';}catch(e){financeResults.mapping=`<p role="alert">${escapeHtml(userError(e))}</p>`;}render();return;}
 try {
 if(kind==="pnl") {
 const {normalizeFinanceDataset}=await import("./src/finance/normalize.js");
 const {calculateRestaurantPnl}=await import("./src/finance/pnl.js");
 const context=Object.fromEntries(["scope","period","currency","taxBasis"].map(k=>[k,String(data.get(k)||"").trim()]));context.currency=context.currency.toUpperCase();
 if(!data.has("confirm")||!context.scope||!context.taxBasis||!/^\d{4}-(0[1-9]|1[0-2])$/.test(context.period)||!/^[A-Z]{3}$/.test(context.currency))throw Error("Укажите контекст и подтвердите знаки");
 const n=normalizeFinanceDataset({rows:financeCategories.filter(k=>String(data.get("amount_"+k)??"").trim()!=="").map(k=>({category:k,amount:Number(data.get("amount_"+k))})),defaults:context,source:{provider:"manual_table"},signConvention:"preserve"});
 if(n.rejected.length||n.lines.some(l=>Object.keys(context).some(k=>l[k]!==context[k])||(["revenue","food_revenue"].includes(l.category)?l.amount<0:l.amount>0)))throw Error("Отклонённые строки, смешанный контекст или неверные знаки: "+JSON.stringify(n.rejected.slice(0,5)));
 const r=calculateRestaurantPnl({...context,lines:n.lines});
 if(epoch!==sessionEpoch)return;financeContexts.pnl=financeContext("actual_pnl",r,context);
 html=`<p>${escapeHtml(context.scope)} · ${escapeHtml(context.period)} · ${escapeHtml(ruCurrency(context.currency))}</p><div class="kpi-grid">${Object.entries(r.metrics).map(([k,m])=>`<article class="card kpi-card"><small>${escapeHtml(financeLabels[k]||"Дополнительный показатель")}</small><b>${financeNumber(m.value)}${Number.isFinite(m.value)&&k.endsWith("Percent")?" %":""}</b></article>`).join("")}</div>`+financeChart(r.metrics)+financeDetails({missing:r.missingData,metrics:r.metrics})+financeShare("pnl");
 } else if(kind==="iiko") {
 const {normalizeIikoOlapExport}=await import("./src/finance/iiko-olap-profiles.js");
 const file=data.get("file");if(!file||file.size>10000000)throw Error("Максимум 10 МБ");
 const r=normalizeIikoOlapExport({profileId:data.get("profile"),rows:await readFinanceFile(file,{delimiter:data.get("delimiter"),sheet:Number(data.get("sheet")),ExcelJS:globalThis.ExcelJS}),source:{fileName:file.name}});
 if(epoch!==sessionEpoch)return;iikoReport=r;
 html=`<p>${escapeHtml(ruStatus(r.status))} · Детальных: ${r.summary.detailRows} · Итоговых: ${r.summary.totalOrSummaryRows} · Отклонено: ${r.summary.rejectedRows}</p>`+financeDetails({mapping:r.mapping,missing:r.missingRequiredColumns,warnings:r.warnings.slice(0,100),rejected:r.rejected.slice(0,100),preview:r.detailRows.slice(0,20)});
 } else if(kind==="investment") {
 const {calculateInvestmentModel}=await import("./src/finance/investment-model.js");
 const num=k=>{const v=data.get(k);if(v==null||v===""||!Number.isFinite(Number(v))||Number(v)<0)throw Error("Invalid "+k);return Number(v);};const months=num("months");if(!Number.isInteger(months)||months<1||months>120)throw Error("1–120 месяцев");const start=String(data.get("start"));if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(start))throw Error("Invalid month");const [y,m]=start.split("-").map(Number);const date=(i,d)=>new Date(Date.UTC(y,m-1+i,d)).toISOString().slice(0,10);const rates=Object.fromEntries(["foodCost","payroll","undistributed","fixed"].map(k=>[k,num(k)/100]));const model={assumptions:{discountRate:num("discountRate")/100,profitTaxRate:num("profitTaxRate")/100,vatRate:num("vatRate")/100},periods:Array.from({length:months},(_,i)=>({id:String(i+1),startDate:date(i,1),endDate:date(i+1,0),revenue:num("revenue"),revenueIncludesVat:data.get("revenueBasis")==="gross",rates,capex:i===0?num("capex"):0}))};
 const r=calculateInvestmentModel(model);
 if(epoch!==sessionEpoch)return;if(r.status!=="invalid"&&r.metrics)financeContexts.investment=financeContext("forecast",r,{assumptions:model.assumptions});
 html=`<p>Прогноз · ${escapeHtml(ruStatus(r.status))} · ${escapeHtml(ruStatus(r.completeness?.status))}</p><p>Чистая приведённая стоимость: ${financeNumber(r.metrics?.npv)} · Прибыль до процентов, налогов и амортизации: ${financeNumber(r.metrics?.ebitda)} · Внутренняя норма доходности: ${financeNumber(Number.isFinite(r.metrics?.irr?.value)?r.metrics.irr.value*100:null)}% · Окупаемость (периодов): ${financeNumber(r.metrics?.payback?.periods)}</p>`+financeDetails({metrics:r.metrics,errors:r.errors,warnings:r.warnings,completeness:r.completeness})+(r.status!=="invalid"&&r.metrics?financeShare("investment"):"");
 } else return;
 } catch(e) {html=`<p class="auth-error" role="alert">${escapeHtml(userError(e))}</p>`;}
 if(epoch===sessionEpoch){financeResults[kind]=html;if(activePath==="/finance")render();}
}


let localDocument=null, documentError="", documentGeneration=0;
let googleView={epoch:-1};
const googlePage={google_drive:"/knowledge",gmail:"/communications",google_calendar:"/tasks"};
const googleReadLabels={google_drive:"Drive · разрешённые документы",gmail:"Gmail · отчёты смены",google_calendar:"Календарь руководителя"};
function googleReadPanel(provider){
 if(!["owner","admin"].includes(currentRole))return "";
 const d=connectState.epoch===sessionEpoch?connectState.data:null;
 const choices=d?.connections?.filter(c=>c.provider===provider&&c.enabled&&c.state==="verified")||[];
 const s=googleView.epoch===sessionEpoch&&googleView.provider===provider?googleView:{};
 const conn=choices.find(c=>c.connection_id===s.id&&Number(c.revision)===s.revision);
 const lock=LOCAL_FIXTURE||s.busy?"disabled":"";
 const esc=x=>escapeHtml(String(x??""));
 const board=nativeBoards.epoch===sessionEpoch?nativeBoards.detail:null;
 const calendar=provider==="google_calendar";
 const anchor=new Date((s.focus||new Date().toLocaleDateString("sv-SE"))+"T00:00:00"),from=new Date(anchor);
 if(s.view==="week")from.setDate(from.getDate()-(from.getDay()+6)%7);
 if(s.view==="month")from.setDate(1);
 const until=new Date(from);
 if(s.view==="month")until.setMonth(until.getMonth()+1);else until.setDate(until.getDate()+(s.view==="week"?7:1));
 const visible=(date,end)=>!calendar||!s.view||(+new Date(date)<+until&&(end?+new Date(end)>+from:+new Date(date)>=+from));
 const local=calendar&&board&&(!conn||board.objectId===conn.object_id)?board.tasks.filter(t=>taskDay(t)&&t.status!=="done"&&visible(taskDay(t)+"T00:00:00")).sort((a,b)=>taskDay(a).localeCompare(taskDay(b))):[];
 const shown=conn&&s.report?s.report.items.filter(x=>!calendar||visible(x.from+(x.allDay?"T00:00:00":""),x.to+(x.allDay?"T00:00:00":""))):[];
 const hints={google_drive:"Доступны сведения о выбранном файле. Просмотр содержимого требует отдельного OAuth-разрешения и согласованного источника.",gmail:"Проверка за 7 дней по согласованной метке, отправителю и теме. Текст — только по отдельному разрешению. Отсутствие письма не доказывает нарушение.",google_calendar:"Отображение на устройстве в часовом поясе "+Intl.DateTimeFormat().resolvedOptions().timeZone+". Создание встреч и отправка приглашений отключены."};
 function item(x){
  if(provider==="google_drive")return `<a rel="noopener noreferrer" target="_blank" href="${esc(x.link)}">${esc(x.name)}</a> · ${esc(x.type)} · версия ${esc(x.version)} · ${x.bytes==null?"размер неизвестен":esc(x.bytes)+" байт"} · ${esc(x.modified)}`;
  if(provider==="gmail")return `${esc(new Date(x.received).toLocaleString("ru-RU"))} · ${esc(({opening:"Открытие",closing:"Закрытие",safety:"Безопасность",service:"Сервис",equipment:"Оборудование",staff:"Персонал",audit:"Аудит"})[x.category])} · требуется проверка отчёта`;
  return `${esc(x.allDay?x.from+" · весь день":new Date(x.from).toLocaleString("ru-RU"))} · ${esc(x.title)}${x.recurring?" · повтор":""}`;
 }
 return `<details class="card memory-card" data-persist-panel="google-${provider}"><summary>${googleReadLabels[provider]}</summary><p>${esc(hints[provider])}</p>
 ${calendar?`<label>Дата обзора<input type="date" data-overview-day value="${esc(s.focus||anchor.toLocaleDateString("sv-SE"))}"></label>
 <div class="center-tabs">${[["","Все"],["day","День"],["week","Неделя"],["month","Месяц"]].map(([key,title])=>`<button data-overview-view="${key}" aria-pressed="${(s.view||"")===key}">${title}</button>`).join("")}</div><p>Показаны только даты согласованного окна. За его пределами полнота событий неизвестна.</p>`:""}
 ${local.length?`<h3>Сроки Dumich COO · ${esc(board.title)}</h3>${local.map(t=>`<p>${taskOverdue(t)?"Просрочено · ":""}${esc(taskDay(t))} · ${esc(t.title)}</p>`).join("")}`:""}
 <button data-google-sources="${provider}" ${lock}>Проверить подключения</button>
 <p role="status">${esc(s.busy?"Загрузка…":s.error||(!d?"":choices.length?"Выберите рабочее подключение":"Подтверждённых подключений нет"))}</p>
 ${choices.map(c=>`<button data-google-options="${esc(c.connection_id)}" ${lock}>${esc(d.objects.find(o=>o.id===c.object_id)?.name)} · ${esc(c.label)}</button>`).join("")}
 ${conn&&s.options?`<h3>${esc(conn.label)}</h3>${s.options.map(o=>`<button data-google-read="${esc(o.alias)}" ${lock}>Открыть · ${esc(o.label)}</button>${o.contentAvailable?`<button data-google-read="${esc(o.alias)}" data-google-content="true" ${lock}>Прочитать содержимое · ${esc(o.label)}</button>`:""}`).join("")||"Не назначены разрешённые рабочие источники."}`:""}
 ${conn&&s.report?`<p>Проверено · ${esc(new Date(s.report.asOf).toLocaleString("ru-RU"))}${s.report.truncated?" · неполная выборка":""}</p>${shown.map(x=>`<p>${item(x)}</p>${x.preview?`<details><summary>Предпросмотр документа · не сохраняется</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:400px;overflow:auto">${esc(JSON.stringify(x.preview,null,2))}</pre></details>`:""}${typeof x.text==="string"?`<details><summary>Текст разрешённого отчёта · не сохраняется</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:300px;overflow:auto">${esc(x.text)}</pre></details>`:""}`).join("")||"Нет совпадений в проверенной выборке"}`:""}
 <a data-route="/integrations" href="${appUrl("/integrations")}">Мои подключения</a></details>`;
}
function setCalendarView(update){
 if(activePath!=="/tasks"||googleView.busy)return;
 if(googleView.epoch!==sessionEpoch||googleView.provider!=="google_calendar")googleView={epoch:sessionEpoch,provider:"google_calendar"};
 Object.assign(googleView,update);render();
}
document.addEventListener("change",e=>{if(e.target.matches("[data-overview-day]")&&e.target.value)setCalendarView({focus:e.target.value,view:googleView.view||"day"});});
document.addEventListener("click",async e=>{
 const view=e.target.closest("[data-overview-view]");
 if(view){setCalendarView({view:view.dataset.overviewView});return;}
 const b=e.target.closest("[data-google-sources],[data-google-options],[data-google-read]");
 if(!b||LOCAL_FIXTURE||googleView.busy||!["owner","admin"].includes(currentRole))return;
 const prev=googleView,alias=b.dataset.googleRead,id=b.dataset.googleOptions||prev.id,content=b.dataset.googleContent==="true";
 const c=connectState.epoch===sessionEpoch&&connectState.data?.connections?.find(x=>x.connection_id===id);
 const provider=b.dataset.googleSources||c?.provider;
 if(googlePage[provider]!==activePath)return;
 if(alias&&(!prev.options?.some(o=>o.alias===alias)||prev.revision!==Number(c.revision)||!confirm(content?"Прочитать содержимое выбранного рабочего источника? Оно не сохраняется и не передаётся ALEX.":"Прочитать выбранный рабочий источник в согласованных пределах?")))return;
 const calendarPreference=provider==="google_calendar"&&prev.provider===provider&&prev.epoch===sessionEpoch?{focus:prev.focus,view:prev.view}:{};
 const s=googleView={epoch:sessionEpoch,provider,id,alias,revision:Number(c?.revision),options:alias?prev.options:null,busy:true,...calendarPreference};render();
 try{
  if(b.dataset.googleSources){await connectAction();if(!connectState.data)throw Error();}
  else{
   const data=await apiRequest("/v1/integrations/connections/"+id+"/google/workspace",{method:"POST",body:JSON.stringify({provider,revision:s.revision,...(alias?{alias,confirm:true,content,cursor:!content&&alias===prev.alias&&id===prev.id?prev.report?.cursor:undefined}:{})})});
   if(alias)s.report=data;else s.options=data.options;
  }
 }catch{s.error="Доступ не подтверждён. Проверьте согласие и список разрешённых источников.";}
 finally{
  s.busy=false;if(s===googleView&&s.epoch===sessionEpoch&&activePath===googlePage[provider])render();
  if(s.report)setTimeout(()=>{if(s===googleView){s.report=null;if(activePath===googlePage[provider])render();}},300000);
 }
});

function documentsPage(){
 return `<main class="workspace">${pageTitle("Документы и база знаний")}${sectionIndex([...(["owner","admin"].includes(currentRole)?[["documents-drive","Google Drive"]]:[]),["documents-preview","Просмотр файла"]])}${workspaceSection("documents-drive",googleReadPanel("google_drive"))}<section class="card memory-card workspace-section" id="documents-preview" tabindex="-1"><h2>Просмотр файла</h2><p>Можно просматривать таблицы Excel без загрузки на сервер. Просмотр документов Word и PDF в рабочей версии пока недоступен.</p><form class="memory-form" data-document="preview"><label>Файл<input type="file" name="file" accept=".xlsx,.docx,.pdf" required></label><label>Уровень доступа<select name="classification" required><option value="">Выберите</option><option value="public">Открытый</option><option value="internal">Внутренний</option><option value="confidential">Конфиденциальный</option><option value="restricted">Ограниченный</option></select></label><label>Номер листа таблицы<input name="sheet" type="number" min="1" value="1" required></label><button class="outline-button">Просмотреть</button></form><p role="status">${escapeHtml(documentError)}</p>${localDocument?`<h3>${escapeHtml(localDocument.name)}</h3><p>${escapeHtml(ruStatus(localDocument.classification))} · ${localDocument.rows?.length??localDocument.parsed?.blocks?.length??0} элементов</p><pre style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:400px;overflow:auto">${escapeHtml(JSON.stringify(localDocument.rows?localDocument.rows.slice(0,20):localDocument.parsed,null,2))}</pre><button type="button" class="outline-button" data-document-clear>Очистить</button>`:""}<p>Передача документов помощнику пока недоступна. Источники указаны в результатах просмотра.</p></section></main>`;
}
async function previewDocument(form){
 const epoch=sessionEpoch, generation=++documentGeneration, data=new FormData(form);localDocument=null;documentError="";
 try{const file=data.get("file"), classification=data.get("classification");if(!["public","internal","confidential","restricted"].includes(classification))throw Error("Укажите классификацию");if(!file||file.size>10000000)throw Error("Максимум 10 МБ");let rows,parsed;if(/\\.xlsx$/i.test(file.name)){rows=await readFinanceFile(file,{sheet:Number(data.get("sheet")),ExcelJS:globalThis.ExcelJS});}else{if(location.hostname!=="127.0.0.1"||! /\\.(docx|pdf)$/i.test(file.name))throw Error("Просмотр документов Word и PDF пока недоступен.");const response=await fetch("/__local/document-preview?format="+file.name.split(".").pop().toLowerCase(),{method:"POST",headers:{"Content-Type":"application/octet-stream","X-Local-Preview":"1"},body:file});if(!response.ok)throw Error("Ошибка извлечения");parsed=await response.json();}if(epoch!==sessionEpoch||generation!==documentGeneration)return;localDocument={name:file.name,classification,rows,parsed};}catch(e){if(epoch!==sessionEpoch||generation!==documentGeneration)return;documentError=userError(e);}if(activePath==="/knowledge")render();
}

let decisionDraft=null;
let alexTaskStates=new Map(),alexSelectedMessage=null;
let unifiedResult=null,unifiedBusy=false;
function unifiedPanel(){if(!LOCAL_FIXTURE)return "";return `<section class="card memory-card"><h2>Учебный сценарий</h2><p>Только учебные данные, без внешних действий.</p><button class="outline-button" data-unified="fact" ${unifiedBusy?"disabled":""}>Получить факт</button><button class="outline-button" data-unified="prepare" ${unifiedBusy?"disabled":""}>Подготовить решение с тестовым документом</button>${unifiedResult?.decision?.state==="pending"?`<button class="outline-button" data-unified="execute" ${unifiedBusy?"disabled":""}>Подтвердить точную тестовую задачу</button>`:""}${unifiedResult?.decision?.state==="submitted"?`<button class="outline-button" data-unified="refresh" ${unifiedBusy?"disabled":""}>Проверить исполнение</button><button class="outline-button" data-unified="advance" ${unifiedBusy?"disabled":""}>Следующий тестовый статус</button>`:""}<pre style="white-space:pre-wrap;overflow-wrap:anywhere">${escapeHtml(JSON.stringify(unifiedResult,null,2))}</pre></section>`;}
async function runUnified(action){if(!LOCAL_FIXTURE||unifiedBusy)return;const epoch=sessionEpoch;const d=unifiedResult?.decision;if(action==="prepare"&&!confirm("Разрешить передачу синтетического документа mock ALEX?"))return;if(["execute","advance"].includes(action)&&!confirm("Подтвердить показанную тестовую задачу?"))return;unifiedBusy=true;render();try{const r=await fetch("/__local/unified/"+action,{method:action==="fact"?"GET":"POST",headers:{Authorization:"Bearer fixture-manager","X-Local-Preview":"1","Content-Type":"application/json"},...(action==="fact"?{}:{body:JSON.stringify({documentConfirmed:action==="prepare",id:d?.id,confirmed:["execute","advance"].includes(action),fingerprint:d?.approval?.prepared?.approvalFingerprint,status:d?.executionStatus==="in_progress"?"done":"in_progress"})})});const result=await r.json();if(epoch===sessionEpoch)unifiedResult=result;}catch{if(epoch===sessionEpoch)unifiedResult={error:"Local test API unavailable"};}finally{unifiedBusy=false;if(epoch===sessionEpoch&&activePath==="/tasks")render();}}
function decisionPanel(){return `<section class="card memory-card"><h2>Сравнение плана и факта</h2><form class="memory-form" data-decision="compare"><label>Объект<input name="scope" required></label><label>Период<input name="period" type="month" required></label><label>Показатель<input name="metric" required></label><label>Единица<input name="unit" required></label><label>Факт<input name="actual" type="number" step="any" required></label><label>Цель<input name="target" type="number" step="any" required></label><label>Допуск<input name="tolerance" type="number" min="0" step="any" required></label><label>Направление<select name="direction"><option value="max">Не выше цели</option><option value="min">Не ниже цели</option></select></label><label>Источник факта<input name="source" required></label><label>Источник цели<input name="plan" required></label><label><input type="checkbox" name="approved" required> Цель утверждена, единицы и контекст сопоставимы</label><button class="outline-button">Сравнить</button></form>${decisionDraft?`<dl><dt>Факт</dt><dd>${escapeHtml(decisionDraft.actual)}</dd><dt>Цель</dt><dd>${escapeHtml(decisionDraft.target)}</dd><dt>Разница</dt><dd>${escapeHtml(decisionDraft.delta)}</dd><dt>Результат</dt><dd>${decisionDraft.deviation?"Есть отклонение":"В пределах допуска"}</dd></dl>${decisionDraft.deviation?`<button class="outline-button" data-decision-alex>Подготовить запрос АЛЕКСУ</button>`:""}`:""}</section>`;}
let nativeBoards={epoch:-1,boards:[],detail:null,error:"",busy:false};
async function boardAction(action,body={}){
 if(LOCAL_FIXTURE)return;
 const epoch=sessionEpoch;
 if(nativeBoards.epoch!==epoch)nativeBoards={epoch,boards:[],detail:null,error:"",busy:false};
 if(nativeBoards.busy)return;
 nativeBoards.busy=true;nativeBoards.error="";render();
 try{
 const root="/v1/task-boards";
 let id=body.boardId||nativeBoards.detail?.id;
 const post=(path,data)=>{if(epoch!==sessionEpoch)throw Error("Сессия изменена");return apiRequest(path,{method:"POST",body:JSON.stringify(data)});};
 if(action==="create")id=(await post(root,{title:body.title})).board.id;
 if(action==="audit-review")await post(root+"/"+encodeURIComponent(id)+"/tasks/"+encodeURIComponent(body.taskId)+"/audit-review",{revision:Number(body.revision),decision:body.decision,evidence:body.evidence,confirm:body.confirm==="on"});
 if(action==="task"&&body.confirmed==="on"){
  const reviewed=nativeBoards.detail;
  const path=root+"/"+encodeURIComponent(id);
  const plan=decisionPlan(body,reviewed.objectId,{kind:"manual",id:body.requestId});
  const current=(await apiRequest(path)).board;
  if(epoch!==sessionEpoch)return;
  if(!current||current.id!==reviewed.id||current.title!==reviewed.title||current.objectId!==reviewed.objectId||
    !["owner","editor"].includes(current.role)||!current.members?.some(m=>m.actorId===body.assigneeId))
   throw Error("Доска или участники изменились. Подтвердите поручение заново.");
  try{
   const created=await post(path+"/tasks",{title:body.title,assigneeId:body.assigneeId,plan});
   if(!created?.task?.id)throw Error();
   if(mcpTaskDraft?.id===body.requestId)mcpTaskDraft=null;
  }catch{throw Error("Создание не подтверждено. Проверьте доску и очередь перед повтором.");}
 }
 if(action==="move")await apiRequest(root+"/"+encodeURIComponent(id)+"/tasks/"+encodeURIComponent(body.taskId)+"/move",{method:"POST",body:JSON.stringify({status:body.status,revision:Number(body.revision)})});
 const base=root+"/"+encodeURIComponent(id);
 if(action==="member"){
  await post(base+"/members",{actorId:body.actorId,role:body.role,confirm:true});
  if(epoch===sessionEpoch)alert("Приглашение доступно сотруднику в профиле 24 часа. После его согласия подтвердите доступ в разделе «Сотрудники и доступ».");
 }
 if(action==="member-change")await post(base+"/members/change",{actorId:body.actorId,role:body.role});
 if(action==="measure")await post(base+"/tasks/"+encodeURIComponent(body.taskId)+"/measure",{revision:Number(body.revision),period:body.period,actual:Number(body.actual),source:body.source,confirm:body.confirm==="on"});
 if(action==="result")await post(base+"/tasks/"+encodeURIComponent(body.taskId)+"/result",body);
 if(action==="assign")await post(base+"/tasks/"+encodeURIComponent(body.taskId)+"/assign",{assigneeId:body.assigneeId||null,revision:Number(body.revision)});
 if(action==="link"&&(body.objectId||confirm("Снять привязку доски к ресторану?")))await post(base+"/link",{objectId:body.objectId||null});
 if(epoch!==sessionEpoch)return;
 const [list,registry]=await Promise.all([apiRequest(root),apiRequest("/v1/organization").catch(()=>null)]);
 if(!Array.isArray(list?.boards))throw Error("Не удалось загрузить список досок.");
 const focus=action==="list"&&activePath==="/tasks"&&/^#task-([0-9a-f-]{36})\.([0-9a-f-]{36})$/.exec(location.hash);
 if(focus){
  if(!list.boards.some(b=>b.id===focus[2]))throw Error("Задача недоступна в этом кабинете.");
  id=focus[2];boardFilters={};boardZone="";
 }
 if(id&&!list.boards.some(b=>b.id===id))id=null;
 if(!id&&list.boards.length)id=list.boards.find(b=>b.id===mcpTaskDraft?.boardId)?.id||list.boards[0].id;
 if(epoch!==sessionEpoch)return;
 Object.assign(nativeBoards,{boards:list.boards,registry});
 if(id!==nativeBoards.detail?.id){boardZone="";boardFilters.person=boardFilters.due="";}
 if(epoch!==sessionEpoch)return;
 const detail=id?await apiRequest(root+"/"+encodeURIComponent(id)):null;
 const telegram=id&&["owner","admin"].includes(currentRole)?await apiRequest(root+"/"+encodeURIComponent(id)+"/telegram").catch(()=>null):null;
 if(epoch===sessionEpoch)Object.assign(nativeBoards,{boards:list.boards,registry,detail:detail?.board||null,telegram});
 if(focus&&epoch===sessionEpoch){
  if(!detail?.board?.tasks?.some(t=>t.id===focus[1]))nativeBoards.error="Задача недоступна.";
  else requestAnimationFrame(()=>{
   if(epoch!==sessionEpoch||activePath!=="/tasks")return;
   const node=document.querySelector('[data-drag-task="'+focus[1]+'"] details');
   if(node){node.open=true;node.scrollIntoView({block:"center"});}
  });
 }
 }catch(e){if(epoch===sessionEpoch){nativeBoards.error=e.message;nativeBoards.detail=null;}}finally{if(epoch===sessionEpoch){nativeBoards.busy=false;if(activePath==="/tasks"||activePath==="/alex")render();}}
}
let orgRegistry={epoch:-1,busy:false,data:null,error:""};
const objectKinds={restaurant:"Ресторан",cafe:"Кафе",bar:"Бар",hotel:"Отель",resort:"Курорт",sanatorium:"Санаторий",foodservice:"Общественное питание",other:"Другой объект"};
async function loadOrganization(input=null,id=null){
 const epoch=sessionEpoch;
 if(orgRegistry.epoch!==epoch)orgRegistry={epoch,busy:false,data:null,error:""};
 if(orgRegistry.busy||LOCAL_FIXTURE)return;
 orgRegistry.busy=true;orgRegistry.error="";
 if(activePath==="/objects")render();
 try{
 if(input){const company=input.entity==="company";const body=company?{name:input.name}:input;await apiRequest("/v1/organization/"+(company?"companies":"objects")+(id?"/"+encodeURIComponent(id):""),{method:"POST",body:JSON.stringify(body)});}
 if(epoch!==sessionEpoch)return;
 const data=await apiRequest("/v1/organization");
 if(epoch===sessionEpoch)orgRegistry.data=data;
 }catch(e){if(epoch===sessionEpoch)orgRegistry.error=e.message;}
 finally{if(epoch===sessionEpoch){orgRegistry.busy=false;if(activePath==="/objects")render();}}
}
function objectForm(o,disabled,companies=[]){
 return `<form data-object-form data-id="${escapeHtml(o?.id||"")}"><label>Название<input name="name" required maxlength="200" value="${escapeHtml(o?.name||"")}"></label><label>Компания<select name="companyId"><option value="">Без компании</option>${companies.map(c=>`<option value="${escapeHtml(c.id)}" ${o?.companyId===c.id||(!o&&companies.length===1)?"selected":""}>${escapeHtml(c.name)}</option>`).join("")}</select></label><label>Тип<select name="kind">${Object.entries(objectKinds).map(([k,v])=>`<option value="${k}" ${o?.kind===k?"selected":""}>${v}</option>`).join("")}</select></label><label>Часовой пояс<input name="timezone" required maxlength="100" value="${escapeHtml(o?.timezone||"Europe/Moscow")}"></label><label><input type="checkbox" name="active" ${o?.active!==false?"checked":""}> Активен</label><button ${disabled}>${o?"Сохранить":"Создать объект"}</button></form>`;
}
function objectsPage(){
 const s=orgRegistry.epoch===sessionEpoch?orgRegistry:{data:null,busy:false,error:""};
 const d=s.data,disabled=s.busy||LOCAL_FIXTURE?"disabled":"";
 const companies=d?.companies||[],objects=d?.objects||[];
 const objectRow=o=>`<details><summary><span class="section-symbol">${icon(o.kind==="restaurant"?"building":"home")}</span><div class="entity-row"><div><b>${escapeHtml(o.name)}</b><small>${escapeHtml(objectKinds[o.kind]||o.kind)}</small></div><span class="entity-state ${o.active?"":"inactive"}">${o.active?"Активен":"Неактивен"}</span></div></summary>${objectForm(o,disabled,companies)}</details>`;
 return `<main class="workspace">${pageTitle("Организация и объекты")}${sectionIndex([["objects-registry","Реестр"],...(d?.organization?[["objects-add","Добавить"]]:[])])}<section class="card workspace-section" id="objects-registry" tabindex="-1"><div class="section-toolbar"><div class="entity-row"><span class="section-symbol">${icon("building")}</span><div><b>${escapeHtml(d?.organization?.name||currentOrganization?.name||"Организация")}</b><small>${d?companies.length+" компаний · "+objects.length+" объектов":"Реестр организации"}</small></div></div><button data-org-refresh ${disabled}>Обновить</button></div><p role="status">${escapeHtml(s.error||(s.busy?"Загрузка…":""))}</p>
 ${d?.organization?`<div class="registry-tree">${companies.map(company=>`<details open><summary><span class="section-symbol">${icon("building")}</span><div class="entity-row"><div><b>${escapeHtml(company.name)}</b><small>${objects.filter(o=>o.companyId===company.id).length} объектов</small></div></div></summary><div class="object-list">${objects.filter(o=>o.companyId===company.id).map(objectRow).join("")||"<p>Нет объектов</p>"}</div><details><summary>Редактировать компанию</summary><form data-company-form data-id="${escapeHtml(company.id)}"><label>Название<input name="name" value="${escapeHtml(company.name)}" maxlength="200" required></label><button ${disabled}>Сохранить</button></form></details></details>`).join("")}${objects.some(o=>!companies.some(c=>c.id===o.companyId))?`<details open><summary>Без компании</summary><div class="object-list">${objects.filter(o=>!companies.some(c=>c.id===o.companyId)).map(objectRow).join("")}</div></details>`:""}</div>`:d?"<p>Организация ещё не зарегистрирована.</p>":""}</section>
 ${d?.organization?`<section class="card workspace-section" id="objects-add" tabindex="-1"><h2>Добавить в организацию</h2><details><summary>${icon("plus")} Новая компания</summary><form data-company-form><label>Название компании<input name="name" required maxlength="200"></label><button ${disabled}>Добавить компанию</button></form></details><details><summary>${icon("plus")} Новый объект</summary>${objectForm(null,disabled,companies)}</details></section>`:""}</main>`;
}
document.addEventListener("click",e=>{if(e.target.closest("[data-org-refresh]"))void loadOrganization();});
document.addEventListener("submit",e=>{const cf=e.target.closest("[data-company-form]");if(cf){e.preventDefault();void loadOrganization({entity:"company",name:new FormData(cf).get("name")},cf.dataset.id||null);return;}const f=e.target.closest("[data-object-form]");if(!f)return;e.preventDefault();const d=new FormData(f);void loadOrganization({name:d.get("name"),kind:d.get("kind"),timezone:d.get("timezone"),active:d.has("active"),companyId:d.get("companyId")||null},f.dataset.id||null);});

let boardView="board",boardZone="",boardImport=null,boardFilters={};
const boardStatusLabels={new:"Не начата",in_progress:"В работе",review:"На проверке",done:"Принято"};
const boardDateFormat=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit"});
const boardISO=d=>{const p=Object.fromEntries(boardDateFormat.formatToParts(d).map(x=>[x.type,x.value]));return p.year+"-"+p.month+"-"+p.day;};
const boardDay=()=>boardISO(new Date());
function taskDay(t){if(t.auditData?.dueDate)return t.auditData.dueDate;if(!t.dueAt)return "";const d=new Date(t.dueAt);return Number.isFinite(d.getTime())?boardISO(d):"";}
const taskOverdue=t=>t.status!=="done"&&!!taskDay(t)&&(t.auditData?.dueTime&&Number.isFinite(Date.parse(t.dueAt))?Date.parse(t.dueAt)<Date.now():taskDay(t)<boardDay());
function boardImportPanel(d,disabled){
 const p=boardImport?.epoch===sessionEpoch&&boardImport.boardId===d.id?boardImport:null;
 return `<details data-persist-panel="action-plan-import"><summary>Импорт Action Plan</summary><p>Загрузите JSON-пакет Action Plan. Исходные статусы сохраняются; выполненные по отчёту задачи переходят на проверку до приёмки. Повторный импорт не создаёт дубли.</p><input type="file" accept=".json,application/json" data-board-import-file ${disabled}><p role="status">${escapeHtml(p?.status||"")}</p>${p?.rows?`<p>Пакет: ${escapeHtml(p.title)} · ${p.rows.length} строк · доска: ${escapeHtml(d.title)}</p><form data-board-import-confirm><label><input type="checkbox" required name="confirm"> Подтверждаю, что это правильная доска и организация</label><button ${disabled}>Импортировать ${p.rows.length} поручений</button></form>`:""}</details>`;
}
let staff={epoch:-1,items:[],busy:false,error:""};
const employeeRoles={owner:"Владелец",admin:"Администратор",manager:"Менеджер",analyst:"Аналитик",viewer:"Наблюдатель",editor:"Редактор"};
function personName(m){
 if(!m)return "Членство не подтверждено";
 if(m.self)return "Вы";
 const idx=staff.epoch===sessionEpoch?staff.items.findIndex(e=>e.actorId===m.actorId):-1;
 return (idx>=0?"Сотрудник "+(idx+1):"Участник "+(m.slot||""))+" · "+(employeeRoles[idx>=0?staff.items[idx].role:m.role]||"роль не указана");
}
function memberName(id,d=nativeBoards.detail){return personName(d?.members.find(m=>m.actorId===id));}
function boardObjectName(d){
 return nativeBoards.registry?.objects?.find(o=>o.id===d?.objectId)?.name||(d?.objectId?"Название уточняется":"Общая доска без привязки");
}
async function loadStaff(){
 if(LOCAL_FIXTURE||!["owner","admin"].includes(currentRole)||staff.busy&&staff.epoch===sessionEpoch)return;
 const s=staff={epoch:sessionEpoch,items:[],busy:true,error:""};
 try{
  const {employees}=await apiRequest("/v1/task-boards/employees");
  if(!Array.isArray(employees))throw Error();
  s.items=employees;
 }catch{s.error="Не удалось проверить участников. Повторите загрузку.";}
 finally{s.busy=false;if(s===staff&&s.epoch===sessionEpoch&&["/settings","/tasks","/integrations"].includes(activePath))render();}
}
let inviteState={};
function invitationsPanel(){
 const s=inviteState.epoch===sessionEpoch?inviteState:{};
 return `<details data-persist-panel="board-invites"><summary>Приглашения на доски</summary>
 <p>Приглашение действует 24 часа. После согласия сотрудника владелец подтверждает доступ. Членство в организации оформляется отдельно.</p>
 <button data-invite-op="list" ${s.busy?"disabled":""}>Проверить приглашения</button><p role="status">${escapeHtml(s.busy?"Проверяем…":s.error||"")}</p>
 ${s.items?.map((v,index)=>{
  const m=v.outgoing&&staff.epoch===sessionEpoch&&staff.items.find(x=>x.actorId===v.recipient);
  const action=(op,title)=>`<button data-invite-op="${op}" data-index="${index}" ${s.busy?"disabled":""}>${title}</button>`;
  return `<article><b>${escapeHtml(v.board)}</b> · ${employeeRoles[v.role]} · ${v.outgoing?escapeHtml(m?personName(m):"Уточните сотрудника"):"Входящее"}<p>${v.accepted?"Согласие получено":"Ожидает согласия"} · до ${escapeHtml(new Date(v.expires).toLocaleString("ru-RU"))}</p>
  ${v.outgoing?v.accepted&&m?action("confirm","Предоставить доступ"):"":v.accepted?"":action("accept","Принять приглашение")}
  ${action("cancel",v.outgoing?"Отозвать":"Отказаться")}</article>`;
 }).join("")??""}${s.items?.length===0?"Действующих приглашений нет":""}</details>`;
}
document.addEventListener("click",async e=>{
 const b=e.target.closest("[data-invite-op]");
 if(!b||LOCAL_FIXTURE||activePath!=="/settings"||inviteState.busy&&inviteState.epoch===sessionEpoch)return;
 const op=b.dataset.inviteOp,v=inviteState.epoch===sessionEpoch&&inviteState.items?.[Number(b.dataset.index)];
 if(op!=="list"&&(!v||!confirm([v.board,employeeRoles[v.role],b.textContent+"?"].join("\n"))))return;
 const s=inviteState={epoch:sessionEpoch,busy:true},url="/v1/task-boards/invitations";render();
 try{
  if(op!=="list")await apiRequest(url,{method:"POST",body:JSON.stringify({op,token:v.token,confirm:true})});
  if(s.epoch!==sessionEpoch)return;
  s.items=(await apiRequest(url)).items;
  if(op==="confirm"&&s.epoch===sessionEpoch)void loadStaff();
 }catch{s.error="Приглашение недоступно или истекло. Проверьте права и свободные места, обновите список.";}
 finally{s.busy=false;if(s.epoch===sessionEpoch&&activePath==="/settings")render();}
});
function staffPanel(){
 const admin=["owner","admin"].includes(currentRole),s=staff.epoch===sessionEpoch?staff:{items:[],busy:true};
 return `<section class="card memory-card" id="staff-access"><h2>Сотрудники и доступ</h2>${admin?`<p>Активные учётные записи. Имя и должность в реестре не указаны. Номера в списке служат для навигации. Подтвердите личность до назначения.</p>
 <label>Поиск по роли, доске или ресторану<input data-staff-search type="search"></label><button data-staff-load ${s.busy?"disabled":""}>Обновить</button>
 <p role="status">${escapeHtml(s.error||(s.busy?"Загрузка…":"Участников · "+s.items.length))}</p>
 ${s.items.map(m=>`<article data-staff-item><h3>${escapeHtml(personName(m))}${m.self?" · "+employeeRoles[m.role]:""}</h3>
 <small>Членство активно · Telegram ${m.telegram?"подключён":"не подтверждён"}</small>
 <p>${m.boards.map(b=>escapeHtml([b.name,b.object||"Общая доска",employeeRoles[b.role]].join(" · "))).join("<br>")||"Нет совместных досок"}</p></article>`).join("")}
 <p>Лимит доски — пять участников с владельцем. Приглашения в организацию через этот экран пока недоступны.</p>`:"Обратитесь к администратору организации для изменения доступа."}${invitationsPanel()}</section>
 ${["owner","admin","manager"].includes(currentRole)?`<details data-persist-panel="profile-telegram"><summary>Подключить Telegram</summary>${notificationPanel()}</details>`:""}`;
}
function memberPicker(d){
 const candidates=staff.epoch===sessionEpoch?staff.items.filter(m=>!d.members.some(v=>v.actorId===m.actorId)):[];
 if(!candidates.length)return "<p>Нет подтверждённых кандидатов для добавления.</p>";
 return `<form data-native-form="member"><label>Сотрудник<select required name="actorId"><option value="">Выберите сотрудника</option>${candidates.map(m=>`<option value="${escapeHtml(m.actorId)}">${escapeHtml(personName(m))}</option>`).join("")}</select></label><label>Доступ<select name="role"><option value="editor">Редактор</option><option value="viewer">Наблюдатель</option></select></label><button>Пригласить на доску</button></form>`;
}
function assignmentPreview(d){
 const pending=d.tasks.filter(t=>!t.assigneeId&&t.auditData?.responsible);
 if(!pending.length)return "";
 return `<details data-persist-panel="assignment-preview"><summary>План назначений · ждут подтверждения ${pending.length}</summary><p>${escapeHtml(boardObjectName(d))} · назначено ${d.tasks.filter(t=>t.assigneeId).length} из ${d.tasks.length}. Указанные роли взяты из исходного плана. Выберите исполнителя в карточке каждой задачи.</p>
 ${pending.map(t=>`<p>${escapeHtml(t.title)}<br><small>${escapeHtml(t.auditData.responsible)} · ${escapeHtml(taskDay(t)||"Срок не задан")}</small></p>`).join("")}</details>`;
}
function effectPanel(t,d){
 const b=t.auditData?.baseline,r=t.auditData?.measurement;
 if(!b)return "";
 const esc=v=>escapeHtml(String(v??""));
 return `<h4>Отклонение · ручные данные</h4><p>${esc(b.metric)} · ${esc(b.scope)} · ${esc(b.period)}<br>Факт ${esc(b.actual)} ${esc(b.unit)} · цель ${b.direction==="max"?"≤":"≥"} ${esc(b.target)}<br>${esc(b.source)} · план ${esc(b.plan)}</p>
 ${r?`<h4>Повторное измерение</h4><p>${esc(r.period)} · ${esc(r.actual)} ${esc(b.unit)} · разница ${esc(r.delta)} · ${esc(r.source)}<br>${r.improved?"Показатель улучшился":"Улучшения нет"}. Влияние поручения не доказано.</p>`:t.status==="done"&&d.role==="owner"?`<form data-native-form="measure">
 <p>Поручение принято. Изменение показателя ещё не проверено.</p>
 <input type="hidden" name="taskId" value="${esc(t.id)}"><input type="hidden" name="revision" value="${esc(t.revision)}">
 <label>Следующий закрытый месяц<input type="month" name="period" required></label>
 <label>Повторный факт · ${esc(b.unit)}<input name="actual" type="number" step="any" required></label>
 <label>Источник<input name="source" required maxlength="200"></label>
 <label><input name="confirm" type="checkbox" required> Объект, единицы и методика сопоставимы. Подтверждаю запись.</label>
 <button>Зафиксировать результат</button></form>`:""}`;
}
function resultPanel(t,d,editable){
 const reports=Array.isArray(t.auditData?.reports)?t.auditData.reports:[];
 const submit=editable&&t.auditData&&t.status==="in_progress"&&d.members.some(m=>m.actorId===t.assigneeId&&m.self);
 return reports.map(r=>`<p>Отчёт · ${escapeHtml(new Date(r.at).toLocaleString("ru-RU"))}<br>${escapeHtml(r.note)}</p>${r.photo?`<button data-proof="${Number(r.revision)}" data-task="${escapeHtml(t.id)}">Показать фото</button>`:""}`).join("")+(submit?`<form data-task-report data-task="${escapeHtml(t.id)}" data-rev="${Number(t.revision)}">
 <label>Отчёт исполнителя<textarea name="note" required maxlength="1600"></textarea></label>
 <label>Фото до 5 МБ · уменьшенная копия доступна участникам доски<input name="photo" type="file" accept="image/jpeg,image/png"></label><button>Отправить на проверку</button><small role="status"></small></form>`:"");
}
async function resultBitmap(file){
 if(!file?.size)return null;
 if(!["image/jpeg","image/png"].includes(file.type)||file.size>5242880)throw Error();
 const bitmap=await createImageBitmap(file);
 try{
  const factor=Math.min(1,384/Math.max(bitmap.width,bitmap.height));
  const canvas=document.createElement("canvas"),width=canvas.width=Math.max(1,Math.floor(bitmap.width*factor)),height=canvas.height=Math.max(1,Math.floor(bitmap.height*factor));
  const ctx=canvas.getContext("2d",{alpha:false});ctx.drawImage(bitmap,0,0,width,height);
  const rgba=ctx.getImageData(0,0,width,height).data;
  let rgb="";for(let i=0;i<rgba.length;i+=4)rgb+=String.fromCharCode(rgba[i],rgba[i+1],rgba[i+2]);
  return {width,height,rgb:btoa(rgb)};
 }finally{bitmap.close();}
}
document.addEventListener("input",e=>{
 if(e.target.matches("[data-staff-search]"))for(const item of document.querySelectorAll("[data-staff-item]"))item.hidden=!item.textContent.toLowerCase().includes(e.target.value.trim().toLowerCase());
});
document.addEventListener("click",async e=>{
 if(e.target.closest("[data-staff-load]"))void loadStaff();
 const btn=e.target.closest("[data-proof]");if(!btn||LOCAL_FIXTURE)return;
 const epoch=sessionEpoch;btn.disabled=true;
 try{
  const {photo}=await apiRequest("/v1/task-boards/"+nativeBoards.detail.id+"/tasks/"+btn.dataset.task+"/result?revision="+btn.dataset.proof);
  if(epoch!==sessionEpoch||!btn.isConnected)return;
  const canvas=document.createElement("canvas");canvas.width=photo.width;canvas.height=photo.height;canvas.style.maxWidth="100%";canvas.setAttribute("aria-label","Фотоотчёт");
  const ctx=canvas.getContext("2d"),im=ctx.createImageData(canvas.width,canvas.height),bytes=atob(photo.rgb);
  for(let i=0,j=0;i<im.data.length;i++)im.data[i]=(i%4===3)?255:bytes.charCodeAt(j++);
  ctx.putImageData(im,0,0);btn.replaceWith(canvas);
 }catch{btn.textContent="Фото недоступно";btn.disabled=false;}
});
document.addEventListener("submit",async e=>{
 const f=e.target;if(!f.matches("[data-task-report]"))return;e.preventDefault();
 if(LOCAL_FIXTURE)return;
 const d=new FormData(f),epoch=sessionEpoch,board=nativeBoards.detail;
 f.querySelector("button").disabled=true;
 try{
  const photo=await resultBitmap(d.get("photo"));
  if(epoch!==sessionEpoch||nativeBoards.detail!==board||!f.isConnected)return;
  await boardAction("result",{taskId:f.dataset.task,revision:Number(f.dataset.rev),photo,note:d.get("note"),confirm:true});
 }catch{f.querySelector("small").textContent="Проверьте размер и формат фотографии.";f.querySelector("button").disabled=false;}
});

function boardTaskCard(t,d,canEdit,memberOptions,statuses){
 const a=t.auditData,esc=v=>escapeHtml(String(v??"")),day=taskDay(t),late=taskOverdue(t),locked=!!a&&t.status==="done";
 const delivery=nativeBoards.detail?.id===d.id?nativeBoards.telegram?.deliveries?.find(x=>x.taskId===t.id):null;
 const fields=a?.sourceRef?[["Критерий закрытия",a.criterion],["Приоритет",decisionPriorities[a.priority]],["История",a.history?.map(h=>new Date(h.at).toLocaleString("ru-RU")+" · "+(statuses.find(([key])=>key===h.status)?.[1]||h.status)+(h.review?" · "+h.review.evidence:"")).join(" / ")]]:a?[["Замечание",a.observation],["Ответ / фактическое состояние",a.response],["Критерий закрытия",a.criterion],["Ответственный по источнику",a.responsible],["Исходный статус",a.sourceStatus],["Битрикс24",a.externalRef],["Фото после",a.sourcePhoto]]:[];
 return `<article class="task-board__card" draggable="${!!canEdit&&!locked}" data-state="${late||a?.priority==="critical"&&!locked?"late":esc(t.status)}" data-drag-task="${esc(t.id)}" data-revision="${esc(t.revision)}"><div class="task-card-meta"><small>${a?.sourceRef?({message:"Рекомендация ALEX",deviation:"Отклонение по введённым данным",manual:"Поручение руководителя"}[a.source]||"Поручение"):a?"№"+esc(a.number)+" · "+esc(a.zone):"Поручение"}</small>${late?'<span class="task-late">Просрочено</span>':""}</div><h4>${esc(t.title)}</h4><small>${esc(t.assigneeId?memberName(t.assigneeId,d):a?.responsible||"Не назначен")}${!t.assigneeId&&a?.responsible?" · роль из источника":""}</small><p class="${late?"task-late":""}">${day?"Срок: "+esc(day):"Срок не задан"}</p>${a?.sourceStatus==="✅ Выполнена"&&t.status!=="done"?'<small>Выполнено по отчёту · не принято</small>':""}${delivery?`<small>Telegram · ${esc(deliveryLabels[delivery.state]||"Статус уточняется")}</small>`:""}<details data-persist-panel="task-${esc(t.id)}"><summary>Карточка задачи</summary>${fields.map(([k,v])=>`<div class="task-detail-field"><small>${k}</small><p>${esc(v||"Не указано")}</p></div>`).join("")}${effectPanel(t,d)}${resultPanel(t,d,canEdit)}${a?.acceptance?`<p>Последняя приёмка: ${esc(a.acceptance.decision==="accept"?"Принято":"Возвращено")} · ${esc(a.acceptance.evidence)}</p>`:""}${canEdit&&!locked?`<form data-native-form="assign"><input type="hidden" name="taskId" value="${esc(t.id)}"><input type="hidden" name="revision" value="${esc(t.revision)}"><label>Исполнитель<select name="assigneeId">${memberOptions(t.assigneeId)}</select></label><button>Назначить</button></form><form data-native-form="move"><input type="hidden" name="taskId" value="${esc(t.id)}"><input type="hidden" name="revision" value="${esc(t.revision)}"><label>Статус<select name="status">${statuses.filter(([v])=>!a||v!=="done").map(([v,l])=>`<option value="${v}" ${v===t.status?"selected":""}>${l}</option>`).join("")}</select></label><button>Переместить</button></form>${a&&t.status==="review"&&d.role==="owner"?`<form data-native-form="audit-review"><input type="hidden" name="taskId" value="${esc(t.id)}"><input type="hidden" name="revision" value="${esc(t.revision)}"><label>Решение<select name="decision"><option value="accept">Принять результат</option><option value="return">Вернуть в работу</option></select></label><label>Результат проверки / ссылка на подтверждение<textarea name="evidence" required maxlength="2000"></textarea></label><label><input type="checkbox" name="confirm" required> Подтверждаю решение по критерию закрытия</label><button>Подтвердить решение</button></form>`:""}`:""}</details></article>`;
}
function boardWorkspace(d,canEdit,memberOptions,statuses){
 const all=d.tasks||[],zones=[...new Set(all.map(t=>t.auditData?.zone).filter(Boolean))].sort(),zone=zones.includes(boardZone)?boardZone:"",tasks=all.filter(t=>(!zone||t.auditData?.zone===zone)&&
 (!boardFilters.person||(t.assigneeId||"-")===boardFilters.person)&&
 (!boardFilters.due||(boardFilters.due==="late"?taskOverdue(t):boardFilters.due==="today"?taskDay(t)===boardDay():!taskDay(t))));
 const count=k=>tasks.filter(t=>t.status===k).length,reported=tasks.filter(t=>t.auditData?.sourceStatus==="✅ Выполнена").length,late=tasks.filter(taskOverdue).length;
 return `<div class="task-summary">${[["Всего",tasks.length],["Выполнено по отчёту",reported],["На проверке",count("review")],["Принято",count("done")],["Просрочено",late]].map(([l,v])=>`<div><small>${l}</small><b>${v}</b></div>`).join("")}</div><div class="task-toolbar"><label>Зона<select data-board-zone><option value="">Все зоны</option>${zones.map(z=>`<option value="${escapeHtml(z)}" ${z===zone?"selected":""}>${escapeHtml(z)}</option>`).join("")}</select></label><label>Исполнитель<select data-board-filter="person"><option value="">Все исполнители</option><option value="-" ${boardFilters.person==="-"?"selected":""}>Не назначен</option>${d.members.map(m=>`<option value="${escapeHtml(m.actorId)}" ${boardFilters.person===m.actorId?"selected":""}>${escapeHtml(personName(m))}</option>`).join("")}</select></label>
 <label>Срок<select data-board-filter="due">${Object.entries({"":"Любой",late:"Просрочено",today:"Сегодня",none:"Без срока"}).map(([v,n])=>`<option value="${v}" ${boardFilters.due===v?"selected":""}>${n}</option>`).join("")}</select></label>
 <div class="task-view-buttons">${[["board","Доска"],["list","Список"],["alex","Контроль ALEX"]].map(([v,l])=>`<button type="button" class="outline-button" aria-pressed="${boardView===v}" data-board-view="${v}">${l}</button>`).join("")}</div></div>${boardView==="alex"?`<div class="task-control"><h3>Контроль исполнения</h3><p>Просрочено: ${late}. Ожидают приёмки: ${count("review")}. Выполнено по исходному отчёту: ${reported}.</p><button class="outline-button" data-board-alex ${LOCAL_FIXTURE||chatBusy||!tasks.length?"disabled":""}>Подготовить анализ ALEX</button>${tasks.filter(t=>taskOverdue(t)||t.status==="review").map(t=>boardTaskCard(t,d,canEdit,memberOptions,statuses)).join("")}</div>`:`<div class="task-board ${boardView==="list"?"task-board--list":""}">${statuses.map(([k,label])=>`<section class="task-board__lane" data-drop-status="${k}"><h3>${label} <span>${count(k)}</span></h3>${tasks.filter(t=>t.status===k).map(t=>boardTaskCard(t,d,canEdit,memberOptions,statuses)).join("")}</section>`).join("")}</div>`}`;
}
document.addEventListener("click",e=>{const b=e.target.closest("[data-board-view]");if(b){boardView=b.dataset.boardView;render();return;}if(e.target.closest("[data-board-alex]")&&!LOCAL_FIXTURE&&!chatBusy&&nativeBoards.epoch===sessionEpoch&&nativeBoards.detail){const d=nativeBoards.detail,zone=d.tasks.some(t=>t.auditData?.zone===boardZone)?boardZone:"",ts=d.tasks.filter(t=>!zone||t.auditData?.zone===zone);if(chatDraft&&!confirm("Заменить черновик ALEX?"))return;const payload=ts.map(t=>({title:t.title,status:t.status,due:taskDay(t),overdue:taskOverdue(t),criterion:t.auditData?.criterion,response:t.auditData?.response}));const draft="Проверь исполнение Action Plan, отличай отчёт исполнителя от приёмки, предложи проверяемые действия. Доска: "+d.title+"\\n"+JSON.stringify(payload);if(draft.length>12000){nativeBoards.error="Слишком много данных. Выберите отдельную зону.";render();return;}chatDraft=draft;navigate("/alex");}});
document.addEventListener("change",async e=>{
 if(e.target.matches("[data-board-filter]")){
  const k=e.target.dataset.boardFilter;boardFilters[k]=e.target.value;
  if(k==="company")boardFilters.object="";
  render();return;
 }
 if(e.target.matches("[data-board-zone]")){boardZone=e.target.value;render();return;}
 if(!e.target.matches("[data-board-import-file]")||LOCAL_FIXTURE)return;
 const d=nativeBoards.detail,epoch=sessionEpoch,file=e.target.files?.[0];if(!d||d.role!=="owner"||!file)return;
 const state={epoch,boardId:d.id,rows:null,title:"",status:""};boardImport=state;
 try{if(file.size>240000)throw Error();const p=JSON.parse(await file.text());if(p.schema!=="dumich.action-plan.v1"||!Array.isArray(p.rows)||p.rows.length<1||p.rows.length>100||typeof p.sourceTitle!=="string")throw Error();state.rows=p.rows;state.title=p.sourceTitle.slice(0,200);}
 catch{state.status="Некорректный файл Action Plan.";}
 if(epoch===sessionEpoch&&boardImport===state&&activePath==="/tasks")render();
});
document.addEventListener("submit",async e=>{
 if(!e.target.matches("[data-board-import-confirm]"))return;e.preventDefault();
 const p=boardImport,d=nativeBoards.detail,epoch=sessionEpoch;if(LOCAL_FIXTURE||nativeBoards.busy||!p?.rows||p.epoch!==epoch||p.boardId!==d?.id||d.role!=="owner"||!new FormData(e.target).has("confirm"))return;
 nativeBoards.busy=true;render();
 try{const r=await apiRequest("/v1/task-boards/"+encodeURIComponent(d.id)+"/action-plan",{method:"POST",body:JSON.stringify({confirm:true,rows:p.rows})});if(epoch!==sessionEpoch)return;p.status="Создано: "+r.created+" · пропущено повторов: "+r.skipped;p.rows=null;const data=await apiRequest("/v1/task-boards/"+encodeURIComponent(d.id));if(epoch===sessionEpoch)nativeBoards.detail=data.board;}
 catch{if(epoch===sessionEpoch)p.status="Импорт не подтверждён. Повтор безопасен: сервер исключает дубли.";}
 finally{if(epoch===sessionEpoch){nativeBoards.busy=false;if(activePath==="/tasks")render();}}
});

function nativeBoardPanel(){
 const s=nativeBoards.epoch===sessionEpoch?nativeBoards:{boards:[],detail:null,error:"",busy:false};
 const companies=s.registry?.companies||[],objects=(s.registry?.objects||[]).filter(o=>!boardFilters.company||o.companyId===boardFilters.company);
 const boards=s.boards.filter(b=>(!boardFilters.object||b.objectId===boardFilters.object)&&(!boardFilters.company||objects.some(o=>o.id===b.objectId)));
 const d=boardFilters.company||boardFilters.object?(boards.some(b=>b.id===s.detail?.id)?s.detail:null):s.detail;
 const disabled=s.busy||LOCAL_FIXTURE?"disabled":"";
 const opts=(rows,selected)=>rows.map(o=>`<option value="${escapeHtml(o.id)}" ${o.id===selected?"selected":""}>${escapeHtml(o.name)}</option>`).join("");
 const roles={owner:"Владелец",editor:"Редактор",viewer:"Наблюдатель"};
 const canEdit=d&&["owner","editor"].includes(d.role)&&!disabled;
 const draft=mcpTaskDraft&&d?.id===mcpTaskDraft.boardId&&d.objectId===mcpTaskDraft.objectId&&d.role==="owner"?mcpTaskDraft:null;
 const draftPanel=mcpTaskDraft?`<section class="card"><h3>Черновик из ChatGPT</h3><p>${draft?escapeHtml(draft.title):"Проверяем доступ к доске поручения."}</p><p>Задача не создана. Проверьте поручение и назначьте сотрудника. Отправка в Telegram необязательна.</p>${s.boards.some(b=>b.id===mcpTaskDraft.boardId&&b.objectId===mcpTaskDraft.objectId&&b.role==="owner")?`<button data-native-board="detail" data-board-id="${escapeHtml(mcpTaskDraft.boardId)}" ${disabled}>Открыть доску поручения</button>`:"<small>Откройте доску после проверки доступа.</small>"}<button type="button" data-mcp-draft-clear>Убрать черновик</button></section>`:"";
 const statuses=Object.entries(boardStatusLabels);
 const memberOptions=(selected)=>'<option value="">Не назначен</option>'+d.members.map(m=>`<option value="${escapeHtml(m.actorId)}" ${selected===m.actorId?"selected":""}>${escapeHtml(personName(m))}</option>`).join("");
 return `<section class="card memory-card"><h2>Рабочие доски</h2>${boardFilters.company||boardFilters.object?`<button data-reset-boards>Показать все доски (${s.boards.length})</button>`:""}${draftPanel}<button data-native-board="list" ${disabled}>Обновить</button><details><summary>Создать рабочую доску</summary><form data-native-form="create"><label>Название доски<input name="title" required maxlength="200"></label><button ${disabled}>Создать доску</button></form></details><div class="center-filters">${companies.length?`<select aria-label="Компания" data-board-filter="company"><option value="">Все компании</option>${opts(companies,boardFilters.company)}</select>`:""}${objects.length?`<select aria-label="Ресторан" data-board-filter="object"><option value="">Все рестораны</option>${opts(objects,boardFilters.object)}</select>`:""}</div><p role="status">${escapeHtml(s.error||(s.busy||s.epoch!==sessionEpoch&&!LOCAL_FIXTURE?"Загрузка досок…":!boards.length&&!d?"Нет доступных досок по выбранным условиям.":""))}</p>${boards.map(b=>`<button data-native-board="detail" data-board-id="${escapeHtml(b.id)}" aria-pressed="${d?.id===b.id}" ${disabled}>${escapeHtml(b.title)}</button>`).join("")}${d?`<h3>${escapeHtml(d.title)}</h3>${assignmentPreview(d)}<details><summary>Настройки доски и участники</summary><p>Участники: ${d.members.length}/5 · ${roles[d.role]||""}</p><p>Объект: ${escapeHtml(objects.find(o=>o.id===d.objectId)?.name||(d.objectId?"Привязан":"Не привязан"))}</p>${d.role==="owner"?`<form data-native-form="link"><label>Ресторан<select name="objectId"><option value="">Без привязки к ресторану</option>${opts(s.registry?.objects||[],d.objectId)}</select></label><button ${disabled}>Сохранить привязку</button></form><details><summary>Управление участниками</summary>${d.members.map(m=>`<p>${escapeHtml(personName(m))} · ${roles[m.role]}</p>${m.role!=="owner"?`<form data-native-form="member-change"><input type="hidden" name="actorId" value="${escapeHtml(m.actorId)}"><select name="role"><option value="editor">Редактор</option><option value="viewer">Наблюдатель</option><option value="remove">Исключить</option></select><button ${disabled}>Применить</button></form>`:""}`).join("")}${d.members.length<5?memberPicker(d):"<p>Заняты все пять мест.</p>"}</details>`:""}</details>${canEdit?`<details class="task-compose" data-persist-panel="compose-${escapeHtml(d.id)}-${escapeHtml(draft?.id||"manual")}" ${draft?"open":""}><summary>${draft?"Подтвердить поручение из ChatGPT":"+ Новая задача"}</summary><form data-native-form="task"><input name="title" required maxlength="200" placeholder="Новая задача" value="${escapeHtml(draft?.title||"")}"><select name="assigneeId" required>${memberOptions(null)}</select>${decisionFields(draft||{})}<input type="hidden" name="requestId" value="${escapeHtml(draft?.id||crypto.randomUUID())}"><label><input type="checkbox" name="confirmed" required> Подтверждаю назначение и выбранный маршрут отправки</label><button>Добавить</button></form></details>`:""}${boardWorkspace(d,canEdit,memberOptions,statuses)}${d.role==="owner"?boardImportPanel(d,disabled):""}`:""}</section>`;
}
let draggedTask=null;
document.addEventListener("dragstart",e=>{const c=e.target.closest('[data-drag-task][draggable="true"]');if(!c)return;draggedTask={taskId:c.dataset.dragTask,revision:c.dataset.revision,boardId:nativeBoards.detail?.id,epoch:sessionEpoch};e.dataTransfer.setData("text/plain",c.dataset.dragTask);e.dataTransfer.effectAllowed="move";});
document.addEventListener("dragover",e=>{const l=e.target.closest("[data-drop-status]");if(l&&draggedTask){e.preventDefault();l.classList.add("drop-ready");}});
document.addEventListener("dragleave",e=>{const l=e.target.closest("[data-drop-status]");if(l&&!l.contains(e.relatedTarget))l.classList.remove("drop-ready");});
document.addEventListener("dragend",()=>{draggedTask=null;document.querySelectorAll(".drop-ready").forEach(l=>l.classList.remove("drop-ready"));});
document.addEventListener("drop",e=>{const l=e.target.closest("[data-drop-status]");if(!l||!draggedTask)return;e.preventDefault();const d=draggedTask;draggedTask=null;l.classList.remove("drop-ready");if(d.epoch===sessionEpoch&&d.boardId===nativeBoards.detail?.id){const t=nativeBoards.detail.tasks.find(t=>t.id===d.taskId);if(t?.auditData&&(l.dataset.dropStatus==="done"||t.status==="done")){nativeBoards.error="Для закрытия замечания откройте карточку и подтвердите приёмку.";render();return;}void boardAction("move",{...d,status:l.dataset.dropStatus});}});
document.addEventListener("click",e=>{if(e.target.closest("[data-reset-boards]")){boardFilters={};boardZone="";render();return;}if(e.target.closest("[data-mcp-draft-clear]")){mcpTaskDraft=null;render();return;}const b=e.target.closest("[data-native-board]");if(b)void boardAction(b.dataset.nativeBoard,{boardId:b.dataset.boardId});});
document.addEventListener("submit",e=>{if(e.target.dataset.nativeForm){e.preventDefault();
 const body=Object.fromEntries(new FormData(e.target));
 if(e.target.dataset.nativeForm==="task"){
  const board=nativeBoards.detail;
  if(!board||nativeBoards.epoch!==sessionEpoch||body.confirmed!=="on"||!board.members.some(m=>m.actorId===body.assigneeId))return;
  const route=body.telegramRoute?nativeBoards.telegram?.routes?.find(r=>deliveryKey(r)===body.telegramRoute):null;
  if(body.telegramRoute&&!route){alert("Маршрут изменился. Обновите доску.");return;}
  const priority={normal:"Обычный",high:"Высокий",critical:"Критический"}[body.priority];
  if(!confirm(["Создать одно поручение?",boardObjectName(board)+" · "+board.title,body.title,
    "Исполнитель — "+memberName(body.assigneeId,board),"Срок по Москве — "+body.due,
    "Приоритет — "+priority,"Критерий — "+body.criterion,
    route?"Поставить в очередь Telegram — "+route.label:"Без отправки в Telegram"].join("\n")))return;
 }
 if(e.target.dataset.nativeForm==="member"){
  const person=staff.epoch===sessionEpoch&&staff.items.find(m=>m.actorId===body.actorId);
  if(!person||!confirm([nativeBoards.detail.title,personName(person),employeeRoles[body.role],"Пригласить на доску на 24 часа?"].join("\n")))return;
 }
 if(e.target.dataset.nativeForm==="assign"){
  const d=nativeBoards.detail,t=d?.tasks.find(t=>t.id===body.taskId);
  if(!t||!confirm([t.title,boardObjectName(d),body.assigneeId?memberName(body.assigneeId,d):"Снять назначение",taskDay(t)||"Срок не задан","Подтвердить изменение?"].join("\n")))return;
 }
 void boardAction(e.target.dataset.nativeForm,body);}});
function tasksPage(){return `<main class="workspace">${pageTitle("Доски и задачи")}${sectionIndex([["tasks-boards","Доски"],...(["owner","admin"].includes(currentRole)?[["tasks-calendar","Календарь"]]:[]),["tasks-decisions","Решения"]])}${workspaceSection("tasks-boards",nativeBoardPanel())}${workspaceSection("tasks-calendar",googleReadPanel("google_calendar"))}<section class="card workspace-section" id="tasks-decisions" tabindex="-1"><h2>Инструменты управленческих решений</h2>${LOCAL_FIXTURE?`<details data-persist-panel="unified" open><summary>Проверка учебного сценария</summary>${unifiedPanel()}</details>`:""}<details data-persist-panel="decision"><summary>Анализ отклонений</summary>${decisionPanel()}</details></section></main>`;}
let hubState={epoch:-1,busy:false,providers:null,error:""};
const hubNames={iiko:"iiko",r_keeper:"r_keeper",quick_resto:"Quick Resto",poster:"Poster",bitrix24:"Битрикс24",kaiten:"Kaiten",clickup:"ClickUp",premium_bonus:"Premium Bonus",remarked:"ReMarked",telegram:"Telegram",gmail:"Gmail",google_drive:"Google Drive",google_calendar:"Google Calendar","1c":"1С",travelline:"TravelLine",bnovo:"Bnovo",opera:"Opera"};
const hubCategories={pos:"Кассы и ресторанный учёт",tasks:"Управление задачами",loyalty:"Гости и лояльность",communications:"Коммуникации",documents:"Документы",finance:"Финансы",pms:"Управление отелями"};
async function loadHub(preference=null){
 const epoch=sessionEpoch;
 if(hubState.epoch!==epoch)hubState={epoch,busy:false,providers:null,error:""};
 if(hubState.busy||LOCAL_FIXTURE)return;
 hubState.busy=true;hubState.error="";if(activePath==="/integrations")render();
 try{
 if(preference)await apiRequest("/v1/integrations/preferences",{method:"POST",body:JSON.stringify(preference)});
 if(epoch!==sessionEpoch)return;
 const data=await apiRequest("/v1/integrations");
 if(epoch===sessionEpoch)hubState.providers=data.providers;
 }catch(e){if(epoch===sessionEpoch)hubState.error=e.message;}
 finally{if(epoch===sessionEpoch){hubState.busy=false;if(activePath==="/integrations")render();}}
}
let tgState={epoch:-1,data:null,error:"",busy:false};
async function telegramAction(action=null,body=null){
 const epoch=sessionEpoch;if(tgState.epoch!==epoch)tgState={epoch,data:null,error:"",busy:false};if(tgState.busy||LOCAL_FIXTURE)return;tgState.busy=true;tgState.error="";
 try{if(action)await apiRequest("/v1/telegram/"+action,{method:"POST",body:JSON.stringify(body)});if(epoch!==sessionEpoch)return;const data=await apiRequest("/v1/telegram");if(epoch===sessionEpoch)tgState.data=data;}catch(e){if(epoch===sessionEpoch)tgState.error=e.message;}finally{if(epoch===sessionEpoch){tgState.busy=false;if(activePath==="/integrations")render();}}
}
let notifyState={epoch:-1,data:null,error:"",busy:false,command:null};
async function notifyAction(id=null,op=null,body=null){
 if(LOCAL_FIXTURE||notifyState.busy)return;
 const epoch=sessionEpoch;if(notifyState.epoch!==epoch)notifyState={epoch,data:null,error:"",busy:false,command:null};
 const s=notifyState;s.busy=true;s.error="";s.command=null;if(["/integrations","/settings"].includes(activePath))render();
 try{
 const base="/v1/telegram/notifications";
 if(op){const result=await apiRequest(base+"/"+encodeURIComponent(id)+"/"+op,{method:"POST",body:JSON.stringify(body||{})});if(epoch!==sessionEpoch)return;if(op==="enroll")s.command={id,command:result.command,botId:result.botId};}
 const data=await apiRequest(base);if(epoch===sessionEpoch)s.data=data;
 }catch(error){if(epoch===sessionEpoch)s.error=error.code==="feature_disabled"?"Уведомления выключены на сервере.":error.code==="notifications_unavailable"?"Сервис уведомлений временно недоступен. Повторите загрузку.":userError(error);}
 finally{if(epoch===sessionEpoch){s.busy=false;if(["/integrations","/settings"].includes(activePath))render();}}
}
function notificationPanel(){
 const s=notifyState.epoch===sessionEpoch?notifyState:{data:null,error:"",busy:false,command:null},disabled=s.busy||LOCAL_FIXTURE?"disabled":"";
 return `<section class="card memory-card"><h2>${activePath==="/settings"?"Мой Telegram · личная подписка":"Telegram · уведомления и отчёты"}</h2><p>Личные уведомления только после добровольной подписки. Для каждого ресторана нужен активный бот с включённым получением сообщений.</p><button data-notify-load ${disabled}>Загрузить настройки</button><p role="status">${escapeHtml(s.error)}</p>
 ${s.data?s.data.connections.map(c=>{const f=c.config;return `<section class="card"><h3>${escapeHtml(c.objectName)}</h3><p>Рабочий бот · ${escapeHtml(c.timezone)} · ${c.optedIn?"Подписан":"Не подписан"}</p>
 <button data-notify-enroll="${escapeHtml(c.connectionId)}" ${disabled}>Получить личный код подключения</button><button data-notify-stop="${escapeHtml(c.connectionId)}" ${disabled}>Отписаться</button>
 ${s.command?.id===c.connectionId?`<p>Отправьте в личном чате именно этого бота команду (действует 10 минут, никому не передавайте). ${s.command.botId?`Номер бота: ${escapeHtml(String(s.command.botId))}.`:"Имя бота уточните у администратора."}</p><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${escapeHtml(s.command.command)}</pre><button data-notify-load>Проверить подписку / скрыть код</button>`:""}
 ${s.data.admin&&activePath==="/integrations"?`<form data-notify-config="${escapeHtml(c.connectionId)}" data-revision="${f?.revision||0}"><label>Номер директора (владелец или администратор)<input name="directorId" value="${escapeHtml(f?.director_id||currentUser?.id||"")}" required maxlength="256"></label><label>Время ежедневного отчёта (местное)<input type="time" name="reportTime" value="${escapeHtml((f?.report_time||"09:00").slice(0,5))}" required></label><label>Напоминание за минут<input type="number" name="reminderMinutes" min="5" max="1440" value="${f?.reminder_minutes||15}" required></label><label>Эскалация через минут<input type="number" name="escalationMinutes" min="5" max="10080" value="${f?.escalation_minutes||60}" required></label><label><input type="checkbox" name="enabled" ${f?.enabled?"checked":""}> Разрешаю автоматические уведомления</label><button ${disabled}>Сохранить</button></form><button data-notify-disable="${escapeHtml(c.connectionId)}" ${disabled}>Остановить рассылку ресторана</button><p>Очередь: ${escapeHtml(Object.values(c.queue||{}).filter(Number.isFinite).reduce((a,b)=>a+b,0))}</p>`:""}</section>`;}).join("")||"<p>Нет доступных активных ботов. В подключениях проверьте ресторан, рабочую группу и получение сообщений.</p>":""}</section>`;
}
document.addEventListener("click",e=>{
 const all=e.target.closest("[data-select-sections]");
 if(all)for(const box of all.form.querySelectorAll('input[name="section"]'))if(!["tasks_write","calendar_sync"].includes(box.value))box.checked=true;
 if(e.target.closest("[data-notify-load]"))void notifyAction();
 const a=e.target.closest("[data-notify-enroll]");if(a&&confirm("Получить одноразовый код для личных рабочих уведомлений?"))void notifyAction(a.dataset.notifyEnroll,"enroll",{confirm:true});
 const b=e.target.closest("[data-notify-stop]");if(b)void notifyAction(b.dataset.notifyStop,"stop",{});
 const d=e.target.closest("[data-notify-disable]");if(d&&confirm("Остановить рассылку этого ресторана?"))void notifyAction(d.dataset.notifyDisable,"disable",{});
});
document.addEventListener("submit",e=>{
 const f=e.target;if(!f.dataset.notifyConfig)return;e.preventDefault();const d=new FormData(f);
 void notifyAction(f.dataset.notifyConfig,"configure",{directorId:d.get("directorId"),reportTime:d.get("reportTime"),reminderMinutes:Number(d.get("reminderMinutes")),escalationMinutes:Number(d.get("escalationMinutes")),enabled:d.has("enabled"),revision:Number(f.dataset.revision)});
});
function telegramGroupForm(c,d){
 return `<details><summary>Подключить рабочую группу ресторана</summary>
 <ol><li>Выберите ресторан и проверьте, что группа рабочая. Используйте только подтверждённую доску выбранного ресторана.</li><li>Согласуйте мониторинг с администратором и уведомите сотрудников. Не вводите токен бота.</li><li>После проверки настройте подразделение, доску и ответственного в разделе «Telegram — рабочий агент».</li><li>В настройках отдельно разрешите прямые ответы группы и получите личное согласие каждого исполнителя. Хранение до 30 дней, в пределах согласия.</li></ol>
 <p>Подключение группы само по себе не разрешает сбор ответов и не отправляет поручений.</p>
 <form data-bind-group="${escapeHtml(c.connection_id)}"><label>Ресторан<select name="objectId" required><option value="">Выберите ресторан</option>${d.objects.filter(o=>o.active!==false).map(o=>`<option value="${escapeHtml(o.id)}">${escapeHtml(o.name)}</option>`).join("")}</select></label>
 <label>Числовой номер рабочей группы<input name="chatId" pattern="-[0-9]{1,20}" required></label>
 <label>Номер бота · без токена<input name="botId" inputmode="numeric" pattern="[0-9]{5,20}" required></label>
 <label><input name="notice" type="checkbox" required> Администратор группы согласовал мониторинг, сотрудники уведомлены</label>
 <button ${LOCAL_FIXTURE?"disabled":""}>Проверить и привязать группу</button></form></details>`;
}
document.addEventListener("submit",e=>{
 const f=e.target;if(!f.matches("[data-bind-group]"))return;e.preventDefault();
 const c=connectState.data?.connections.find(c=>c.connection_id===f.dataset.bindGroup);
 const {objectId,chatId,botId,notice}=Object.fromEntries(new FormData(f));
 const object=connectState.data?.objects.find(o=>o.id===objectId);
 if(LOCAL_FIXTURE||connectState.epoch!==sessionEpoch||!c||!object||object.active===false||notice!=="on"||!confirm("Включить мониторинг группы …"+chatId.slice(-4)+" для ресторана «"+object.name+"»?"))return;
 void connectAction("/"+c.connection_id+"/telegram/binding",{objectId,chatId,botId,enabled:true,confirm:true,notice:true,revision:Number(c.revision)});
});
function telegramRouteFields(data){
 const boards=(data.boards||[]).filter(b=>b.destinations?.length);
 if(!boards.length)return "<p>Нет доступной доски ресторана с проверенной группой. В разделе «Задачи» создайте доску для выбранного объекта и добавьте исполнителя.</p>";
 return `<label>Ресторан, доска и группа<select name="destination" required><option value="">Выберите маршрут</option>${boards.flatMap(b=>b.destinations.map(d=>
  `<option value="${escapeHtml(b.board_id+"|"+d.chatId)}">${escapeHtml(d.label+" · "+b.title)}</option>`)).join("")}</select></label>
  <label>Исполнитель на этой доске<select name="managerId" required><option value="">Сначала выберите маршрут</option></select></label>`;
}
document.addEventListener("change",e=>{
 const f=e.target.closest('[data-tg-form="route"]');
 if(!f||e.target.name!=="destination"||staff.epoch!==sessionEpoch||tgState.epoch!==sessionEpoch)return;
 const [board]=e.target.value.split("|");
 const b=tgState.data?.boards?.find(b=>b.board_id===board);
 const eligible=staff.items.filter(m=>b?.recipients?.includes(m.actorId));
 f.elements.managerId.replaceChildren(new Option(eligible.length?"Выберите исполнителя":"Нет участников с правом выполнения",""),
  ...eligible.map(m=>new Option(personName(m)+(m.telegram?" · Telegram подтверждён":" · Telegram не подтверждён"),m.actorId)));
});
function inboxConsent(i,data){
 const route=data.routes?.find(r=>r.chat_id===i.chat_id&&r.department===i.department);
 if(!route)return "<p>Маршрут не подтверждён. Настройте его до согласования.</p>";
 const employee=staff.epoch===sessionEpoch&&staff.items.find(e=>e.actorId===route.manager_id);
 const label=employee?personName(employee):"Исполнитель не подтверждён";
 const board=data.boards?.find(b=>b.board_id===route.board_id);
 const destinations=board?.destinations.filter(d=>d.chatId===i.chat_id)||[];
 const target=data.dispatch&&destinations.length===1&&board.recipients?.includes(route.manager_id)?destinations[0]:null;
 return `<p>Группа …${escapeHtml(i.chat_id.slice(-4))} · ${escapeHtml(route.board_title)} · ${escapeHtml(label)}</p>
 <input type="hidden" name="objectId" value="${escapeHtml(route.object_id||"")}">
 <label>Срок по Москве<input type="date" name="dueDate" required></label>
 <label>Критерий приёмки<input name="criterion" required maxlength="500"></label>
 <label>Приоритет<select name="priority"><option value="normal">Обычный</option><option value="high">Высокий</option><option value="critical">Критический</option></select></label>
 <input type="hidden" name="boardId" value="${escapeHtml(route.board_id)}"><input type="hidden" name="managerId" value="${escapeHtml(route.manager_id)}">
 ${target?`<input type="hidden" name="connectionId" value="${escapeHtml(target.connectionId)}"><input type="hidden" name="revision" value="${target.revision}">`:""}
 <label><input type="checkbox" name="send" ${target&&employee?.telegram?"":"disabled"}> Отдельно подтверждаю отправку этому получателю в выбранную группу</label>`;
}

let externalContactState={epoch:-1,contacts:null,busy:false,error:""};
const externalDepartments={service:"Менеджер / сервис",kitchen:"Кухня",bar:"Бар",warehouse:"Склад",engineering:"Инженерия",safety:"Безопасность",people:"Персонал",director:"Руководство"};
async function externalContactAction(body=null){
 if(LOCAL_FIXTURE||currentRole!=="owner")return;
 const epoch=sessionEpoch;
 if(externalContactState.epoch!==epoch)externalContactState={epoch,contacts:null,busy:false,error:""};
 const s=externalContactState;if(s.busy)return;s.busy=true;s.error="";
 try{
  if(body)await apiRequest("/v1/telegram/external-contacts",{method:"POST",body:JSON.stringify(body)});
  if(epoch!==sessionEpoch)return;
  const data=await apiRequest("/v1/telegram/external-contacts");
  if(epoch===sessionEpoch)s.contacts=Array.isArray(data.contacts)?data.contacts:[];
 }catch{if(epoch===sessionEpoch)s.error="Не удалось обновить сотрудников. Проверьте подключение и права владельца.";}
 finally{if(epoch===sessionEpoch){s.busy=false;if(activePath==="/integrations")render();}}
}
function externalContactsPanel(data){
 if(currentRole!=="owner")return "";
 const s=externalContactState.epoch===sessionEpoch?externalContactState:{contacts:null,busy:false,error:""};
 const disabled=s.busy||LOCAL_FIXTURE?"disabled":"";
 const destinations=[...new Map((data.boards||[]).flatMap(b=>(b.destinations||[]).map(d=>[d.connectionId+"|"+d.chatId,d]))).values()];
 const fields=dept=>Object.entries(externalDepartments).map(([v,label])=>`<option value="${v}" ${dept===v?"selected":""}>${escapeHtml(label)}</option>`).join("");
 return `<section class="card"><h3>Сотрудники Telegram · без доступа к доскам</h3><p>Добавляйте по @username или зарегистрируйте сотрудника без username через /register в группе. После подтверждения руководителя сохраняется Telegram ID. Отключение сохраняет историю.</p>
 <button type="button" data-external-contact-load ${disabled}>Обновить сотрудников</button><p role="status">${escapeHtml(s.error)}</p>
 ${s.contacts===null?"<p>Загрузите справочник сотрудников.</p>":s.contacts.map(c=>`<form class="memory-form" data-external-contact="save">
 <input type="hidden" name="destination" value="${escapeHtml(c.connection_id+"|"+c.chat_id)}">
 <label>Имя / должность<input name="name" required maxlength="120" value="${escapeHtml(c.display_name)}"></label>
 ${c.telegram_user_id?`<input type="hidden" name="username" value="${escapeHtml(c.username)}"><p>Telegram ID подтверждён · ${escapeHtml(c.telegram_user_id)}</p>`:`<label>Telegram<input name="username" readonly value="@${escapeHtml(c.username)}"></label>`}
 <label>Ответственность<select name="department">${fields(c.department)}</select></label>
 <p>${c.enabled?"Активен":"Отключён"} · группа …${escapeHtml(c.chat_id.slice(-4))}</p>
 <button ${disabled}>${c.enabled?"Сохранить":"Включить"}</button>
 ${c.enabled?`<button type="button" data-external-contact-disable ${disabled}>Отключить</button>`:""}</form>`).join("")||"<p>Сотрудники ещё не добавлены.</p>"}
 ${destinations.length?`<form class="memory-form" data-external-contact="save"><h4>Добавить сотрудника</h4>
 <label>Рабочая группа<select name="destination" required><option value="">Выберите группу</option>${destinations.map(d=>`<option value="${escapeHtml(d.connectionId+"|"+d.chatId)}">${escapeHtml(d.label)}</option>`).join("")}</select></label>
 <label>Имя / должность<input name="name" maxlength="120" required></label>
 <label>Telegram @username<input name="username" required pattern="@?[a-zA-Z0-9_]{5,32}" maxlength="33" placeholder="@username"></label>
 <label>Ответственность<select name="department">${fields("service")}</select></label>
 <button ${disabled}>Добавить</button></form>`:"<p>Сначала привяжите рабочую группу к доске ресторана.</p>"}
 </section>`;
}
document.addEventListener("click",e=>{
 if(e.target.closest("[data-external-contact-load]"))void externalContactAction();
 const b=e.target.closest("[data-external-contact-disable]");if(!b)return;
 const f=b.closest("[data-external-contact]");if(!f||!confirm("Отключить сотрудника? История останется."))return;
 const d=new FormData(f),[connectionId,chatId]=String(d.get("destination")).split("|");
 void externalContactAction({op:"disable",connectionId,chatId,username:d.get("username")});
});
document.addEventListener("submit",e=>{
 const f=e.target.closest("[data-external-contact]");if(!f)return;e.preventDefault();
 const d=new FormData(f),[connectionId,chatId]=String(d.get("destination")).split("|");
 if(!connectionId||!chatId)return;
 void externalContactAction({op:"save",connectionId,chatId,username:d.get("username"),name:d.get("name"),department:d.get("department")});
});

let externalControlState={epoch:-1,actions:null,boardId:"",tasks:[],busy:false,error:"",notice:""};
function externalControlSession(){
 if(externalControlState.epoch!==sessionEpoch)externalControlState={epoch:sessionEpoch,actions:null,boardId:"",tasks:[],busy:false,error:"",notice:""};
 return externalControlState;
}
const externalActionLabels={accept:"Принял",delay:"Перенос срока",done:"Готово"};
async function externalControlAction(op="list",body=null){
 if(LOCAL_FIXTURE||currentRole!=="owner")return;
 const s=externalControlSession(),epoch=sessionEpoch;
 if(s.busy)return;s.busy=true;s.error="";s.notice="";
 try{
  if(op==="board"){
   s.boardId=body.boardId;s.tasks=[];
   if(s.boardId){
    const data=await apiRequest("/v1/task-boards/"+encodeURIComponent(s.boardId));
    if(epoch===sessionEpoch)s.tasks=data.board?.tasks||[];
   }
  }else{
   if(op==="review"){
    await apiRequest("/v1/telegram/external-actions",{method:"POST",body:JSON.stringify(body)});
    s.notice="Решение сохранено.";
   }
   if(op==="send"){
    const d=await apiRequest("/v1/telegram/external-delivery",{method:"POST",body:JSON.stringify(body)});
    s.notice="Доставка: "+(deliveryLabels[d.state]||d.state||"Проверьте очередь");
   }
   if(epoch!==sessionEpoch)return;
   const d=await apiRequest("/v1/telegram/external-actions");if(epoch===sessionEpoch)s.actions=Array.isArray(d.actions)?d.actions:[];
  }
 }catch{if(epoch===sessionEpoch)s.error="Операция не подтверждена. Проверьте актуальность задачи, маршрут и права.";}
 finally{if(epoch===sessionEpoch){s.busy=false;if(activePath==="/integrations")render();}}
}
function externalControlPanel(data){
 if(currentRole!=="owner")return "";
 const s=externalControlSession(),disabled=s.busy||LOCAL_FIXTURE?"disabled":"";
 const b=(data.boards||[]).find(x=>x.board_id===s.boardId);
 const contacts=externalContactState.epoch===sessionEpoch?(externalContactState.contacts||[]):[];
 const targets=(b?.destinations||[]).flatMap(d=>contacts.filter(c=>c.enabled&&c.connection_id===d.connectionId&&c.chat_id===d.chatId).map(c=>({d,c})));
 const ownerId=b?.recipients?.length===1?b.recipients[0]:currentUser?.id;
 const tasks=s.tasks.filter(t=>t.status==="new"&&t.dueAt&&t.assigneeId===ownerId);
 return `<section class="card"><h3>Поручения сотрудникам через Telegram</h3><p>Доски остаются закрытыми. Сотрудник получает три кнопки в рабочей группе; ответы подтверждает руководитель.</p>
 <p role="status">${escapeHtml(s.error||s.notice)}</p>
 ${data.externalTasks? `<label>Доска ресторана<select data-external-control-board ${disabled}><option value="">Выберите доску</option>${(data.boards||[]).filter(b=>b.destinations?.length).map(b=>`<option value="${escapeHtml(b.board_id)}" ${b.board_id===s.boardId?"selected":""}>${escapeHtml(b.title)}</option>`).join("")}</select></label>
 ${b?`<form class="memory-form" data-external-delivery><input type="hidden" name="boardId" value="${escapeHtml(b.board_id)}">
 <label>Новое поручение (назначено владельцу)<select name="taskId" required><option value="">Выберите поручение</option>${tasks.map(t=>`<option value="${escapeHtml(t.id)}">${escapeHtml(t.title+" · "+String(t.dueAt).slice(0,10))}</option>`).join("")}</select></label>
 <label>Исполнитель и группа<select name="target" required><option value="">Выберите сотрудника</option>${targets.map(({d,c})=>`<option value="${escapeHtml([d.connectionId,d.chatId,d.revision,c.username].join("|"))}">${escapeHtml(c.display_name+" · @"+c.username+" · "+d.label)}</option>`).join("")}</select></label>
 <label><input type="checkbox" name="confirm" required> Подтверждаю отправку в рабочую группу</label><button ${disabled||!tasks.length||!targets.length?"disabled":""}>Поставить в очередь Telegram</button></form>
 ${!tasks.length?"<p>Создайте новую задачу со сроком, назначив себя владельцем исполнения.</p>":""}${!targets.length?"<p>Загрузите активных сотрудников для группы.</p>":""}`:""}`:"<p>Отправка внешним исполнителям ещё не активирована на сервере.</p>"}
 <h4>Ответы сотрудников</h4><button type="button" data-external-actions-load ${disabled}>Обновить ответы</button>
 ${s.actions===null?"<p>Загрузите журнал ответов.</p>":s.actions.map(a=>`<section class="card"><strong>${escapeHtml(externalActionLabels[a.action]||a.action)} · ${escapeHtml(a.title)}</strong>
 <p>Назначен: @${escapeHtml(a.expected_username)}<br>Ответил: ${escapeHtml(a.sender_name||"Участник")}${a.sender_username?" · @"+escapeHtml(a.sender_username):" · без username"}<br>${escapeHtml(new Date(a.received_at).toLocaleString("ru-RU",{timeZone:"Europe/Moscow"}))} МСК</p>
 <p>${a.username_matches?"Ник совпадает с назначенным":"Внимание: ник не совпадает с назначенным"} · ${escapeHtml(({pending:"Ожидает решения",accept:"Согласовано",reject:"Отклонено"})[a.decision]||a.decision)}</p>
 ${a.decision==="pending"?`<form class="memory-form" data-external-review data-action="${escapeHtml(a.action)}"><input type="hidden" name="connectionId" value="${escapeHtml(a.connection_id)}"><input type="hidden" name="updateId" value="${escapeHtml(a.update_id)}">
 ${a.action==="delay"?'<label>Новый срок (МСК)<input type="date" name="day"></label><label>Причина переноса из ответа сотрудника<textarea name="note" maxlength="500"></textarea></label>':""}
 <button name="choice" value="accept" ${disabled}>${a.action==="done"?"Передать на проверку":a.action==="delay"?"Согласовать перенос":"Подтвердить принятие"}</button><button name="choice" value="reject" ${disabled}>Отклонить</button></form>`:""}</section>`).join("")||"<p>Ответов пока нет.</p>"}
 </section>`;
}
document.addEventListener("change",e=>{if(e.target.matches("[data-external-control-board]"))void externalControlAction("board",{boardId:e.target.value});});
document.addEventListener("click",e=>{if(e.target.closest("[data-external-actions-load]"))void externalControlAction();});
document.addEventListener("submit",e=>{
 const f=e.target;if(f.matches("[data-external-delivery]")){
  e.preventDefault();const d=new FormData(f),[connectionId,chatId,revision,username]=String(d.get("target")).split("|");
  if(!d.has("confirm")||!d.get("taskId")||!username||!confirm("Поставить поручение для @"+username+" в очередь рабочей группы?"))return;
  void externalControlAction("send",{boardId:d.get("boardId"),taskId:d.get("taskId"),connectionId,chatId,revision:Number(revision),username,confirm:true});
 }else if(f.matches("[data-external-review]")){
  e.preventDefault();const d=new FormData(f),choice=e.submitter?.value;
  if(!["accept","reject"].includes(choice))return;
  const day=d.get("day")||null,note=d.get("note")||null;
  if(choice==="accept"&&f.dataset.action==="delay"&&(!day||!note?.trim())){alert("Укажите новый срок и причину переноса.");return;}
  if(!confirm("Подтвердить решение по ответу сотрудника?"))return;
  void externalControlAction("review",{connectionId:d.get("connectionId"),updateId:d.get("updateId"),choice,day,note,confirm:true});
 }
});
function telegramPanel(){const s=tgState.epoch===sessionEpoch?tgState:{data:null,error:"",busy:false};const disabled=s.busy||LOCAL_FIXTURE?"disabled":"";return `<section class="card memory-card"><div class="alex-kicker">DUMICH · OPERATIONS</div><h2>Telegram Bot Center</h2><p>Рабочие группы, маршруты и согласование поручений. Регистрация токена пока выполняется в разделе подключений.</p><button data-tg-load ${disabled}>Обновить рабочие чаты</button><p role="status">${escapeHtml(s.error)}</p>${s.data?`${externalContactsPanel(s.data)}${externalControlPanel(s.data)}<section class="card"><h3>01 · Разрешённые рабочие чаты</h3><form class="memory-form" data-tg-form="chat"><label>Chat ID рабочей группы<input name="chatId" required></label><label><input type="checkbox" name="notice">Сотрудники уведомлены</label><label><input type="checkbox" name="enabled">Мониторинг разрешён</label><button ${disabled}>Сохранить группу</button></form><p>${s.data.chats.map(c=>escapeHtml(c.chat_id)+" · "+(c.enabled?"Включён":"Выключен")).join(" / ")}</p></section><section class="card"><h3>02 · Маршрутизация поручений</h3><form class="memory-form" data-tg-form="route">${telegramRouteFields(s.data)}<select name="department"><option value="kitchen">Кухня</option><option value="service">Зал</option><option value="engineering">Техническая служба</option><option value="safety">Безопасность</option><option value="warehouse">Склад</option><option value="people">Персонал</option><option value="bar">Бар</option></select><button ${disabled}>Сохранить маршрут</button></form></section><section class="card"><h3>03 · На согласовании (${s.data.inbox.length})</h3>${s.data.inbox.map(i=>`<form data-tg-form="approve"><p>${escapeHtml(({kitchen:"Кухня",service:"Зал",engineering:"Техническая служба",safety:"Безопасность",warehouse:"Склад",people:"Персонал",bar:"Бар"})[i.department]||"Подразделение")} · ${escapeHtml(({normal:"Обычный",high:"Высокий",critical:"Критический",low:"Низкий",medium:"Средний"})[i.priority]||"Не указан")} · сообщение ${escapeHtml(i.message_id)}</p><input type="hidden" name="chatId" value="${escapeHtml(i.chat_id)}"><input type="hidden" name="messageId" value="${escapeHtml(i.message_id)}">${inboxConsent(i,s.data)}<input name="title" placeholder="Название поручения" required maxlength="200"><button ${disabled}>Подтвердить и создать задачу</button></form>`).join("")||"<p>Нет вопросов на согласовании.</p>"}</section>`:""}</section>`;}
document.addEventListener("click",e=>{if(e.target.closest("[data-tg-load]")){void loadStaff();void telegramAction();if(currentRole==="owner")void externalContactAction();}});
document.addEventListener("submit",e=>{const f=e.target.closest("[data-tg-form]");if(!f)return;e.preventDefault();const d=new FormData(f),b=Object.fromEntries(d);if(f.dataset.tgForm==="route"){
 if(!b.destination||!b.managerId)return;
 [b.boardId,b.chatId]=b.destination.split("|");delete b.destination;
 if(!confirm([f.elements.destination.selectedOptions[0].textContent,f.elements.department.selectedOptions[0].textContent,f.elements.managerId.selectedOptions[0].textContent,"Сохранить маршрут без отправки?"].join("\n")))return;
}if(f.dataset.tgForm==="approve"){b.send=d.has("send");if(b.send)b.revision=Number(b.revision);if(!b.objectId||!b.managerId||staff.epoch!==sessionEpoch||!staff.items.some(m=>m.actorId===b.managerId)){alert("Проверьте ресторан, доску и исполнителя.");return;}if(!confirm([b.title,f.querySelectorAll("p")[1]?.textContent,b.dueDate+" · Москва",b.criterion,f.elements.priority.selectedOptions[0].textContent,b.send?"Создать и поставить в очередь этой группы?":"Создать без отправки?"].join("\n")))return;b.confirm=true;}if(f.dataset.tgForm==="chat"){b.notice=d.has("notice");b.enabled=d.has("enabled");}void telegramAction(f.dataset.tgForm,b);});
let connectState={epoch:-1,busy:false,data:null,error:""};
const connectLabels={unverified:"Не проверено",verified:"Проверка пройдена",error:"Ошибка",disabled:"Отключено",AUTH_DENIED:"Нет доступа",RATE_LIMIT:"Лимит запросов",UPSTREAM_UNAVAILABLE:"Сервис недоступен",PERMISSION_UNVERIFIED:"Права не подтверждены",VAULT_UNAVAILABLE:"Хранилище недоступно",INVALID_RESPONSE:"Некорректный ответ"};
let googleOAuthMessage="";
const googleProvider=p=>["gmail","google_drive","google_calendar"].includes(p);
const googleAccess={gmail:"Чтение метаданных Gmail без текста писем",google_drive:"Чтение метаданных файлов без содержимого",google_calendar:"Чтение календарей и событий"};
function googleConnectForm(provider,objectId=null){
 const data=connectState.data;
 return `<form data-google-oauth="${escapeHtml(provider)}"><label>Ресторан<select name="objectId" required>${(data?.objects||[]).filter(o=>!objectId||o.id===objectId).map(o=>`<option value="${escapeHtml(o.id)}">${escapeHtml(o.name)}</option>`).join("")}</select></label><p>${escapeHtml(googleAccess[provider])}. Используйте выделенный рабочий аккаунт ресторана.</p>${data?.googleContentModes?.[provider]?`<label><input type="checkbox" name="content"> Отдельно запрашиваю право чтения содержимого. Google выдаёт более широкий доступ; Dumich COO читает только согласованные рабочие источники.</label>`:""}<label><input type="checkbox" name="confirm" required> Разрешаю подключение этого аккаунта к выбранному ресторану</label><button ${connectState.busy?"disabled":""}>Продолжить с Google</button></form>`;
}
async function startGoogleOAuth(form){
 if(LOCAL_FIXTURE||connectState.busy)return;
 const d=new FormData(form);if(!d.has("confirm"))return;
 const epoch=sessionEpoch;connectState.busy=true;googleOAuthMessage="";render();
 try{
 const result=await apiRequest("/v1/integrations/connections/google/begin",{method:"POST",body:JSON.stringify({provider:form.dataset.googleOauth,objectId:d.get("objectId"),confirm:true,mode:d.has("content")?"content":"metadata"})});
 if(epoch!==sessionEpoch)return;
 const url=new URL(result.authorizationUrl);if(url.origin!=="https://accounts.google.com"||url.pathname!=="/o/oauth2/v2/auth")throw Error("Invalid authorization URL");
 location.assign(url.href);
 }catch{if(epoch===sessionEpoch){googleOAuthMessage="Google OAuth недоступен: проверьте конфигурацию и права администратора.";connectState.busy=false;render();}}
}
async function finishGoogleOAuth(cb){
 const epoch=sessionEpoch;activePath="/integrations";history.replaceState({},"",appUrl("/integrations"));
 if(cb.denied||!cb.code||!cb.state){googleOAuthMessage="Подключение Google отменено.";render();return;}
 try{await apiRequest("/v1/integrations/connections/google/finish",{method:"POST",body:JSON.stringify({state:cb.state,code:cb.code})});if(epoch===sessionEpoch)googleOAuthMessage="Google: разрешения подтверждены, подключение сохранено.";}
 catch{if(epoch===sessionEpoch)googleOAuthMessage="Не удалось завершить Google OAuth. Начните подключение заново; проверьте согласие и выбранный рабочий аккаунт.";}
 finally{if(epoch===sessionEpoch){connectState={epoch:-1,busy:false,data:null,error:""};render();}}
}
document.addEventListener("submit",e=>{if(e.target.dataset.googleOauth){e.preventDefault();void startGoogleOAuth(e.target);}});
function connectPanel(){
 if(LOCAL_FIXTURE&&!connectState.data)return advancedIntegrations();
 const s=connectState.epoch===sessionEpoch?connectState:{data:null,busy:false,error:""};
 const d=s.data, disabled=s.busy?"disabled":"";
 const field=(name,value="",type="text",required=true)=>`<label>${escapeHtml(({label:"Название подключения",appId:"Номер приложения",clientSecret:"Секрет приложения",apiKey:"Ключ доступа",purchasesToken:"Ключ доступа к продажам",botToken:"Ключ бота",token:"Ключ доступа"})[name]||"Реквизит подключения")}<input name="${escapeHtml(name)}" type="${type}" value="${escapeHtml(value)}" maxlength="${type==="password"?4096:200}" ${type==="password"?'autocomplete="new-password" spellcheck="false"':""} ${required?"required":""} ${disabled}></label>`;
 const form=(provider,c=null)=>{
 const spec=d.catalog[provider],configured=c?.configured===true;
 if(provider==="premium_bonus")return `<p>Ожидаем разрешение поставщика на прямое подключение. Ввод ключей временно закрыт. <a href="${appUrl("/guests")}" data-route="/guests">Импорт обезличенной выгрузки</a>.</p>`;
 if(googleProvider(provider))return googleConnectForm(provider,c?.object_id||s.object||null);
 return `<form class="memory-form" data-connect-save="${escapeHtml(provider)}" data-id="${escapeHtml(c?.connection_id||"")}" data-revision="${c?.revision||0}">
 <label>Ресторан<select name="objectId" ${c?"disabled":""} required>${d.objects.filter(o=>!s.object||o.id===s.object).map(o=>`<option value="${escapeHtml(o.id)}" ${c?.object_id===o.id?"selected":""}>${escapeHtml(o.name)}</option>`).join("")}</select></label>
 ${provider==="telegram"?`<label>Название рабочего чата<input name="label" required maxlength="120" value="${escapeHtml(c?.label||"")}" placeholder="Введите название чата" ${disabled}></label><p>Выберите существующий ресторан организации. Укажите название и ID рабочей группы. Проверка подключения подтверждает членство бота, но не получение сообщений.</p>`:field("label",c?.label||hubNames[provider]||provider)}
 ${provider==="iiko"?"":` <label>${escapeHtml(provider==="telegram"?"Chat ID рабочей группы":provider==="remarked"?"Номер торговой точки":"Номер организации в учётной системе")}<input name="externalId" required maxlength="200" value="${escapeHtml(c?.external_id||"")}" ${disabled}></label>`}
 ${provider==="remarked"?`<p>Укажите ID точки ReMarked. Если доступ к точке отклонён, проверка покажет ID из доступных недавних чеков. Подтвердите соответствие ресторану перед сохранением.</p>${Array.isArray(c?.health?.observedPointIds)&&c.health.observedPointIds.length?`<p>Обнаруженные ID (не полный список): ${escapeHtml(c.health.observedPointIds.join(", "))}</p>${c.health.observedPointIds.map(id=>`<button type="button" data-remarked-point="${escapeHtml(id)}">Использовать точку ${escapeHtml(id)}</button>`).join("")}`:""}`:""}
 ${provider==="iiko"?`<label>Валюта<input name="currency" maxlength="3" required value="${escapeHtml(c?.settings?.currency||"RUB")}"></label><label>НДС<select name="taxBasis"><option value="gross" ${c?.settings?.taxBasis==="gross"?"selected":""}>С НДС</option><option value="net" ${c?.settings?.taxBasis==="net"?"selected":""}>Без НДС</option></select></label>`:""}
 <p>${configured?"Оставьте все поля секретов пустыми для сохранения текущего ключа; для замены заполните все поля.":"Введите реквизиты, полученные у провайдера."}</p>
 ${spec.fields.map(n=>field(n,"","password",!configured)).join("")}
 ${provider==="iiko"?`<button type="button" data-iiko-discover>Проверить ключи и получить организации</button><p role="status"></p><label>Организация iiko<select name="externalId" required>${c?`<option value="${escapeHtml(c.external_id)}">Сохранённая организация</option>`:'<option value="">Получите список организаций</option>'}</select></label><small>После сохранения проверьте доступ к отчёту SALES за закрытый день. Отдельно сверьте сумму с iikoOffice.</small>`:""}
 <label><input type="checkbox" name="confirmMapping" required> Подтверждаю соответствие номера в сторонней системе выбранному ресторану</label>
 <button ${disabled}>Сохранить настройки</button></form>`;
 };
 const btn=(c,action,label)=>`<button type="button" data-connect-action="${action}" data-id="${escapeHtml(c.connection_id)}" data-revision="${c.revision}" ${disabled}>${label}</button>`;
 const cards=d?d.connections.filter(c=>c.connection_id===s.open).map(c=>`<section class="card memory-card"><h3>${escapeHtml(c.label)}</h3><p>${escapeHtml(d.objects.find(o=>o.id===c.object_id)?.name||"Неактивный объект")} · ${escapeHtml(hubNames[c.provider]||c.provider)} · ${escapeHtml(connectLabels[c.state]||c.state)} · ${c.enabled?"Включено":"Выключено"}</p>${c.facts?.telegram?`<p>Вебхук · ${c.facts.telegram.registered?"зарегистрирован":"проверьте привязку"}</p><p>Дополнительные группы по объектам · ${c.facts.telegram.groups.map(g=>escapeHtml(g)).join(", ")||"нет"}</p>${telegramActivityRows(c.facts.telegram)}`:""}${c.facts?.coverage?`<p>Архив с 2024 года · обработано ${Number(c.facts.coverage.archive)} из ${Number(c.facts.coverage.expected)} календарных дней. Пустой ответ не подтверждает наличие продаж.</p>`:""}${googleProvider(c.provider)?`<p>Отзыв разрешений Google: <a href="https://myaccount.google.com/connections" target="_blank" rel="noopener noreferrer">Настройки аккаунта Google</a>. Отключение в DUMICH удаляет локальный токен.</p>`:""}
 ${c.provider==="remarked"&&c.health?.mapping==="point_access_denied"?`<p>Токен принят, но доступ к указанной точке отклонён. ${Array.isArray(c.health.observedPointIds)&&c.health.observedPointIds.length?"Обнаруженные ID: "+escapeHtml(c.health.observedPointIds.join(", ")):"В недавней выборке точки не обнаружены."} Список не полный; подтвердите ID у ReMarked.</p>`:""}
 <p>Проверено: ${escapeHtml(c.checked_at?new Date(c.checked_at).toLocaleString("ru-RU"):"—")}</p><p>Состояние: ${escapeHtml(connectLabels[c.state]||"Не проверено")}</p>
 ${d.objects.some(o=>o.id===c.object_id)?`<details><summary>Изменить настройки / заменить ключ</summary>${form(c.provider,c)}</details>${c.configured?btn(c,googleProvider(c.provider)?"google/check":c.enabled&&c.state==="verified"&&["iiko","remarked","telegram"].includes(c.provider)?"probe":"check","Проверить доступ")+ (c.enabled?btn(c,"pause","Приостановить"):c.state==="verified"&&c.provider!=="premium_bonus"?btn(c,"resume","Включить"):"")+btn(c,"disconnect","Отключить и удалить ключ"):""}
 ${c.provider==="telegram"&&c.enabled&&c.state==="verified"?`${c.facts?.telegram?.registered?`<p>Приём настроен для сообщений. Нажмите «Проверить доступ», чтобы узнать, разрешены ли кнопки поручений. Если кнопки не разрешены, обновите регистрацию вебхука.</p>${btn(c,"telegram/activate","Повторно активировать вебхук Telegram")}`:`<p>Перед активацией разрешите мониторинг группы в настройках агента и подтвердите уведомление сотрудников.</p>${btn(c,"telegram/activate","Включить получение сообщений Telegram")}`}${telegramGroupForm(c,d)}`:""}${["iiko","remarked"].includes(c.provider)&&c.enabled&&c.state==="verified"?`<form data-connect-schedule data-id="${escapeHtml(c.connection_id)}" data-revision="${c.revision}"><label>Интервал, минут<input type="number" min="60" max="10080" name="intervalMinutes" value="${c.schedule?.interval_minutes||1440}" required></label><label><input type="checkbox" name="enabled" ${c.schedule?.enabled?"checked":""}> Автоматически загружать предыдущий закрытый день</label><button ${disabled}>Сохранить расписание</button><p>Следующий запуск: ${escapeHtml(c.schedule?.enabled&&c.schedule.next_at?new Date(c.schedule.next_at).toLocaleString("ru-RU"):"не назначен")} · Ошибок подряд: ${c.schedule?.failures||0}</p></form>`:""}`:"<p>Объект неактивен: операции заблокированы.</p>"+(c.configured?btn(c,"disconnect","Удалить ключ"):"")}</section>`).join(""):"";
 return renderConnections(s,d,form,cards);
}
function connectionStatus(c,now=Date.now()){
 const f=c.facts,last=[f?.syncAt,f?.telegram?.sentAt,f?.telegram?.lastIncomingAt,f?.telegram?.lastIssueAt].filter(Boolean).sort((a,b)=>Date.parse(b)-Date.parse(a))[0];
 const status=(text,color="muted",hint="")=>({text,color,hint,last});
 if(c.state==="error"||f?.lastEvent?.outcome==="error"&&(!last||Date.parse(f.lastEvent.at)>=Date.parse(last)))return status("Требует внимания","bad","Последняя операция завершилась ошибкой. Откройте историю.");
 if(c.configured===false)return status("Не подключено");
 if(c.configured!==true)return status("Не удалось проверить","warn");
 if(c.state!=="verified")return status("Ключ сохранён · требуется проверка","warn");
 if(!c.enabled)return status("Приостановлено");
 if(!f)return status("Не удалось проверить","warn","Повторите загрузку состояния.");
 if(f.syncing)return status("Синхронизация","warn");
 if(c.schedule?.failures>0||["failed","uncertain"].includes(f.telegram?.delivery))return status("Требует внимания","bad","Проверьте журнал. Не повторяйте неподтверждённую отправку.");
 if(c.provider==="telegram"&&!f.telegram?.registered)return status("Требует внимания","warn","Проверьте регистрацию вебхука.");
 if(c.provider==="telegram"&&!last)return status("Вебхук зарегистрирован","muted","После регистрации обмен ещё не подтверждён.");
 if(!last)return status("Доступ подтверждён · данных ещё нет","warn");
 const age=now-Date.parse(last),deadline=Number(c.schedule?.interval_minutes)*60000;
 if(f.coverage?.recent<30||!Number.isFinite(age)||age<0||age>Math.max(86400000,(deadline||0)*2)||
    c.schedule?.enabled&&Date.parse(c.schedule.next_at)<now-1800000||
    ["iiko","remarked"].includes(c.provider)&&!c.schedule?.enabled)
  return status("Требует внимания","warn","Проверьте актуальность данных, покрытие и расписание.");
 if(c.provider==="remarked"&&f.coverage?.recent===30&&f.coverage.archive<f.coverage.expected)return status("Последние 30 дней загружены","good","За более ранние даты есть пробелы.");
 if(c.provider==="iiko"&&!c.health?.dataVerified)return status("Требует внимания","warn","Нужна сверка OLAP.");
 if(c.provider==="telegram"&&(!f.telegram.lastIncomingAt||!f.telegram.sentAt))return status("Требует внимания","warn","Двусторонний обмен ещё не подтверждён.");
 return status("Работает","good");
}
const connectDate=v=>v&&Number.isFinite(Date.parse(v))?new Date(v).toLocaleString("ru-RU",{dateStyle:"short",timeStyle:"short",timeZone:"Europe/Moscow"}):"нет подтверждения";
function telegramActivityRows(t){
 if(!Array.isArray(t?.groupActivity))return "<p>Статистика входящих сообщений пока недоступна.</p>";
 if(!t.groupActivity.length)return "<p>Нет активных разрешённых групп.</p>";
 return t.groupActivity.map(g=>`<div class="connection-row"><div><b>${escapeHtml(g.objectName||"Рабочая группа")} · …${escapeHtml(g.chatSuffix||"")}</b>${g.primary?"<small>Основная группа</small>":""}</div><div><small>Последнее входящее · ${connectDate(g.lastIncomingAt)} МСК</small><small>Последняя проблема · ${connectDate(g.lastIssueAt)} МСК</small></div></div>`).join("");
}
// Semantic service glyphs: local SVG only.
const SERVICE_ICONS = Object.freeze({telegram:"send",google_calendar:"calendar",gmail:"mail",google_drive:"folder",iiko:"receipt",remarked:"heart",premium_bonus:"heart",chatgpt:"messages",bitrix24:"clipboard",r_keeper:"receipt",quick_resto:"receipt",poster:"receipt",kaiten:"check",clickup:"check","1c":"wallet",travelline:"building",bnovo:"building",opera:"building"});
const serviceIcon = provider => icon(Object.hasOwn(SERVICE_ICONS,provider)?SERVICE_ICONS[provider]:"plug","service-icon");
function connectionSummary(c,d){
 const status=connectionStatus(c),f=c.facts,t=f?.telegram,h=f?.coverage;
 const object=d.objects.find(o=>o.id===c.object_id);
 return `<article class="connection-row" data-connection-row>
 <div><h3 class="service-title">${serviceIcon(c.provider)}<span>${escapeHtml(hubNames[c.provider]||c.provider)}</span></h3><span>${escapeHtml(object?.name||"Объект недоступен")}</span>
 <small>Ключ · ${c.configured===true?"сохранён":c.configured===false?"не сохранён":"нет сведений"}</small></div>
 <div><b class="state-dot ${status.color}">${status.text}</b>${status.hint?`<small>${escapeHtml(status.hint)}</small>`:""}
 ${t?`<small>Последнее входящее · ${connectDate(t.lastIncomingAt)}</small><small>Последняя проблема · ${connectDate(t.lastIssueAt)}</small><small>Поручения · ${connectDate(t.sentAt)}</small>`:`<small>Обмен · ${connectDate(status.last)}</small>`}
 ${h?`<small>Последние 30 дней · ${Number(h.recent)} / 30</small><small>Архив с 01.01.2024 · ${Number(h.archive)} из ${Number(h.expected)} дней${h.archive<h.expected?" · неполный":""}</small>`:""}
 ${c.schedule?.enabled?`<small>Далее · ${connectDate(c.schedule.next_at)} МСК</small>`:""}</div>
 <button data-conn-open="${escapeHtml(c.connection_id)}">Открыть</button></article>`;
}
function centerPicker(s,d){
 const options=(xs,v)=>xs.map(o=>`<option value="${escapeHtml(o.id)}" ${o.id===v?"selected":""}>${escapeHtml(o.name)}</option>`).join("");
 const companies=s.registry?.companies||[],objects=d.objects.filter(o=>!s.company||s.registry?.objects?.some(v=>v.id===o.id&&v.companyId===s.company));
 return `<div class="center-filters">${companies.length?`<select aria-label="Компания" data-center-field="company"><option value="">Все компании</option>${options(companies,s.company)}</select>`:""}<select aria-label="Ресторан" data-center-field="object"><option value="">Все рестораны</option>${options(objects,s.object)}</select><button class="outline-button" data-connect-refresh ${s.busy?"disabled":""}>Обновить</button></div>`;
}
function connectHistory(s,d){
 const filters=s.filters||{},rows=s.history?.events||[];
 const select=(key,label,options)=>`<select aria-label="${label}" data-log-filter="${key}"><option value="">${label}</option>${Object.entries(options).map(([v,n])=>`<option value="${escapeHtml(v)}" ${filters[key]===v?"selected":""}>${escapeHtml(n)}</option>`).join("")}</select>`;
 return `<section class="card"><div class="center-filters">${select("provider","Все системы",Object.fromEntries(Object.keys(d.catalog).map(k=>[k,hubNames[k]||k])))}${select("object","Все рестораны",Object.fromEntries(d.objects.map(o=>[o.id,o.name])))}${select("days","Весь период",{1:"Сутки",7:"7 дней",30:"30 дней",90:"90 дней"})}${select("result","Все результаты",{success:"Успех",error:"Ошибка",cancelled:"Отменено"})}</div>
 ${s.logError?'<p role="alert">Не удалось проверить журнал. <button data-log-page="0">Повторить</button></p>':!s.history?"Загрузка…":rows.map(e=>{
 const c=d.connections.find(v=>v.connection_id===e.connection_id),o=d.objects.find(v=>v.id===c?.object_id);
 return `<div class="connection-row"><span>${escapeHtml(hubNames[c?.provider]||"Подключение")} · ${escapeHtml(o?.name||"—")}<small>${connectDate(e.occurred_at)} МСК</small></span><span>${escapeHtml(({save:"Настройки",check:"Проверка доступа",resume:"Включение",pause:"Пауза",disconnect:"Отключение",schedule:"Расписание",sync:"Обмен",telegram_webhook:"Регистрация бота"})[e.action]||"Операция")}</span><b>${e.outcome==="success"?"Успех":e.outcome==="error"?"Ошибка":"Отменено"} ${escapeHtml(e.error_code||"")}</b></div>`;
 }).join("")||"Нет событий по фильтру"}
 <div class="center-tabs"><button data-log-page="${s.page-1}" ${s.page>0&&s.history?"":"disabled"}>Назад</button><button data-log-page="${s.page+1}" ${s.history?.more?"":"disabled"}>Далее</button></div></section>`;
}
async function loadConnectionLog(page=0){
 const s=connectState,run=Symbol();s.logRun=run;s.logError=false;s.history=null;s.page=page;render();
 try{const data=await apiRequest("/v1/integrations/connections/history?"+new URLSearchParams({...s.filters,page}));
 if(run===s.logRun)s.history=data;}catch{if(run===s.logRun)s.logError=true;}
 if(connectState===s&&activePath==="/integrations"&&s.tab==="history")render();
}
function renderConnections(s,d,form,detail){
 const tab=s.tab||"mine";
 const tabs=`<div class="center-tabs">${Object.entries({mine:"Мои подключения",add:"Добавить интеграцию",history:"История",advanced:"Диагностика"}).map(([k,n])=>`<button data-center-tab="${k}" aria-pressed="${tab===k}">${n}</button>`).join("")}</div>`;
 if(s.error||!d)return tabs+`<section class="card" role="status">${s.error?'Не удалось проверить. '+escapeHtml(s.error)+' <button data-connect-refresh>Повторить</button>':"Загрузка подключений…"}</section>`;
 const all=d.connections.filter(c=>d.objects.some(o=>o.id===c.object_id)&&(!s.object||c.object_id===s.object)&&(!s.company||s.registry?.objects?.some(o=>o.id===c.object_id&&o.companyId===s.company)));
 const current=all.find(c=>c.connection_id===s.open);
 const header=tabs+`<p role="status">${escapeHtml(s.busy?"Обновление…":s.notice||googleOAuthMessage||"")}</p>`;
 if(tab==="history")return header+connectHistory(s,d);
 if(tab==="advanced")return header+advancedIntegrations();
 if(current)return header+`<button class="outline-button" data-center-tab="mine">← Мои подключения</button>${connectionSummary(current,d)}<p>${connectionStatus(current).hint}</p>${detail}`;
 const picker=centerPicker(s,d);
 if(tab==="mine")return header+picker+(all.map(c=>connectionSummary(c,d)).join("")||'<p class="card">Для выбранных объектов пока нет подключений.</p>');
 const catalog=[...new Set([...Object.keys(d.catalog),...(hubState.epoch===sessionEpoch?hubState.providers||[]:[]).map(p=>p.id)])];
 const selected=s.object||(!s.company&&d.objects.length===1?d.objects[0].id:"");
 return header+picker+`<section class="card memory-card">${!selected?"Выберите ресторан для настройки.":""}${catalog.map(k=>{
  const c=all.find(v=>v.provider===k&&v.object_id===selected),spec=d.catalog[k],requested=hubState.epoch===sessionEpoch&&hubState.providers?.some(p=>p.id===k&&p.requested);
  const supported=spec&&(spec.fields.length||googleProvider(k));
  return `<div class="connection-row"><b class="service-title">${serviceIcon(k)}<span>${escapeHtml(hubNames[k]||k)}</span></b>${c?`<button data-conn-open="${escapeHtml(c.connection_id)}">Открыть</button>`:supported?`<button data-center-create="${escapeHtml(k)}" ${!selected?"disabled":""}>${requested?"Настроить":"Подключить"}</button>`:k==="premium_bonus"?`<a data-route="/guests" href="${appUrl('/guests')}">Ожидается доступ поставщика · Импорт</a>`:`<span>Недоступно</span><button data-hub-provider="${escapeHtml(k)}" data-hub-enabled="${!requested}">${requested?"Отменить запрос":"Запросить подключение"}</button>`}</div>${!c&&selected&&supported&&s.create===k?form(k):""}`;
 }).join("")}</section>`;
}
document.addEventListener("change",e=>{
 const k=e.target.dataset.centerField,log=e.target.dataset.logFilter,s=connectState;
 if(k){s[k]=e.target.value;if(k==="company")s.object="";s.open=s.create="";render();}
 if(log){s.filters||={};if(e.target.value)s.filters[log]=e.target.value;else delete s.filters[log];void loadConnectionLog();}
 if(e.target.closest('[data-connect-save="iiko"]')&&["appId","clientSecret","apiKey"].includes(e.target.name)){
  const select=e.target.form.elements.externalId;select.replaceChildren(new Option("Получите список организаций",""));
 }
});
document.addEventListener("click",async e=>{
 const b=e.target.closest("button");if(!b)return;
 const s=connectState,x=b.dataset;
 if(x.logPage!==undefined){void loadConnectionLog(Number(x.logPage));return;}
 if(x.centerTab||x.connOpen||x.centerCreate){
  s.tab=x.centerTab||(x.connOpen?"mine":"add");s.open=x.connOpen||"";s.create=x.centerCreate||"";s.notice="";
  if(s.tab==="history"&&s.data){void loadConnectionLog();return;}
  render();return;
 }
 if(x.iikoDiscover!==undefined){
  const f=b.form,fields=["appId","clientSecret","apiKey"],credentials=Object.fromEntries(fields.map(k=>[k,f.elements[k].value.trim()]));
  const select=f.elements.externalId,msg=f.querySelector("[role=status]");
  if(fields.some(k=>!credentials[k])){msg.textContent="Заполните все три реквизита iiko.";return;}
  b.disabled=true;msg.textContent="Проверяем доступ…";
  try{
   const r=await apiRequest("/v1/integrations/connections/iiko/organizations",{method:"POST",body:JSON.stringify({credentials})});
   if(!f.isConnected||fields.some(k=>credentials[k]!==f.elements[k].value.trim()))return;
   select.replaceChildren(new Option("Выбрать организацию",""),...r.organizations.map(o=>new Option(o.name,o.id)));
   msg.textContent=r.organizations.length?"Доступ подтверждён. Выберите организацию и проверьте настройки НДС.":"Нет доступных организаций.";
  }catch(err){msg.textContent=err.status===429?"Лимит запросов. Повторите позже.":err.status===403?"Проверьте права приложения и ключ организации.":"Не удалось получить организации. Повторите позже.";}
  finally{b.disabled=false;}
 }
});

async function connectAction(path="",body=null){
 if(LOCAL_FIXTURE)return;
 const epoch=sessionEpoch;if(connectState.epoch!==epoch)connectState={epoch,busy:false,data:null,error:"",tab:["advanced","notify"].includes(location.hash.slice(1))?"advanced":"mine"};
 if(connectState.busy)return;connectState.busy=true;connectState.error="";connectState.notice="";
 if(activePath==="/integrations")render();
 try{
 const base="/v1/integrations/connections";
 const changed=body?await apiRequest(base+path,{method:"POST",body:JSON.stringify(body)}):null;
 if(epoch!==sessionEpoch)return;
 const [data,registry]=await Promise.all([apiRequest(base),apiRequest("/v1/organization").catch(()=>null)]);
 if(epoch!==sessionEpoch)return;
 if(!Array.isArray(data?.connections)||!Array.isArray(data.objects)||!data.catalog)throw Error();
 Object.assign(connectState,{data,registry});
 if(!registry)connectState.company="";
 if(body){
  const saved=data.connections.find(c=>c.connection_id===(changed?.connectionId||path.split("/")[1])||body.provider&&c.provider===body.provider&&c.object_id===body.objectId);
  connectState.tab="mine";connectState.open=saved?.connection_id;connectState.create="";
  connectState.notice=body.provider?"Настройки сохранены. Проверьте доступ.":saved?.state==="error"?"Проверка не пройдена. Ключ остаётся сохранённым.":"Состояние обновлено.";
  if(changed?.probe){
   const tg=changed.telegram,flag=v=>v==null?"неизвестно":v?"да":"нет";
   connectState.notice=tg?`Бот читает группу · ${flag(tg.readable)}. Вебхук · ${({matched:"наш адрес",other:"другой адрес",missing:"не задан"})[tg.route]}. Сообщения · ${flag(tg.messages)}. Кнопки · ${flag(tg.callbacks)}. В очереди · ${tg.pending??"неизвестно"}. Ошибки в истории · ${flag(tg.previousError)}.`:changed.verified?"Доступ подтверждён. Настройки и архив сохранены.":"Подтвердить доступ не удалось. Настройки сохранены.";
  }else if(body.provider&&(!saved||String(saved.external_id)!==String(body.externalId)))throw Error();
 }
 }catch(e){if(epoch===sessionEpoch){
 if(path.endsWith("/probe")&&connectState.data){connectState.notice="Проверка недоступна. Ключ и настройки не изменены.";return;}
 connectState.data=null;connectState.error=e.status===403?"Проверьте права доступа.":"Состояние неизвестно. Обновите список перед повтором.";}}
 finally{if(epoch===sessionEpoch){connectState.busy=false;if(["/integrations","/guests","/finance"].includes(activePath))render();}}
}
document.addEventListener("click",e=>{
 const point=e.target.closest("[data-remarked-point]");if(point){const f=point.closest("form");if(f){f.elements.externalId.value=point.dataset.remarkedPoint;f.elements.confirmMapping.checked=false;}return;}
 if(e.target.closest("[data-connect-refresh]"))void connectAction();
 const b=e.target.closest("[data-connect-action]");if(!b)return;
 if(b.dataset.connectAction==="disconnect"&&!confirm("Удалить сохранённые ключи? Отзыв доступа у провайдера выполняется отдельно (для Google — в настройках аккаунта)."))return;
 if(b.dataset.connectAction==="telegram/activate"){
 const registered=connectState.data?.connections.find(c=>c.connection_id===b.dataset.id)?.facts?.telegram?.registered===true;
 if(!confirm(registered?"Повторно активировать существующий вебхук Telegram? Токен и привязки групп сохранятся. Неподтверждённые черновики поручений потребуется создать заново. Вебхук другого сервиса не будет заменён.":"Подключить бота к DUMICH для мониторинга указанной рабочей группы? Убедитесь, что сотрудники уведомлены. Существующий webhook другого сервиса не будет заменён."))return;
 void connectAction("/"+b.dataset.id+"/telegram/activate",{revision:Number(b.dataset.revision),confirm:true});return;
 }
 const provider=connectState.data?.connections.find(c=>c.connection_id===b.dataset.id)?.provider;
 void connectAction("/"+b.dataset.id+"/"+b.dataset.connectAction,{revision:Number(b.dataset.revision),...(b.dataset.connectAction==="probe"?{provider}:{})});
});
document.addEventListener("submit",e=>{
 const f=e.target;if(f.dataset.connectSave){
 e.preventDefault();const p=f.dataset.connectSave,d=new FormData(f),spec=connectState.data?.catalog[p];if(!spec||!d.has("confirmMapping"))return;
 const credentials=Object.fromEntries(spec.fields.map(k=>[k,String(d.get(k)||"")]));
 spec.fields.forEach(k=>{f.elements[k].value="";});
 const existing=connectState.data.connections.find(c=>c.connection_id===f.dataset.id);
 if(existing?.configured&&Object.values(credentials).some(Boolean)&&!confirm("Заменить сохранённые реквизиты? Повторная проверка потребуется до включения."))return;
 const body={provider:p,objectId:existing?.object_id||d.get("objectId"),label:d.get("label"),externalId:d.get("externalId"),revision:Number(f.dataset.revision),settings:p==="iiko"?{currency:String(d.get("currency")).toUpperCase(),taxBasis:d.get("taxBasis")}:{},...(Object.values(credentials).some(Boolean)?{credentials}:{})};
 void connectAction(existing?"/"+existing.connection_id+"/save":"",body);
 }else if(f.matches("[data-connect-schedule]")){
 e.preventDefault();const d=new FormData(f);void connectAction("/"+f.dataset.id+"/schedule",{revision:Number(f.dataset.revision),enabled:d.has("enabled"),intervalMinutes:Number(d.get("intervalMinutes"))});
 }
});
let engineState={epoch:-1,data:null,error:"",busy:false};
async function loadEngineStatus(){
 if(LOCAL_FIXTURE||engineState.busy)return;
 const epoch=sessionEpoch;engineState={epoch,data:null,error:"",busy:true};const s=engineState;
 if(activePath==="/integrations")render();
 try{const data=await apiRequest("/v1/integrations/connections/engine/status");if(epoch===sessionEpoch)s.data=data;}
 catch{if(epoch===sessionEpoch)s.error="Автоматическое обновление данных пока недоступно.";}
 finally{if(epoch===sessionEpoch){s.busy=false;if(activePath==="/integrations")render();}}
}
function enginePanel(){
 const s=engineState.epoch===sessionEpoch?engineState:{data:null,error:"",busy:false};
 const labels={healthy:"Проверка пройдена",error:"Ошибка",unverified:"Права не подтверждены"};
 const at=v=>v?new Date(v).toLocaleString("ru-RU"):"—";
 return `<section class="card memory-card"><h2>Автоматическое обновление данных</h2><p>Состояние подключений организации. Фоновая диагностика не изменяет конфигурацию. Отсутствие наблюдения не подтверждает работоспособность.</p><button data-engine-status ${s.busy||LOCAL_FIXTURE?"disabled":""}>Обновить диагностику</button><p role="status">${escapeHtml(s.error)}</p>${s.data?s.data.connections.map(c=>`<article class="card"><h3>${escapeHtml(hubNames[c.provider]||c.provider)}</h3><p>Объект: ${escapeHtml(c.objectId)} · ${c.enabled?"Включено":"Выключено"} · ${escapeHtml(connectLabels[c.connectionState]||c.connectionState)}</p><p>Фоновая проверка: ${escapeHtml(labels[c.observation?.status]||"Нет наблюдений")} · ${escapeHtml(at(c.observation?.checked_at))} ${escapeHtml(c.observation?.error_code?connectLabels[c.observation.error_code]||"Ошибка проверки":"")}</p><p>Следующая проверка: ${escapeHtml(at(c.observation?.next_at))} · Последняя синхронизация: ${escapeHtml(at(c.lastSync?.at))} ${escapeHtml(c.lastSync?.outcome?ruStatus(c.lastSync.outcome):"")} ${escapeHtml(c.lastSync?.errorCode?connectLabels[c.lastSync.errorCode]||"Ошибка обновления":"")}</p><p>Расписание: ${c.schedule?.enabled?"Включено":"Нет"} · Следующий запуск: ${escapeHtml(at(c.schedule?.nextAt))}</p></article>`).join("")||"<p>Нет подключений</p>":""}</section>`;
}
document.addEventListener("click",e=>{if(e.target.closest("[data-engine-status]"))void loadEngineStatus();});
function advancedIntegrations(){
 return `<section class="card"><details data-persist-panel="telegram-agent"><summary>Telegram — рабочий агент</summary>${telegramPanel()}</details><details data-persist-panel="telegram-notifications"><summary>Уведомления</summary>${notificationPanel()}</details><details><summary>Фоновая диагностика</summary>${enginePanel()}</details></section><section class="card memory-card"><h2>Работоспособность платформы</h2><button data-core-check ${LOCAL_FIXTURE||integrationBusy?"disabled":""}>Проверить работу платформы</button><pre role="status">${escapeHtml(integrationStatus?integrationStatus.core==="available"?"Платформа доступна. Права подтверждены.":"Проверка не пройдена. Повторите позже.":"Не проверено")}</pre></section>`;
}
function integrationsPage(){
 return `<main class="workspace connection-center">${pageTitle("Центр интеграций")}${connectPanel()}</main>`;
}
document.addEventListener("click",e=>{if(e.target.closest("[data-hub-refresh]"))void loadHub();const b=e.target.closest("[data-hub-provider]");if(b)void loadHub({provider:b.dataset.hubProvider,enabled:b.dataset.hubEnabled==="true"});});
async function checkCore(){
 if(LOCAL_FIXTURE||integrationBusy||!currentUser||!currentOrganization)return;
 const epoch=sessionEpoch;integrationBusy=true;integrationStatus=null;render();
 try{
 const me=await apiRequest("/v1/me");
 if(epoch!==sessionEpoch)return;
 if(me.status!=="ok"||me.user?.id!==currentUser.id||me.organization?.id!==currentOrganization.id||me.membership?.status!=="active")throw Error("Workspace identity mismatch");
 const health=await apiRequest("/v1/health");
 if(epoch!==sessionEpoch)return;
 if(health.status!=="ok"||health.core!=="available")throw Error("Core unavailable");
 integrationStatus={core:"available",membership:"active",checkedAt:health.checkedAt??null};
 }catch(e){if(epoch===sessionEpoch)integrationStatus={core:"unverified",error:e.message};}
 finally{if(epoch===sessionEpoch){integrationBusy=false;if(activePath==="/integrations")render();}}
}
function placeholderPage(){return `<main class="workspace">${pageTitle("Страница не найдена")}<section class="card"><p>Проверьте адрес или вернитесь в рабочий центр.</p><a class="outline-button" href="${appUrl("/home")}" data-route="/home">На главную</a></section></main>`;}
function mobileNav() {
 const items = MOBILE.map(id => {
   if (id === "more") return `<button class="mobile-nav-item ${moreOpen||!MOBILE.some(i=>NAV.find(n=>n.id===i)?.path===activePath) ? "is-active" : ""}" data-action="more" aria-expanded="${moreOpen}" aria-controls="more-drawer">${icon("menu")}<span>Ещё</span></button>`;
   const item = NAV.find(n => n.id === id);
   return `<a class="mobile-nav-item ${activePath === item.path ? "is-active" : ""}" href="${appUrl(item.path)}" data-route="${item.path}" aria-current="${activePath===item.path?"page":"false"}">${icon(item.icon)}<span>${MOBILE_LABELS[item.id]||item.label}</span></a>`;
 }).join("");
 return `<nav class="mobile-nav" aria-label="Мобильная навигация">${items}</nav><div class="more-drawer" id="more-drawer" ${moreOpen ? "" : "hidden"}><div class="drawer-head"><b>Все разделы</b><button data-action="more-close" aria-label="Закрыть">×</button></div>${MORE_GROUPS.map(([label,rows])=>`<div class="nav-group-label">${label}</div>${rows.filter(([id])=>navVisible(id)).map(([id,title,section])=>{
 const item=NAV.find(n=>n.id===id);
 return `<a class="nav-link nav-link--mobile ${activePath===item.path?"is-active":""}" aria-current="${activePath===item.path?"page":"false"}" data-route="${item.path}" data-section="${section||''}" href="${appUrl(item.path)}${section?'#'+section:''}">${icon(item.icon)}<span>${title}</span></a>`;
 }).join("")}`).join("")}</div>`;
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
let guestAnalytics=null,guestError="";
let remarkedReport={epoch:-1,report:null,error:"",busy:false};
let historicalGuestState={epoch:-1,busy:false,report:null,error:""};
function historicalGuestPanel(){
 const s=historicalGuestState.epoch===sessionEpoch?historicalGuestState:{busy:false,report:null,error:""},r=s.report;
 const fmt=v=>v==null?"—":escapeHtml(typeof v==="number"?v.toLocaleString("ru-RU",{maximumFractionDigits:2}):String(v));
 return `<section class="card memory-card"><h2>Историческая аналитика ReMarked</h2><p>По данным ReMarked. Возвраты, отмены и валюта требуют сверки с отчётом по точке. Финансовый источник — iiko.</p>
 <form data-historical-guest><button type="button" data-historical-objects ${s.busy||LOCAL_FIXTURE?"disabled":""}>Загрузить рестораны</button><label>Ресторан<select name="objectId" required><option value="">Выберите ресторан</option>${(s.objects||[]).map(o=>`<option value="${escapeHtml(o.id)}" ${s.objectId===o.id?"selected":""}>${escapeHtml(o.name)}</option>`).join("")}</select></label><label>Начало<input name="start" type="date" required value="${escapeHtml(s.start||"")}"></label><label>Конец<input name="end" type="date" required value="${escapeHtml(s.end||"")}"></label><button ${s.busy||LOCAL_FIXTURE?"disabled":""}>Историческая аналитика</button></form>
 <p role="status">${escapeHtml(s.error||"")}</p>${r?`<p>${escapeHtml(s.objects?.find(o=>o.id===s.objectId)?.name||"Ресторан")} · ${fmt(r.period.start)} — ${fmt(r.period.end)}</p><p>Покрытие: ${fmt(r.coverage?.coveredDays)} / ${fmt(r.coverage?.expectedDays)} дней. ${r.coverage?.complete?"Период загружен":"История неполная"}</p><dl>${[["Чеки продаж",r.salesReceipts],["Чеки с гостем",r.identifiedReceipts],["Дни визитов по гостям",r.identifiedVisitDays],["Среднее число чеков на гостя",r.rfm?.averageReceipts],["Идентифицированные гости",r.identifiedGuests],["Идентификация, %",r.identificationRate],["Средняя давность, дней",r.rfm?.averageRecencyDays],["Средняя частота, дней визитов",r.rfm?.averageVisitDays],["Выручка за период на идентифицированного гостя",r.ltv?.averageRevenue],["Повторные гости, %",r.retention?.repeatRate]].map(([k,v])=>`<dt>${escapeHtml(k)}</dt><dd>${fmt(v)}</dd>`).join("")}</dl><h3>RFM</h3><p>Методика 1. Визит — отдельная календарная дата гостя. Недавние — за последние 14 дней включительно, частые — от двух дат. Высокие расходы начинаются с нижней медианы сумм за период. Повтор — доля гостей с двумя и более датами среди идентифицированных гостей.</p><dl>${Object.entries(r.rfm?.segments||{}).map(([k,v])=>`<dt>${escapeHtml(({recentFrequentHigh:"Недавние частые, высокие расходы",recentFrequentOther:"Недавние частые",recentSingle:"Недавние однократные",older:"Давние"})[k]||k)}</dt><dd>${fmt(v)}</dd>`).join("")}</dl><h3>Когорты · возврат за 30 дней</h3><p>От первой покупки в выборке, при полной истории следующих 30 дней. Пропуски исключают окно из оценки.</p><ul>${(r.retention?.cohorts||[]).map(c=>`<li>${fmt(c.cohort)}: ${c.retention30==null?"недостаточно данных":fmt(c.retention30)+"%"} (доступно для оценки: ${fmt(c.eligible30)})</li>`).join("")}</ul><h3>Рекомендации</h3><ul>${(r.recommendations||[]).map(x=>`<li>${escapeHtml(({HISTORY_GAPS:"Восстановить пропуски истории",SMALL_SAMPLE:"Увеличить выборку идентифицированных гостей",SECOND_VISIT:"Для гостей с одной датой визита проверить предложение второго визита. Сравнить долю возвратов через 30 дней с контрольной группой без предложения."})[x.code]||x.action)}</li>`).join("")}</ul>`:""}</section>`;
}
document.addEventListener("submit",async e=>{
 if(!e.target.matches("[data-historical-guest]"))return;
 e.preventDefault();if(LOCAL_FIXTURE||historicalGuestState.busy&&historicalGuestState.epoch===sessionEpoch)return;
 const epoch=sessionEpoch,d=Object.fromEntries(new FormData(e.target));historicalGuestState={epoch,...d,objects:historicalGuestState.objects||[],busy:true,report:null,error:""};render();
 try{const data=await apiRequest("/v1/integrations/connections/remarked/analytics",{method:"POST",body:JSON.stringify(d)});if(epoch===sessionEpoch)historicalGuestState.report=data.report;}
 catch{if(epoch===sessionEpoch)historicalGuestState.error="История недоступна или доступ не подтверждён.";}
 finally{if(epoch===sessionEpoch){historicalGuestState.busy=false;if(activePath==="/guests")render();}}
});
document.addEventListener("click",async e=>{
 if(!e.target.closest("[data-historical-objects]")||LOCAL_FIXTURE)return;
 const epoch=sessionEpoch;historicalGuestState={epoch,busy:true,objects:[],report:null,error:""};render();
 try{const d=await apiRequest("/v1/integrations/connections");if(epoch===sessionEpoch)historicalGuestState.objects=(d.objects||[]).filter(o=>o.active!==false&&(d.connections||[]).some(c=>c.object_id===o.id&&c.provider==="remarked"&&c.enabled&&c.state==="verified"));}
 catch{if(epoch===sessionEpoch)historicalGuestState.error="Не удалось загрузить рестораны.";}
 finally{if(epoch===sessionEpoch){historicalGuestState.busy=false;if(activePath==="/guests")render();}}
});
function remarkedLivePanel(){
 const s=remarkedReport.epoch===sessionEpoch?remarkedReport:{report:null,error:"",busy:false};const r=s.report;
 return `<section class="card memory-card"><h2>ReMarked — маркетинг и лояльность</h2><p>Маркетинговая аналитика по доступным чекам ReMarked. Полнота продаж не подтверждена; общая выручка ресторана определяется по iiko. Исторический режим сохраняет только псевдонимы идентификаторов; имена и телефоны не сохраняются.</p>
 <form data-remarked-report>${businessConnectionSelect("remarked",s.connectionId)}<label>Начало периода<input name="start" type="date" required></label><label>Конец периода<input name="end" type="date" required></label><p>Выберите любой период до 365 дней включительно. Длинные периоды могут загружаться дольше.</p><button ${s.busy||LOCAL_FIXTURE?"disabled":""}>Загрузить аналитику за период</button><button type="button" data-remarked-latest ${s.busy||LOCAL_FIXTURE?"disabled":""}>Последняя синхронизация</button></form>
 <p role="status">${escapeHtml(s.error)}</p>${r?`<p>${escapeHtml(r.period.start)} — ${escapeHtml(r.period.end)} · ${r.mapping==="point_matched"?"Точка подтверждена":"Недостаточно данных для сверки точки"}</p><dl>${[["Средний чек",r.marketing?.intelligence?.averageCheck??null],["Идентификация чеков, %",r.marketing?.intelligence?.identificationRate??null],["Доля идентифицированных продаж, %",r.marketing?.intelligence?.identifiedRevenueShare??null],["Чеки продаж",r.salesReceipts],["Продажи в выборке ReMarked",r.salesAmount],["Продажи идентифицированным гостям",r.identifiedGuestSalesAmount??null],["Продажи без идентификатора гостя",r.anonymousSalesAmount??null],["Гости с идентификатором",r.identifiedGuests],["Повторные гости",r.method?r.repeatGuests:null],["Повторные, %",r.method?r.repeatRate:null],["Наблюдаемая выручка на гостя",r.marketing?.observedRevenuePerGuest??null],["Чеков на гостя",r.marketing?.averageReceiptsPerGuest??null],["Дней с последнего чека (среднее)",r.marketing?.averageRecencyDays??null],["Гости с одной датой визита",r.marketing?.segments?.oneVisit??null],["Повторные, последний чек до 14 дней",r.marketing?.segments?.repeatRecent??null],["Повторные, последний чек более 14 дней",r.marketing?.segments?.repeatOlder??null],["Анонимные чеки",r.anonymousReceipts],["Исключённые типы заказов",r.excludedOtherOrderTypes]].map(([k,v])=>`<dt>${k}</dt><dd>${v==null?"Нет данных":escapeHtml(Number(v).toLocaleString("ru-RU",{maximumFractionDigits:2}))}</dd>`).join("")}</dl>${r.marketing?.intelligence?`<h3>Динамика продаж по дням</h3>${r.marketing.intelligence.sampleWarning?"<p>Малая выборка идентифицированных гостей: выводы предварительные.</p>":""}<dl>${r.marketing.intelligence.daily.map(d=>`<dt>${escapeHtml(d.date)} · ${escapeHtml(String(d.receipts))} чеков</dt><dd>${escapeHtml(Number(d.salesAmount).toLocaleString("ru-RU"))} ₽</dd>`).join("")}</dl><h3>Сегменты по частоте и давности чеков</h3><dl>${[["Недавние повторные","recentRepeat"],["Давние повторные","olderRepeat"],["Недавние одиночные","recentSingle"],["Давние одиночные","olderSingle"]].map(([label,key])=>`<dt>${label}</dt><dd>${escapeHtml(String(r.marketing.intelligence.recencyFrequency.segments[key]))}</dd>`).join("")}</dl>`:""}<p>Для маркетинга: тестируйте предложение второго визита и возвратные кампании с контрольной группой. LTV за всю историю, вероятность оттока и ROI кампаний пока не определены. Идентификация гостя не означает списание бонусов. Полнота выборки и возвраты не подтверждены. Не суммировать с iiko; повторные гости рассчитаны только за выбранный период.</p>`:""}</section>`;
}
async function loadRemarkedReport(form,latest=false){
 if(LOCAL_FIXTURE||remarkedReport.busy)return;const epoch=sessionEpoch;const d=Object.fromEntries(new FormData(form));if(!d.connectionId)return;remarkedReport={epoch,connectionId:d.connectionId,report:null,error:"",busy:true};
 try{const data=await apiRequest("/v1/integrations/connections/"+encodeURIComponent(d.connectionId)+"/remarked/"+(latest?"latest":"report"),latest?{}:{method:"POST",body:JSON.stringify({start:d.start,end:d.end})});
 if(epoch===sessionEpoch){remarkedReport.report=latest?data.snapshot?.report??null:data.report;if(!remarkedReport.report)remarkedReport.error="Загруженных данных пока нет";else if(data.report?.historyQueued)remarkedReport.error="Запрос сохранения истории принят автономным обменом.";else if(data.report?.historyUnavailable)remarkedReport.error="Прямой отчёт получен, сохранение недоступно: проверьте расписание синхронизации.";}}
 catch{if(epoch===sessionEpoch)remarkedReport.error="Не удалось загрузить подтверждённые данные ReMarked.";}
 finally{if(epoch===sessionEpoch){remarkedReport.busy=false;if(activePath==="/guests")render();}}
}
document.addEventListener("submit",e=>{if(e.target.matches("[data-remarked-report]")){e.preventDefault();void loadRemarkedReport(e.target);}});
document.addEventListener("click",e=>{const b=e.target.closest("[data-remarked-latest]");if(b)void loadRemarkedReport(b.form,true);});
let premiumImport={epoch:-1,objects:[],result:null,error:"",busy:false};
async function refreshPremiumObjects(){
 if(LOCAL_FIXTURE||premiumImport.busy)return;
 const epoch=sessionEpoch;
 premiumImport={epoch,objects:[],result:null,error:"",busy:true};if(activePath==="/guests")render();
 try{
 const data=await apiRequest("/v1/integrations/connections");
 if(epoch===sessionEpoch)premiumImport.objects=Array.isArray(data.objects)?data.objects:[];
 }catch{if(epoch===sessionEpoch)premiumImport.error="Доступ к реестру ресторанов не подтверждён.";}
 finally{if(epoch===sessionEpoch){premiumImport.busy=false;if(activePath==="/guests")render();}}
}
function premiumImportPanel(){
 const s=premiumImport.epoch===sessionEpoch?premiumImport:{objects:[],result:null,error:"",busy:false},r=s.result;
 return `<section class="card memory-card"><h2>Premium Bonus · ручная выгрузка</h2>
 <p>Прямое подключение пока недоступно. Формат обмена DUMICH, не официальный формат Premium Bonus. Обработка только в браузере, без отправки исходных записей на сервер.</p>
 <button type="button" data-premium-objects ${s.busy||LOCAL_FIXTURE?"disabled":""}>Загрузить список ресторанов</button>
 ${s.objects.length?`<form data-premium-import><label>Ресторан<select name="objectId" required>${s.objects.map(o=>`<option value="${escapeHtml(o.id)}">${escapeHtml(o.name)} · ${escapeHtml(o.id)}</option>`).join("")}</select></label>
 <label>Номер точки Premium Bonus<input name="pointId" required maxlength="100"></label><label>Начало периода<input name="start" type="date" required></label><label>Конец периода<input name="end" type="date" required></label><label>Подготовленный файл с данными (.json)<input name="file" type="file" accept=".json" required></label><label><input name="confirm" type="checkbox" required> Подтверждаю соответствие точки ресторану и отсутствие персональных данных</label><button ${s.busy?"disabled":""}>Рассчитать показатели</button></form>`:""}
 <p role="status">${escapeHtml(s.error)}</p>${r?`<h3>Ресторан: ${escapeHtml(s.objects.find(o=>o.id===r.objectId)?.name||r.objectId)}</h3><p>Точка ${escapeHtml(r.pointId)} · ${escapeHtml(r.start)} — ${escapeHtml(r.end)} · ₽</p>
 <dl>${[["Чеки",r.visits],["Дни визитов по гостям",r.identifiedVisitDays],["Выручка",r.revenue],["Идентифицированные гости",r.identifiedGuests],["Повторные гости",r.repeatGuests],["Повторные, %",r.repeatRate],["Чеки без гостя",r.anonymousVisits],["Наблюдаемая выручка на гостя",r.observedRevenuePerGuest],["Удалённые дубли",r.duplicateRows]].map(([k,v])=>`<dt>${k}</dt><dd>${v==null?"Нет данных":escapeHtml(Number(v).toLocaleString("ru-RU",{maximumFractionDigits:2}))}</dd>`).join("")}</dl>
 <p>3+ визита: ${r.segments.frequent} · 2 визита: ${r.segments.twoVisits} · 1 визит: ${r.segments.oneVisit} · Последний визит более 90 дней назад: ${r.segments.atRisk} · Нет визитов за период: ${r.segments.inactiveInPeriod}</p><p>История с ${escapeHtml(r.historyStart)}. Это выручка за доступную историю, а не прогноз ценности гостя. Сопоставление подтверждено оператором, не провайдером. Не суммируется с ReMarked автоматически.</p><button type="button" data-premium-clear>Очистить результат</button>`:""}</section>`;
}
document.addEventListener("click",e=>{
 if(e.target.closest("[data-premium-objects]"))void refreshPremiumObjects();
 if(e.target.closest("[data-premium-clear]")){premiumImport.result=null;render();}
});
document.addEventListener("submit",async e=>{
 if(!e.target.matches("[data-premium-import]"))return;e.preventDefault();
 if(LOCAL_FIXTURE||premiumImport.busy)return;
 const epoch=sessionEpoch,s=premiumImport,d=new FormData(e.target),file=d.get("file");
 s.busy=true;s.result=null;s.error="";
 try{
 if(!d.has("confirm")||!file||file.size>4000000||!s.objects.some(o=>o.id===d.get("objectId")))throw Error("invalid");
 const payload=JSON.parse(await file.text());
 // Recheck active object against trusted organization-scoped endpoint.
 const current=await apiRequest("/v1/integrations/connections");
 if(epoch!==sessionEpoch||s!==premiumImport)return;
 if(!current.objects.some(o=>o.id===d.get("objectId")))throw Error("invalid");
 s.result=analyzePremiumBonusImport({payload,objectId:d.get("objectId"),pointId:d.get("pointId"),start:d.get("start"),end:d.get("end"),confirm:true});
 }catch{if(epoch===sessionEpoch&&s===premiumImport)s.error="Выгрузка отклонена: проверьте формат DUMICH, период, точку, активный ресторан и обезличивание.";}
 finally{if(epoch===sessionEpoch&&s===premiumImport){s.busy=false;if(activePath==="/guests")render();}}
});

let loyaltyTab="overview";
const loyaltyTabs=[["overview","Обзор"],["trend","Динамика"],["rfm","RFM-анализ"],["ltv","LTV"],["retention","Retention и когорты"],["campaigns","Маркетинговые кампании"],["sync","Синхронизация"]];
const loyaltyShift=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
const loyaltyYesterday=()=>loyaltyShift(new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Moscow"}),-1);
const loyaltyFormat=(v,unit="")=>v==null?"—":escapeHtml(Number(v).toLocaleString("ru-RU",{maximumFractionDigits:2})+unit);
function loyaltyState(){
 if(historicalGuestState.epoch!==sessionEpoch){
  const end=loyaltyYesterday();
  historicalGuestState={epoch:sessionEpoch,objectId:"",company:"",preset:"30",start:loyaltyShift(end,-29),end,compare:"previous",busy:false,report:null,error:""};
  loyaltyTab="overview";
 }
 return historicalGuestState;
}
function loyaltyOptions(){
 const data=connectState.epoch===sessionEpoch?connectState.data:null,registry=connectState.epoch===sessionEpoch?connectState.registry:null;
 const connections=(data?.connections||[]).filter(c=>c.provider==="remarked");
 return {data,companies:registry?.companies||[],objects:(data?.objects||[]).filter(o=>o.active!==false&&connections.some(c=>c.object_id===o.id)).map(o=>({...o,companyId:registry?.objects?.find(x=>x.id===o.id)?.companyId||o.companyId,connection:connections.find(c=>c.object_id===o.id)}))};
}
function loyaltyReadFilters(form){
 const s=loyaltyState(),d=Object.fromEntries(new FormData(form));
 for(const k of ["company","objectId","preset","start","end","compare"])if(k in d)s[k]=d[k];
}
function loyaltyMetrics(r){
 return [["Выручка ReMarked",r?.observedSalesAmount," ₽"],["Чеки",r?.salesReceipts,""],["Средний чек",r?.averageCheck??(r?.salesReceipts?r.observedSalesAmount/r.salesReceipts:null)," ₽"],["Идентифицированные гости",r?.identifiedGuests,""],["Повторные гости",r?.retention?.repeatGuests,""],["Доля повторных",r?.retention?.repeatRate,"%"],["Идентификация чеков",r?.identificationRate,"%"],["Выручка на гостя",r?.ltv?.averageRevenue," ₽"]];
}
function loyaltyChart(r){
 if(!r?.daily?.length)return '<p>Нет загруженных дней за выбранный период.</p>';
 const days=r.daily,step=Math.max(1,Math.ceil(days.length/60));
 const points=[];for(let i=0;i<days.length;i+=step){const window=days.slice(i,i+step);points.push({date:window[0].date,end:window.at(-1).date,value:window.reduce((v,d)=>v+d.salesAmount,0),count:window.length});}
 const max=Math.max(1,...points.map(d=>Math.abs(d.value)));
 return '<div class="loyalty-chart" role="group" aria-label="Выручка по загруженным дням">'+points.map(d=>'<button type="button" class="loyalty-bar" title="'+escapeHtml(d.date+" — "+d.end+": "+loyaltyFormat(d.value," ₽"))+'" aria-label="'+escapeHtml(d.date+": "+loyaltyFormat(d.value," ₽"))+'" data-loyalty-point="'+escapeHtml(d.date+" — "+d.end+": "+loyaltyFormat(d.value," ₽")+", дней: "+d.count)+'" style="--bar:'+Math.max(1,Math.abs(d.value)/max*100)+'%"><span></span></button>').join("")+'</div><p data-loyalty-chart-detail aria-live="polite">Выберите столбец для детализации.</p><details><summary>Детализация по дням</summary><div class="loyalty-scroll"><table><thead><tr><th>Дата</th><th>Чеки</th><th>Выручка</th></tr></thead><tbody>'+days.map(d=>'<tr><td>'+escapeHtml(d.date)+'</td><td>'+loyaltyFormat(d.receipts)+'</td><td>'+loyaltyFormat(d.salesAmount," ₽")+'</td></tr>').join("")+'</tbody></table></div></details>';
}
function loyaltyWorkspace(){
 const s=loyaltyState(),opts=loyaltyOptions();
 const objects=opts.objects.filter(o=>!s.company||o.companyId===s.company);
 const selected=objects.find(o=>o.id===s.objectId),c=selected?.connection,r=s.report,coverage=r?.coverage,comparison=s.comparison;
 const ready=!!c&&c.enabled&&c.state==="verified";
 const disabled=s.busy||LOCAL_FIXTURE?"disabled":"";
 const select=(pairs,value)=>pairs.map(([v,n])=>'<option value="'+escapeHtml(v)+'" '+(value===v?"selected":"")+'>'+escapeHtml(n)+'</option>').join("");
 const filters='<form data-loyalty-filter class="loyalty-filters"><label>Компания<select name="company">'+select([["","Все компании"],...opts.companies.map(x=>[x.id,x.name])],s.company)+'</select></label><label>Ресторан<select name="objectId" required>'+select([["","Выберите ресторан"],...objects.map(x=>[x.id,x.name])],s.objectId)+'</select></label><label>Период<select name="preset">'+select([["1","День"],["7","Неделя"],["30","Месяц (30 дней)"],["90","Квартал (90 дней)"],["365","Год (365 дней)"],["custom","Произвольный"]],s.preset)+'</select></label><label>Начало<input type="date" name="start" required value="'+escapeHtml(s.start)+'"></label><label>Конец<input type="date" name="end" required value="'+escapeHtml(s.end)+'"></label><label>Сравнение<select name="compare">'+select([["previous","Предыдущий равный период"],["none","Без сравнения"]],s.compare)+'</select></label><button '+disabled+'>Показать</button></form>';
 const empty='<p>Выберите ресторан и период, чтобы посмотреть сохранённую аналитику.</p>';
 const progress=s.progress||coverage;
 const coverageLine=progress?'<div class="loyalty-coverage"><strong>'+loyaltyFormat(progress.coveredDays)+' из '+loyaltyFormat(progress.expectedDays)+' дней</strong><progress value="'+Number(progress.coveredDays??0)+'" max="'+Math.max(1,Number(progress.expectedDays??1))+'"></progress><span>'+loyaltyFormat(progress.expectedDays?progress.coveredDays/progress.expectedDays*100:0,"%")+' · '+(progress.complete?"Период загружен":"История неполная")+'</span></div>':"";
 const labels={recentSingle:"Недавние однократные",recentRepeat:"Недавние повторные",recentFrequentHigh:"Недавние частые с высокой ценностью",olderSingle:"Давние однократные",olderRepeat:"Давние повторные",inactive30:"Без визитов 30 дней",inactive60:"Без визитов 60 дней",inactive90:"Без визитов 90 дней"};
 const actions={recentSingle:"Проверить предложение второго визита",recentRepeat:"Тестировать программу регулярных визитов",recentFrequentHigh:"Проверить персональное предложение",olderSingle:"Тестировать возврат после первого визита",olderRepeat:"Тестировать реактивацию",inactive30:"Проверить возвратную кампанию",inactive60:"Проверить реактивацию",inactive90:"Проверить реактивацию"};
 let body="";
 if(loyaltyTab==="overview"){
  const prev=comparison?loyaltyMetrics(comparison):[];
  body='<div class="loyalty-kpis">'+loyaltyMetrics(r).map(([label,v,u],i)=>{
    const prior=prev[i]?.[1],delta=coverage?.complete&&comparison?.coverage?.complete&&v!=null&&prior!=null?(u==="%"?v-prior:prior!==0?(v-prior)/Math.abs(prior)*100:null):null;
    return '<article class="card loyalty-kpi"><small>'+label+'</small><strong>'+loyaltyFormat(v,u)+'</strong><span>'+ (delta==null?"Сравнение: —":(delta>0?"+":"")+loyaltyFormat(delta,u==="%"?" п.п.":"%"))+'</span></article>';
   }).join("")+'</div><section class="card"><h2>Динамика выручки</h2>'+loyaltyChart(r)+'</section>';
 }else if(loyaltyTab==="trend")body='<section class="card"><h2>Динамика выручки</h2>'+loyaltyChart(r)+(comparison?'<h3>Сравниваемый период</h3>'+loyaltyChart(comparison):"")+'</section>';
 else if(loyaltyTab==="rfm")body='<section class="card"><h2>Гостевые сегменты</h2><p>Давность до 14 дней; частота — от двух разных дат. Сегменты пересекаются; отсутствие визита не доказывает отток.</p>'+(r?'<div class="loyalty-scroll"><table><thead><tr><th>Сегмент</th><th>Гости</th><th>Выручка</th><th>Действие</th></tr></thead><tbody>'+Object.entries(labels).map(([k,label])=>'<tr><td>'+label+'</td><td>'+loyaltyFormat(r.marketingSegments?.[k]??r.rfm?.recencyFrequency?.[k])+'</td><td>'+loyaltyFormat(r.marketingSegmentRevenue?.[k]," ₽")+'</td><td>'+actions[k]+'</td></tr>').join("")+'</tbody></table></div>':empty)+'</section>';
 else if(loyaltyTab==="ltv")body='<section class="card"><h2>Наблюдаемая ценность гостя</h2><p>Это выручка за выбранный период, не прогноз пожизненного LTV.</p>'+(r?'<div class="loyalty-kpis">'+[["Выручка на гостя",r.ltv?.averageRevenue," ₽"],["Идентифицированная выручка",r.ltv?.totalIdentifiedRevenue," ₽"],["Дней посещений на гостя",r.rfm?.averageVisitDays,""],["Чеков на гостя",r.rfm?.averageReceipts,""]].map(([k,v,u])=>'<article class="card loyalty-kpi"><small>'+k+'</small><strong>'+loyaltyFormat(v,u)+'</strong></article>').join("")+'</div>':empty)+'</section>';
 else if(loyaltyTab==="retention")body='<section class="card"><h2>Повторные посещения</h2><p>Первая наблюдаемая дата визита. В расчёт входят только гости с полностью покрытым окном наблюдения.</p>'+(r?'<div class="loyalty-kpis">'+[30,60,90].map(n=>'<article class="card loyalty-kpi"><small>Возврат за '+n+' дней</small><strong>'+loyaltyFormat(r.retention?.returnWindows?.[n]?.rate,"%")+'</strong><span>Доступно для оценки: '+loyaltyFormat(r.retention?.returnWindows?.[n]?.eligible)+'</span></article>').join("")+'</div><div class="loyalty-scroll"><table><thead><tr><th>Когорта</th><th>Гостей</th><th>30 дней</th><th>60 дней</th><th>90 дней</th></tr></thead><tbody>'+(r.retention?.cohortsExtended||r.retention?.cohorts||[]).map(x=>'<tr><td>'+escapeHtml(x.cohort)+'</td><td>'+loyaltyFormat(x.guests)+'</td>'+[30,60,90].map(n=>'<td>'+loyaltyFormat(x["retention"+n],"%")+' ('+loyaltyFormat(x["eligible"+n])+')</td>').join("")+'</tr>').join("")+'</tbody></table></div>':empty)+'</section>';
 else if(loyaltyTab==="campaigns")body='<section class="card"><h2>АЛЕКС · Маркетинг</h2><p>Подготовьте гипотезы и задачи: второй визит, реактивация, контрольная группа. Рассылки не запускаются; ROI требует подтверждённых расходов и атрибуции.</p>'+(r?'<ul>'+(r.recommendations||[]).map(x=>'<li>'+escapeHtml(({HISTORY_GAPS:"Восстановить пропуски",SMALL_SAMPLE:"Увеличить выборку",SECOND_VISIT:"Проверить предложение второго визита"})[x.code]||x.action)+'</li>').join("")+'</ul><button data-loyalty-alex>Подготовить задачи с АЛЕКСОМ</button>':empty)+'</section>';
 else body='<section class="card"><h2>Центр синхронизации</h2><dl><dt>Подключение</dt><dd>'+(ready?"Подтверждено":c?"Требуется проверка":"Выберите ресторан")+'</dd><dt>Последнее сохранение</dt><dd>'+escapeHtml(c?.facts?.syncAt?connectDate(c.facts.syncAt):"—")+'</dd><dt>Следующая синхронизация</dt><dd>'+escapeHtml(c?.schedule?.next_at?connectDate(c.schedule.next_at):"—")+'</dd><dt>Архив</dt><dd>'+loyaltyFormat(c?.facts?.coverage?.archive)+' / '+loyaltyFormat(c?.facts?.coverage?.expected)+' дней</dd></dl>'+coverageLine+(r?.historyRequest?'<p>Запрос '+escapeHtml(r.historyRequest.start+" — "+r.historyRequest.end)+': '+escapeHtml(({pending:"В очереди",complete:"Выполнен",cancelled:"Отменён"})[r.historyRequest.status]||"Неизвестно")+'</p>':"")+'<div class="loyalty-actions">'+[["refresh","Обновить данные"],["load","Загрузить и сохранить историю"],["repair","Восстановить пропуски"],["probe","Проверить подключение"]].map(([k,label])=>'<button data-loyalty-sync="'+k+'" '+(disabled||(!(k==="probe"?c?.configured:ready)?"disabled":""))+'>'+label+'</button>').join("")+(s.busy?'<button data-loyalty-stop>Остановить после блока</button>':"")+'</div>'+(coverage?.gaps?.length?'<details><summary>Пропущенные периоды</summary><ul>'+coverage.gaps.map(g=>'<li>'+escapeHtml(g.start+" — "+g.end)+'</li>').join("")+'</ul></details>':"")+'<p>История сохраняется блоками. Повторный запуск продолжает с пропущенных дней. Ключи не требуются.</p></section><details class="card"><summary>Прямой отчёт ReMarked</summary>'+remarkedLivePanel()+'</details>';
 return '<section class="card"><h2>ReMarked</h2><p>Выручка по данным ReMarked · не вся выручка ресторана.</p>'+filters+(!opts.data?'<p>Подключения недоступны. <a data-route="/integrations" href="'+appUrl("/integrations")+'">Мои подключения</a></p>':"")+'<p role="status">'+escapeHtml(s.error||s.notice||(s.busy?"Загрузка…":""))+'</p>'+coverageLine+'</section><div class="loyalty-tabs" role="navigation" aria-label="Аналитика гостей">'+loyaltyTabs.map(([k,label])=>'<button data-loyalty-tab="'+k+'" aria-pressed="'+(loyaltyTab===k)+'">'+label+'</button>').join("")+'</div>'+body;
}
async function loyaltyLoadReport(s){
 const load=async(start,end)=>{const d=await apiRequest("/v1/integrations/connections/remarked/analytics",{method:"POST",body:JSON.stringify({objectId:s.objectId,start,end})});if(d.report?.objectId!==s.objectId||d.report?.period?.start!==start||d.report?.period?.end!==end)throw Error("scope");return d.report;};
 s.report=await load(s.start,s.end);
 s.comparison=null;
 if(s.compare==="previous"){
  const days=1+(Date.parse(s.end)-Date.parse(s.start))/86400000;
  try{s.comparison=await load(loyaltyShift(s.start,-days),loyaltyShift(s.start,-1));}catch{s.notice="Сравниваемый период недоступен.";}
 }
}
document.addEventListener("change",e=>{
 const form=e.target.closest("[data-loyalty-filter]");if(!form)return;const s=loyaltyState();if(s.busy)return;
 loyaltyReadFilters(form);s.report=null;s.comparison=null;s.progress=null;s.error="";s.notice="";
 if(e.target.name==="company")s.objectId="";
 if(e.target.name==="preset"&&s.preset!=="custom"){s.end=loyaltyYesterday();s.start=loyaltyShift(s.end,1-Number(s.preset));}
 if(["start","end"].includes(e.target.name))s.preset="custom";
 render();
});
document.addEventListener("submit",async e=>{
 const form=e.target.closest("[data-loyalty-filter]");if(!form)return;e.preventDefault();
 const s=loyaltyState();if(s.busy||LOCAL_FIXTURE)return;loyaltyReadFilters(form);s.busy=true;s.error="";s.notice="";s.report=null;s.progress=null;render();
 try{await loyaltyLoadReport(s);}catch{s.error="Не удалось загрузить сохранённую историю.";}
 finally{s.busy=false;if(s.epoch===sessionEpoch&&activePath==="/guests")render();}
});
document.addEventListener("click",async e=>{
 const tab=e.target.closest("[data-loyalty-tab]");if(tab){loyaltyTab=tab.dataset.loyaltyTab;render();return;}
 const point=e.target.closest("[data-loyalty-point]");if(point){const p=point.closest("section")?.querySelector("[data-loyalty-chart-detail]");if(p)p.textContent=point.dataset.loyaltyPoint;return;}
 if(!e.target.closest("[data-loyalty-stop],[data-loyalty-alex],[data-loyalty-sync]"))return;
 const s=loyaltyState();
 if(e.target.closest("[data-loyalty-stop]")){s.stop=true;return;}
 if(e.target.closest("[data-loyalty-alex]")&&s.report&&!chatBusy){
  if(chatDraft&&!confirm("Заменить текущий черновик для АЛЕКСА?"))return;
  const r=s.report,selected=loyaltyOptions().objects.find(o=>o.id===s.objectId);
  chatDraft="Проанализируй только сохранённые маркетинговые данные ReMarked выбранного ресторана. Предложи гипотезы и задачи руководителю с критериями и сроками. Не отправляй рассылки и не выполняй внешних действий. "+JSON.stringify({restaurant:selected?.name,objectId:s.objectId,period:r.period,coverage:r.coverage,segments:r.marketingSegments,recencyFrequency:r.rfm?.recencyFrequency,segmentRevenue:r.marketingSegmentRevenue,repeatRate:r.retention?.repeatRate,previousRepeatRate:s.comparison?.coverage?.complete?s.comparison?.retention?.repeatRate:null,returnWindows:r.retention?.returnWindows});
  navigate("/alex");return;
 }
 const b=e.target.closest("[data-loyalty-sync]");if(!b||s.busy||LOCAL_FIXTURE)return;
 const c=loyaltyOptions().objects.find(o=>o.id===s.objectId)?.connection;const mode=b.dataset.loyaltySync;
 if(!c|| (mode==="probe"?!c.configured:(!c.enabled||c.state!=="verified")))return;
 const base="/v1/integrations/connections/"+encodeURIComponent(c.connection_id);
 s.busy=true;s.stop=false;s.queued=false;s.error="";s.notice="";s.progress=null;render();
 try{
  if(mode==="probe"){
   if(c.enabled&&c.state==="verified"){const result=await apiRequest(base+"/probe",{method:"POST",body:JSON.stringify({provider:"remarked",revision:Number(c.revision)})});s.notice=result.verified?"Подключение подтверждено.":"Подтвердить доступ не удалось.";}
   else{await apiRequest(base+"/check",{method:"POST",body:JSON.stringify({revision:Number(c.revision)})});s.notice="Проверка выполнена. Смотрите состояние подключения; включение выполняется в настройках.";}
  }
  else {
   const requestPeriod=mode==="refresh"?{start:loyaltyYesterday(),end:loyaltyYesterday()}:{start:s.start,end:s.end};
   for(let i=0;i<60&&!s.stop&&s.epoch===sessionEpoch;i++){
    const result=await apiRequest(base+"/remarked/history-step",{method:"POST",body:JSON.stringify({...requestPeriod,revision:Number(c.revision),mode})});
    if(s.epoch!==sessionEpoch)return;s.progress=result.coverage;
    if(activePath==="/guests")render();
    if(result.queued){s.queued=true;break;}
    if(mode==="refresh"||result.coverage?.complete||!result.window)break;
   }
   if(s.epoch!==sessionEpoch)return;
   await loyaltyLoadReport(s);s.progress=null;s.notice=s.queued?"Запрос принят. Автономный обмен сохранит блоки; нажмите «Показать» для проверки прогресса.":s.stop?"Загрузка остановлена. Прогресс сохранён.":"Обмен выполнен. Проверьте покрытие.";
  }
  if(s.epoch===sessionEpoch)await connectAction();
 }catch{s.error="Обмен прерван. Сохранённые блоки остаются доступными; повторите после проверки подключения.";}
 finally{s.busy=false;if(s.epoch===sessionEpoch&&activePath==="/guests")render();}
});

let guestSource="remarked";
document.addEventListener("click",e=>{const btn=e.target.closest("[data-loyalty]");if(btn){guestSource=btn.dataset.loyalty;render();}});
function guestsPage(){const r=guestAnalytics?.epoch===sessionEpoch?guestAnalytics.result:null;return `<main class="workspace">${pageTitle("Гости и лояльность",`<a class="outline-button" data-route="/marketing" href="${appUrl("/marketing")}">Маркетинг ${icon("arrow")}</a>`)}${sectionIndex([["guests-sources","Данные о гостях"],["guests-journal","Журнал"]])}<div class="workspace-section" id="guests-sources" tabindex="-1"><div class="center-tabs"><button data-loyalty="remarked" aria-pressed="${guestSource==="remarked"}">ReMarked</button><button data-loyalty="premium" aria-pressed="${guestSource==="premium"}">Premium Bonus</button></div>${guestSource==="premium"?premiumImportPanel():loyaltyWorkspace()}${guestSource==="remarked"?`<section class="card memory-card"><h2>ReMarked · локальный файл</h2><p>Один ресторан, обезличенные чеки. Полнота выгрузки не подтверждена.</p><form data-guest-import><label>Начало периода<input type="date" name="start" required></label><label>Конец периода<input type="date" name="end" required></label><label>Валюта<input name="currency" value="RUB" required></label><label>Файл с данными (.json)<input type="file" name="files" accept=".json" required></label><label><input type="checkbox" name="reconciled" required> Один источник и ресторан, идентификаторы согласованы</label><button>Рассчитать аналитику</button></form><p role="status">${escapeHtml(guestError)}</p></section>${r?`<section class="card memory-card"><h2>Гостевые показатели</h2><dl>${[["Гости",r.guests],["Чеки",r.receipts],["Дни посещений по гостям",r.visits],["Выручка",r.revenue],["Повторные гости, %",r.repeatRate],["Выручка на гостя за период",r.observedLtv]].map(([k,v])=>`<dt>${k}</dt><dd>${v==null?"Нет данных":escapeHtml(Number(v).toLocaleString("ru-RU",{maximumFractionDigits:2}))}</dd>`).join("")}</dl><p>Методика distinct-day.v1. Визит — одна дата на гостя. Прогноз недоступен.</p><h3>Группы гостей по частоте и давности посещений</h3><p>Недавние повторные с суммой от медианы · ${r.segments.recentFrequentHigh}, ниже · ${r.segments.recentFrequentOther}. Недавние разовые · ${r.segments.recentSingle}. Более 14 дней · ${r.segments.older}</p><h3>Маркетинговые источники</h3>${r.campaigns.map(c=>`<p>${escapeHtml(c.campaign)} · ${c.receipts} чеков · ${escapeHtml(String(c.revenue))} ${escapeHtml(ruCurrency(r.currency))}</p>`).join("")||"Нет данных об атрибуции"}<p>Окупаемость рекламы нельзя рассчитать без расходов на кампании.</p></section>`:""}`:""}</div>${workspaceSection("guests-journal",businessUI.panel("guests"))}</main>`;}
document.addEventListener("submit",async e=>{if(!e.target.matches("[data-guest-import]"))return;e.preventDefault();const epoch=sessionEpoch;guestAnalytics=null;guestError="";try{const f=new FormData(e.target),files=f.getAll("files");if(!f.has("reconciled")||files.length!==1||files.some(x=>x.size>4000000))throw Error("Подтвердите согласование и загрузите один файл до 4 МБ");const sources=await Promise.all(files.map(async x=>JSON.parse(await x.text())));if(new Set(sources.map(x=>x.provider)).size!==1)throw Error("Проверяйте каждую платформу отдельно.");const result=analyzeGuests({sources,start:f.get("start"),end:f.get("end"),currency:f.get("currency")});if(epoch===sessionEpoch)guestAnalytics={epoch,result};}catch(err){if(epoch===sessionEpoch)guestError=userError(err);}if(epoch===sessionEpoch&&activePath==="/guests")render();});
const financePeriodsUI=createFinancePeriodsUI({api:apiRequest,escape:escapeHtml,render,epoch:()=>sessionEpoch,activePath:()=>activePath,isFixture:()=>LOCAL_FIXTURE,getRole:()=>currentRole,share:message=>{if(chatBusy)return;if(chatDraft&&!confirm("Заменить текущий черновик для АЛЕКСА?"))return;chatDraft=message;navigate("/alex");}});
const businessUI=createBusinessUI({api:apiRequest,escape:escapeHtml,icon,route:appUrl,render,epoch:()=>sessionEpoch,activePath:()=>activePath,isFixture:()=>LOCAL_FIXTURE,getRole:()=>currentRole,share:message=>{if(chatBusy)return;if(chatDraft&&!confirm("Заменить текущий черновик для АЛЕКСА?"))return;chatDraft=message;navigate("/alex");}});
const marketingUI=createMarketingUI({api:apiRequest,escape:escapeHtml,render,epoch:()=>sessionEpoch,activePath:()=>activePath,isFixture:()=>LOCAL_FIXTURE,getRole:()=>currentRole,share:message=>{if(chatBusy)return;if(chatDraft&&!confirm("Заменить текущий черновик для АЛЕКСА?"))return;chatDraft=message;navigate("/alex");}});
function businessPage(module){
 const def=BUSINESS_MODULES[module],items=[];
 if(module==="marketing")items.push(["business-strategy","Кампании"]);
 items.push(["business-journal","Журнал"]);
 if(module==="communications"){if(["owner","admin"].includes(currentRole))items.push(["business-mail","Почта"]);items.push(["business-channels","Каналы"]);}
 return `<main class="workspace">${pageTitle(def.label)}${sectionIndex(items)}
 ${module==="marketing"?workspaceSection("business-strategy",marketingUI.panel()):""}
 ${workspaceSection("business-journal",businessUI.panel(module))}
 ${module==="communications"?`${workspaceSection("business-mail",googleReadPanel("gmail"))}<section class="card workspace-section" id="business-channels" tabindex="-1"><h2>Внешние каналы</h2><p>Telegram и Google подключаются отдельно. Внутренний журнал не отправляет сообщения автоматически.</p><a class="outline-button" href="${appUrl("/integrations")}" data-route="/integrations">Настроить интеграции</a></section>`:""}</main>`;
}
let chatgptAccessState={epoch:-1,data:null,busy:false,error:"",link:null,code:null};
const CHATGPT_ACCESS_LABELS={finance:"Финансы",operations:"Операционное управление",people:"Персонал (общие показатели)",guests:"Гости (общие показатели)",marketing:"Маркетинг",audits:"Аудиты",communications:"Сводка коммуникаций",tasks:"Доски и задачи",documents:"Список документов",integrations:"Состояние подключений",tasks_write:"Названия, создание и изменение задач (запись)",calendar_sync:"Импорт событий календаря (запись)"};
function chatgptLinkPanel(s){
 const l=s.link?.link,disabled=s.busy?"disabled":"";
 if(!s.link)return '<p>Обновите разрешения для проверки привязки аккаунта.</p>';
 if(!s.link.configured)return '<p>Защищённое подключение ещё требует настройки отдельного поставщика авторизации. Доступ к рабочим данным не включён.</p>'+(l&&l.state!=="unlinked"?'<button data-mcp-link="revoke" '+disabled+'>Отозвать связь</button>':"");
 const label=({unlinked:"Не связано",pending:"Ожидает кода",claimed:"Ожидает подтверждения",active:"Связано"})[l?.state]||"Неизвестно";
 return '<div class="memory-card"><h3>Привязка аккаунта ChatGPT</h3><p>'+escapeHtml(label)+(l?.expiresAt?" · до "+escapeHtml(new Date(l.expiresAt).toLocaleString("ru-RU")):"")+'</p>'+
 (s.code?'<p>Одноразовый код действует 10 минут. Передайте его только своему авторизованному @Dumich. и не публикуйте. Затем сравните отпечаток.</p><code style="overflow-wrap:anywhere">'+escapeHtml(s.code)+'</code><button class="outline-button" type="button" data-mcp-link="hide">Скрыть код</button>':"")+
 ((l?.state==="claimed"||l?.state==="active")?'<p>Отпечаток: <code style="overflow-wrap:anywhere">'+escapeHtml(l.fingerprint)+'</code></p>':"")+
 ((!l||["unlinked","pending"].includes(l.state))?'<button type="button" data-mcp-link="issue" '+disabled+'>Получить код подключения</button>':"")+
 (s.link.localConsent&&l?.state==="claimed"?'<fieldset><legend>Личное согласие для @Dumich. в ChatGPT</legend><label><input type="checkbox" data-link-business> Читать выбранные ниже разделы и объекты</label><label><input type="checkbox" data-link-telegram> Дополнительно читать вопросы Telegram и разрешённые ответы на карточки</label><p>До 30 дней. Отзыв связи отменяет оба разрешения. Для ответов нужны согласия группы и исполнителя.</p></fieldset>':"")+
 (s.link.localConsent&&l?.state==="active"?'<p>Чтение бизнеса — '+(l.businessRead?"разрешено":"нет")+'. Telegram — '+(l.telegramRead?"разрешено":"нет")+'. Для изменения отзовите связь и подтвердите новую.</p>':"")+
 (l?.state==="claimed"?'<button type="button" data-mcp-link="confirm" '+disabled+'>Подтвердить совпадающий отпечаток</button>':"")+
 (l&&l.state!=="unlinked"?'<button class="outline-button" type="button" data-mcp-link="revoke" '+disabled+'>Отозвать связь</button>':"")+
 '<p>Связь действует до 30 дней и не выдаёт новых прав. Существующие разрешения на выбранные объекты применяются к связанному аккаунту; проверьте их перед подтверждением. Запись и рассылки запрещены.</p></div>';
}
async function changeMcpLink(op){
 const s=chatgptAccessState,e=sessionEpoch;
 if(LOCAL_FIXTURE||s.busy||!["owner","admin"].includes(currentRole))return;
 if(op==="hide"){s.code=null;render();return;}
 if(!["issue","confirm","revoke"].includes(op))return;
 const consent=op==="confirm"&&s.link?.localConsent?{businessRead:document.querySelector("[data-link-business]")?.checked===true,telegramRead:document.querySelector("[data-link-telegram]")?.checked===true}:{};
 if(consent.businessRead===false){alert("Для подключения подтвердите чтение выбранных разделов.");return;}
 if(!confirm(op==="issue"?"Создать одноразовый код для подключения личного ChatGPT?":op==="confirm"?"Отпечаток полностью совпадает с тем, что вернул ваш ChatGPT? Подтвердить связь и применить ранее выбранные разрешения?":"Отозвать связь с ChatGPT?"))return;
 s.busy=true;s.error="";s.code=null;render();
 try{const b={op,confirm:true,...(op==="confirm"?{fingerprint:s.link?.link?.fingerprint,...consent}:{})};const d=await apiRequest("/v1/chatgpt/access/link",{method:"POST",body:JSON.stringify(b)});if(s===chatgptAccessState&&e===sessionEpoch){s.link={configured:d.configured,localConsent:d.localConsent,link:d.link};s.code=d.code||null;}}
 catch(err){if(s===chatgptAccessState&&e===sessionEpoch)s.error="Не удалось изменить привязку. Обновите разрешения и повторите.";}
 finally{if(s===chatgptAccessState&&e===sessionEpoch){s.busy=false;render();}}
}
document.addEventListener("click",e=>{const b=e.target.closest("[data-mcp-link]");if(b)void changeMcpLink(b.dataset.mcpLink);});

function chatgptAccessPanel(){
 const s=chatgptAccessState;
 if(LOCAL_FIXTURE)return '<section class="card"><h2>Доступ ChatGPT</h2><p>Учебный режим: изменение разрешений недоступно.</p></section>';
 if(!["owner","admin"].includes(currentRole))return "";
 const disabled=s.busy?"disabled":"";
 return `<section class="card business-workspace"><h2 class="service-title">${serviceIcon("chatgpt")}<span>Доступ ChatGPT</span></h2><p>Вы сами выбираете, какие сведения предприятия разрешено читать через ChatGPT. Запись задач и импорт календаря включаются отдельными разрешениями и требуют подтверждения операции. Они не разрешают отправку сообщений или изменение Google Календаря.</p><button type="button" class="outline-button" data-chatgpt-access-refresh ${disabled}>Обновить разрешения</button><p role="status">${escapeHtml(s.error||(s.busy?"Загрузка…":""))}</p>${chatgptLinkPanel(s)}${s.data?`<p>${s.data.businessTransportEnabled?"Серверное подключение включено. Доступ зависит от подтверждённой авторизации.":"Подключение к рабочим данным ещё не активировано. Сохранённые разрешения сами по себе не открывают доступ."}</p>${s.data.objects.map(o=>{
 const g=s.data.grants.find(g=>g.objectId===o.id);
 return `<details data-persist-panel="chatgpt-${escapeHtml(o.id)}"><summary>${escapeHtml(o.name)} · ${g?"Разрешения сохранены":"Доступ закрыт"}</summary>${g?`<p>Действуют до ${escapeHtml(new Date(g.expiresAt).toLocaleString("ru-RU"))}</p>`:""}<form data-chatgpt-access-form="${escapeHtml(o.id)}"><fieldset><legend>Разрешения чтения и записи</legend><button type="button" data-select-sections ${disabled}>Выбрать все разделы для чтения</button>${Object.entries(CHATGPT_ACCESS_LABELS).map(([k,label])=>`<label><input type="checkbox" name="section" value="${k}" ${g?.sections.includes(k)?"checked":""} ${disabled}> ${escapeHtml(label)}</label>`).join("")}</fieldset><label>Срок<select name="days" ${disabled}><option value="1">1 день</option><option value="7" selected>7 дней</option><option value="30">30 дней</option></select></label><button ${disabled}>Сохранить разрешения</button>${g?`<button type="button" class="outline-button" data-chatgpt-access-revoke="${escapeHtml(o.id)}" ${disabled}>Отозвать весь доступ к объекту</button>`:""}</form></details>`;
 }).join("")||"<p>Нет активных предприятий.</p>"}`:""}</section>`;
}
async function refreshChatgptAccess(update=null){
 if(LOCAL_FIXTURE||!["owner","admin"].includes(currentRole)||chatgptAccessState.busy)return;
 const e=sessionEpoch,s=chatgptAccessState;s.busy=true;s.error="";s.epoch=e;render();
 try{
  if(update)await apiRequest("/v1/chatgpt/access",{method:"POST",body:JSON.stringify(update)});
  const data=await apiRequest("/v1/chatgpt/access");
  if(e===sessionEpoch&&s===chatgptAccessState)s.data=data;
  try{const link=await apiRequest("/v1/chatgpt/access/link");if(e===sessionEpoch&&s===chatgptAccessState){s.link=link;if(link.link?.state!=="pending")s.code=null;}}catch{if(e===sessionEpoch&&s===chatgptAccessState){s.link=null;s.code=null;}}
 }catch(err){if(e===sessionEpoch&&s===chatgptAccessState){s.error=userError(err);s.data=null;}}
 finally{if(e===sessionEpoch&&s===chatgptAccessState){s.busy=false;render();}}
}
document.addEventListener("submit",e=>{
 const f=e.target;if(!f.matches("[data-chatgpt-access-form]"))return;e.preventDefault();
 const d=new FormData(f),sections=d.getAll("section"),days=Number(d.get("days")),objectId=f.dataset.chatgptAccessForm;
 if(confirm(sections.length?"Разрешить выбранные операции (включая запись, если отмечена) для этого предприятия через ChatGPT на "+days+" дн.?":"Отозвать все разрешения для этого предприятия?"))void refreshChatgptAccess({objectId,sections,days,confirm:true});
});
document.addEventListener("click",e=>{
 if(e.target.closest("[data-chatgpt-access-refresh]"))void refreshChatgptAccess();
 const b=e.target.closest("[data-chatgpt-access-revoke]");
 if(b&&confirm("Отозвать весь доступ ChatGPT к этому предприятию?"))void refreshChatgptAccess({objectId:b.dataset.chatgptAccessRevoke,sections:[],days:1,confirm:true});
});

let replyConsentState={epoch:-1,data:null,error:"",busy:false};
async function replyConsentAction(body=null){
 if(LOCAL_FIXTURE||replyConsentState.busy)return;
 const epoch=sessionEpoch;
 if(replyConsentState.epoch!==epoch)replyConsentState={epoch,data:null,error:"",busy:false};
 const s=replyConsentState;s.busy=true;s.error="";render();
 try{if(body)await apiRequest("/v1/telegram/reply-consent",{method:"POST",body:JSON.stringify(body)});
  if(epoch!==sessionEpoch)return;
  s.data=await apiRequest("/v1/telegram/reply-consent");
 }catch{if(epoch===sessionEpoch)s.error="Настройки ответов недоступны. Проверьте разрешения и подключение.";}
 finally{if(epoch===sessionEpoch){s.busy=false;if(activePath==="/settings")render();}}
}
function replyConsentPanel(){
 if(LOCAL_FIXTURE||!["owner","admin","manager"].includes(currentRole))return "";
 const s=replyConsentState.epoch===sessionEpoch?replyConsentState:{data:null,error:"",busy:false};
 const disabled=s.busy?"disabled":"";
 return `<section class="card"><h2>Telegram · согласие на обработку ответов</h2><p>Только прямые текстовые ответы на рабочие карточки задач. Не история чата, не личные сообщения. Согласие группы и личное согласие сотрудника действуют не более 30 дней. Срок хранения — до 30 дней, но не дольше действующего согласия. Отзыв удаляет сохранённые ответы из рабочей таблицы. Не отправляйте пароли или личные сведения.</p><button data-reply-consent-load ${disabled}>Загрузить настройки</button><p role="status">${escapeHtml(s.error)}</p>
 ${s.data?.collectionPaused?"<p>Сбор ответов приостановлен. Можно отозвать ранее выданные согласия.</p>":""}
 ${s.data?.admin?(s.data.routes||[]).map(r=>`<form data-reply-group="${escapeHtml(r.connectionId)}" data-chat="${escapeHtml(r.chatId)}"><h3>${escapeHtml(r.objectName)} · группа …${escapeHtml(r.chatId.slice(-4))}</h3><p>${r.enabled?"Согласование действует до "+escapeHtml(r.expiresAt):"Не разрешено"}</p><label>Срок хранения (дней)<input type="number" name="retentionDays" min="1" max="30" value="${escapeHtml(r.retentionDays||1)}" required></label><label><input type="checkbox" name="notice" required> Сотрудники уведомлены о цели, ограничениях, хранении и праве отзыва; администратор группы согласовал этот режим</label><button ${disabled||r.enabled||s.data.collectionPaused?"disabled":""}>Разрешить на 30 дней</button><button type="button" data-reply-disable ${disabled}>Отозвать и удалить ответы группы</button></form>`).join(""):""}
 ${(s.data?.revocableGroups||[]).map(r=>`<form data-reply-group="${escapeHtml(r.connectionId)}" data-chat="${escapeHtml(r.chatId)}"><p>${escapeHtml(r.objectName||"Недоступный объект")} · группа …${escapeHtml(r.chatId.slice(-4))} · отключена</p><button type="button" data-reply-disable ${disabled}>Отозвать и удалить ответы отключённой группы</button></form>`).join("")}${(s.data?.revocableOptins||[]).filter(g=>!(s.data?.groups||[]).some(a=>a.groupId===g.groupId)).map(g=>`<section class="card"><p>${escapeHtml(g.objectName||"Недоступный объект")} · ${escapeHtml(g.chatLabel)} · связь неактивна</p><button data-reply-stop="${escapeHtml(g.groupId)}" ${disabled}>Отозвать и удалить мои ответы</button></section>`).join("")}${(s.data?.groups||[]).map(g=>`<section class="card"><h3>${escapeHtml(g.objectName)} · ${escapeHtml(g.chatLabel)}</h3><p>${g.optedIn?"Мои ответы разрешены":"Личного согласия нет"}</p><button data-reply-opt-in="${escapeHtml(g.groupId)}" ${disabled||g.optedIn||s.data.collectionPaused?"disabled":""}>Согласен на обработку моих ответов</button><button data-reply-stop="${escapeHtml(g.groupId)}" ${disabled}>Отозвать моё согласие</button></section>`).join("")}</section>`;
}
document.addEventListener("submit",e=>{
 const f=e.target;if(!f.matches("[data-reply-group]"))return;e.preventDefault();
 const d=new FormData(f);if(!d.has("notice")||!confirm("Разрешить только прямые рабочие ответы после личного согласия каждого сотрудника?"))return;
 void replyConsentAction({op:"enable",connectionId:f.dataset.replyGroup,chatId:f.dataset.chat,retentionDays:Number(d.get("retentionDays")),confirm:true});
});
document.addEventListener("click",e=>{
 if(e.target.closest("[data-reply-consent-load]"))void replyConsentAction();
 const b=e.target.closest("[data-reply-disable]"),f=b?.closest("[data-reply-group]");
 if(f&&confirm("Отозвать согласование и удалить сохранённые ответы этой группы?"))void replyConsentAction({op:"disable",connectionId:f.dataset.replyGroup,chatId:f.dataset.chat,confirm:true});
 const a=e.target.closest("[data-reply-opt-in]");if(a&&confirm("Разрешаю хранение моих прямых рабочих ответов и их чтение уполномоченным руководителем через DUMICH/ChatGPT. Могу отозвать согласие."))void replyConsentAction({op:"opt_in",groupId:a.dataset.replyOptIn,confirm:true});
 const s=e.target.closest("[data-reply-stop]");if(s&&confirm("Удалить мои сохранённые ответы этой группы и отозвать согласие?"))void replyConsentAction({op:"stop",groupId:s.dataset.replyStop,confirm:true});
});

function settingsPage(){return `<main class="workspace">${pageTitle("Настройки и безопасность")}${sectionIndex([["settings-account","Аккаунт"],["settings-staff","Сотрудники"],["security-settings","Безопасность"],...(LOCAL_FIXTURE||["owner","admin"].includes(currentRole)?[["settings-chatgpt","ChatGPT"]]:[]),...(!LOCAL_FIXTURE&&["owner","admin","manager"].includes(currentRole)?[["settings-telegram","Telegram"]]:[]),...(["owner","admin"].includes(currentRole)?[["settings-memory","Память"]]:[])])}<section class="card workspace-section" id="settings-account" tabindex="-1"><h2>Мой аккаунт</h2>${buildLabel?`<p>${buildLabel} · <button type="button" data-check-build>Проверить обновления</button></p>`:""}<dl><dt>Организация</dt><dd style="overflow-wrap:anywhere;min-width:0">${escapeHtml(currentOrganization?.name||currentOrganization?.id||"—")}</dd><dt>Роль</dt><dd>${escapeHtml(({owner:"Владелец",admin:"Администратор",manager:"Менеджер",analyst:"Аналитик",viewer:"Наблюдатель"})[currentRole]||"Не подтверждена")}</dd><dt>Текущий вход</dt><dd>${yandexToken?"Яндекс":"Электронная почта"}</dd></dl><button data-action="signout">Выйти из аккаунта</button></section>${workspaceSection("settings-staff",staffPanel())}<section class="card workspace-section" id="security-settings" tabindex="-1"><h2>Управление доступом и подключениями</h2><p>Права доступа назначаются администратором. Не сохраняйте пароли и ключи в рабочих сведениях.</p><a class="outline-button" data-route="/objects" href="${appUrl("/objects")}">Организация и объекты</a> <a class="outline-button" data-route="/integrations" href="${appUrl("/integrations")}">Интеграции</a></section>${workspaceSection("settings-chatgpt",chatgptAccessPanel())}${workspaceSection("settings-telegram",replyConsentPanel())}${["owner","admin"].includes(currentRole)?`<details class="workspace-section" id="settings-memory" tabindex="-1" data-persist-panel="settings-memory"><summary>Расширенная память организации</summary>${memoryPage().replace(/^<main[^>]*>/,"").replace(/<\/main>$/,"")}</details>`:""}</main>`;}
function render() {
 if (!authReady) {
   app.innerHTML = '<div class="boot-state">'+PRODUCT.workspace+' <span>Проверка защищённой сессии…</span></div>';
   return;
 }
 if (!authSession?.user) {
   app.innerHTML = authScreen();
   return;
 }
 const item = NAV.find(n => n.path === activePath);
 const content = activePath === "/objects" ? objectsPage() : activePath === "/home" ? dashboard() : activePath === "/alex" ? alexPage() : activePath === "/tasks" ? tasksPage() : activePath === "/guests" ? guestsPage() : activePath === "/finance" ? financePage() : activePath === "/analytics" ? reportsPage() : activePath === "/knowledge" ? documentsPage() : activePath === "/settings" ? settingsPage() : activePath === "/integrations" ? integrationsPage() : Object.hasOwn(BUSINESS_MODULES,activePath.slice(1)) ? businessPage(activePath.slice(1)) : placeholderPage(item || {label:"Страница не найдена",icon:"alert"});
 const panels=new Map(Array.from(app.querySelectorAll("[data-persist-panel]"),p=>[p.dataset.persistPanel,p.open]));
 app.innerHTML = `${sidebar()}<div class="main-column">${topbar()}${content}</div>${mobileNav()}`;
 for(const p of app.querySelectorAll("[data-persist-panel]"))if(panels.has(p.dataset.persistPanel))p.open=panels.get(p.dataset.persistPanel);
 if(location.hash==="#notify"&&activePath==="/integrations"){const el=app.querySelector(".connection-center details:nth-of-type(2)");if(el)el.open=true;}
 if(activePath==="/settings"&&["#access","#security"].includes(location.hash))app.querySelector(location.hash==="#access"?"#staff-access":"#security-settings")?.scrollIntoView();
 setDates();
 if(activePath==="/finance")restoreFinanceDrafts();
 businessUI.ensure(activePath.slice(1));
 if(FINANCE_PERIOD_UI)financePeriodsUI.ensure();
 if(activePath==="/home"&&dashboardAllowed()&&!dashboardState().attempted&&!dashboardState().busy)queueMicrotask(()=>{if(activePath==="/home"&&dashboardAllowed()&&!dashboardState().attempted)void loadDashboard();});
 if(["/settings","/tasks"].includes(activePath)&&!LOCAL_FIXTURE&&["owner","admin"].includes(currentRole)&&staff.epoch!==sessionEpoch)queueMicrotask(()=>{if(authSession?.user&&staff.epoch!==sessionEpoch)void loadStaff();});
 if(activePath==="/tasks"&&nativeBoards.epoch!==sessionEpoch&&!LOCAL_FIXTURE)queueMicrotask(()=>{if(activePath==="/tasks"&&authSession?.user&&nativeBoards.epoch!==sessionEpoch)void boardAction("list");});
 if(activePath==="/settings"&&!LOCAL_FIXTURE&&["owner","admin"].includes(currentRole)&&chatgptAccessState.epoch!==sessionEpoch)queueMicrotask(()=>{if(activePath==="/settings"&&chatgptAccessState.epoch!==sessionEpoch)void refreshChatgptAccess();});
 const needsConnections=()=>activePath==="/integrations"||(["/finance","/guests"].includes(activePath)&&["owner","admin"].includes(currentRole));
 if(needsConnections()&&connectState.epoch!==sessionEpoch&&!LOCAL_FIXTURE)queueMicrotask(()=>{if(needsConnections()&&authSession?.user&&connectState.epoch!==sessionEpoch)void connectAction();});
 if(activePath==="/integrations"&&connectState.tab==="add"&&hubState.epoch!==sessionEpoch&&!LOCAL_FIXTURE)queueMicrotask(()=>{if(activePath==="/integrations"&&authSession?.user&&hubState.epoch!==sessionEpoch)void loadHub();});
 if(activePath==="/objects"&&orgRegistry.epoch!==sessionEpoch&&!LOCAL_FIXTURE)queueMicrotask(()=>{if(activePath==="/objects"&&authSession?.user&&orgRegistry.epoch!==sessionEpoch)void loadOrganization();});
}
function applySection(section){
 moreOpen=false;
 if(googlePage[googleView.provider]!==activePath)googleView={epoch:-1};
 if(activePath==="/integrations"){
  connectState.tab=["advanced","notify"].includes(section)?"advanced":"mine";
  connectState.open=connectState.create="";
 }
}
function navigate(path,section="") {
 if(path==="/home"&&activePath!=="/home"&&dashboardAllowed()&&!dashboardState().busy){dashboardState().attempted=false;dashboardState().summary=null;}
 activePath = NAV.some(n => n.path === path) ? path : "/not-found";
 history.pushState({}, "", appUrl(path)+(section?"#"+section:""));
 applySection(section);
 searchOpen = noticeOpen = profileOpen = moreOpen = false;
 render();
 if (activePath === "/alex") loadConversations();
 window.scrollTo({top:0, behavior:"auto"});
}
document.addEventListener("click", event => {
 if(event.target.closest("[data-core-check]")){void checkCore();return;}
 const unifiedButton=event.target.closest("[data-unified]");if(unifiedButton){void runUnified(unifiedButton.dataset.unified);return;}
 if(event.target.closest("[data-decision-alex]")&&decisionDraft?.deviation&&!chatBusy){if(chatDraft&&!confirm("Заменить черновик для АЛЕКСА?"))return;chatDraft="Проанализируй отклонение по введённым пользователем данным. Отдели факты от гипотез, предложи ответственного, срок и критерий проверки. Не выполняй внешних действий. "+JSON.stringify(decisionDraft);navigate("/alex");return;}
 if(event.target.closest("[data-document-clear]")){documentGeneration++;localDocument=null;documentError="";render();return;}
 const share=event.target.closest("[data-finance-share]");if(share){const draft=financeContexts[share.dataset.financeShare];if(!draft||chatBusy||draft.length>12000)return;if(chatDraft&&!confirm("Заменить текущий черновик для АЛЕКСА?"))return;chatDraft=draft;navigate("/alex");return;}
 if(event.target.closest("[data-yandex-signin]")){void startYandex();return;}
 const authModeButton = event.target.closest("[data-auth-mode]");
 if (authModeButton) {
   authMode = authModeButton.dataset.authMode;
   authError = "";
   render();
   return;
 }
 const conversationButton = event.target.closest("[data-conversation]");
 if (conversationButton) { if (chatBusy || conversationsLoading) return; chatDraft = ""; loadConversation(conversationButton.dataset.conversation); return; }
 const route = event.target.closest("[data-route]");
 if (route) { event.preventDefault(); navigate(route.dataset.route,route.dataset.section||""); return; }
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
 if (action === "more") { moreOpen = !moreOpen; document.querySelector("#more-drawer").hidden = !moreOpen; document.querySelector('[data-action="more"]')?.setAttribute("aria-expanded",String(moreOpen)); }
 if (action === "more-close") { moreOpen = false; document.querySelector("#more-drawer").hidden = true; document.querySelector('[data-action="more"]')?.setAttribute("aria-expanded","false"); }
 if (action === "new-conversation") createConversation();
 if (action === "signout") {
   const token=yandexToken;
   if(token)void fetch(API_BASE+"/oauth/yandex/logout",{method:"POST",headers:{authorization:"Bearer "+token},cache:"no-store"}).catch(()=>{});
   clearPrivateState();
   if(LOCAL_FIXTURE){authReady=true;render();return;}
   render();
   authClient?.signOut().finally(() => {
     authError = ""; authReady = true; render();
   });
 }
});
document.addEventListener("input", event=>{const form=event.target.form;if(form?.dataset.finance){saveFinanceDraft(form);if(form.dataset.finance==="pnl"||form.dataset.finance==="investment"){delete financeContexts[form.dataset.finance];delete financeResults[form.dataset.finance];form.parentElement.querySelectorAll("[data-finance-share]").forEach(b=>b.disabled=true);}}});
document.addEventListener("change",event=>{const form=event.target.form;if(form?.dataset.finance)saveFinanceDraft(form);});
document.addEventListener("submit", async event => {
 if(event.target.dataset.decision==="compare"){event.preventDefault();const d=Object.fromEntries(new FormData(event.target));const a=Number(d.actual),t=Number(d.target),tol=Number(d.tolerance);if(!d.approved||![a,t,tol].every(Number.isFinite)||tol<0)return;decisionDraft={scope:d.scope,period:d.period,metric:d.metric,unit:d.unit,actual:a,target:t,tolerance:tol,direction:d.direction,source:d.source,plan:d.plan,delta:a-t,deviation:(d.direction==="max"?a-t:t-a)>tol};render();return;}
 if(event.target.dataset.document==="preview"){event.preventDefault();await previewDocument(event.target);return;}
 if (event.target.dataset.finance) { event.preventDefault(); await handleFinance(event.target); return; }
 if (event.target.id === "alex-form") { event.preventDefault(); await sendChat(String(new FormData(event.target).get("message") || "").trim()); return; }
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
       if (!raw) throw new Error("Введите сведения для сохранения.");
       let value;
       try { value = JSON.parse(raw); } catch { value = raw; }
       memoryResult = await apiRequest("/v1/memory", { method: "POST", body: JSON.stringify({ namespace, key, value }) });
     } else {
       memoryResult = await apiRequest(`/v1/memory?namespace=${encodeURIComponent(namespace)}&key=${encodeURIComponent(key)}`);
     }
   } catch (error) { memoryError = userError(error); }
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
   if (result?.error) throw result.error;
   await restoreSession();
 } catch (error) {
   authBusy = false;
   authError = userError(error);
   authReady = true;
   render();
 }
});
document.addEventListener("input", event => {
 if (event.target.name === "message" && event.target.form?.id === "alex-form") { chatDraft = event.target.value; return; }
 if (event.target.id !== "global-search") return;
 const q = event.target.value.trim().toLocaleLowerCase("ru");
 const box = document.querySelector("#search-results");
 if (!q) { box.hidden = true; box.innerHTML = ""; return; }
 const matches = NAV.filter(n => navVisible(n.id)&&n.label.toLocaleLowerCase("ru").includes(q));
 box.innerHTML = matches.length ? matches.map(n => `<a href="${appUrl(n.path)}" data-route="${n.path}">${icon(n.icon)}<span>${n.label}</span></a>`).join("") : `<p>Раздел не найден</p>`;
 box.hidden = false;
});
window.addEventListener("popstate", () => { activePath = readRoute(); applySection(location.hash.slice(1)); render(); if (activePath === "/alex" && authSession?.user) loadConversations(); });
restoreSession();
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&moreOpen)document.querySelector('[data-action="more-close"]')?.click();});
document.addEventListener("click",e=>{if(moreOpen&&!e.target.closest('#more-drawer,[data-action="more"]'))document.querySelector('[data-action="more-close"]')?.click();});

// Keep the live session and any unsaved input until the user chooses to reload.
if(buildLabel){
 const notice=document.createElement("aside");
 notice.className="release-notice";
 notice.hidden=true;
 notice.setAttribute("aria-live","polite");
 document.body.append(notice);
 let lastCheck=0,checking=false;
 function showVersion(message,latest){
  const label=document.createElement("span");
  label.textContent=message;
  const close=document.createElement("button");
  close.textContent="Закрыть";
  close.onclick=()=>{notice.hidden=true;};
  notice.replaceChildren(label);
  if(latest){
   const update=document.createElement("button");
   update.textContent="Обновить";
   update.onclick=()=>{
    if(!confirm("Сохраните изменения перед обновлением. Возможно, потребуется повторный вход. Обновить сейчас?"))return;
    const url=new URL(location.href);
    url.searchParams.set("build",latest);
    url.searchParams.set("refresh",String(Date.now()));
    location.replace(url.href);
   };
   notice.append(update);
  }
  notice.append(close);
  notice.hidden=false;
 }
 async function checkBuild(manual=false){
  if(checking||(!manual&&Date.now()-lastCheck<60000))return;
  checking=true;
  lastCheck=Date.now();
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),8000);
  try{
   const res=await fetch("/version.json?check="+lastCheck,{cache:"no-store",credentials:"omit",signal:controller.signal});
   if(!res.ok)throw Error();
   const info=await res.json();
   if(info.product!==PRODUCT.workspace||!/^[a-f0-9]{40}$/.test(info.sha))throw Error();
   if(info.sha!==buildId)showVersion("Доступна новая сборка "+info.sha.slice(0,7),info.sha);
   else if(manual)showVersion(buildLabel+" актуальна");
   else notice.hidden=true;
  }catch{if(manual)showVersion("Не удалось проверить обновления. Повторите позже.");}
  finally{clearTimeout(timer);checking=false;}
 }
 document.addEventListener("click",event=>{if(event.target.closest("[data-check-build]"))void checkBuild(true);});
 document.addEventListener("visibilitychange",()=>{if(!document.hidden)void checkBuild();});
 window.addEventListener("pageshow",()=>void checkBuild());
 setInterval(()=>{if(!document.hidden)void checkBuild();},300000);
 void checkBuild();
}
