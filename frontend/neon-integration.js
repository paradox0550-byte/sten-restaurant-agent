import { createAuthClient } from "https://esm.sh/@neon/auth";

const AUTH_URL = "https://ep-calm-bonus-bgaq7yss.neonauth.c-9.eu-central-1.aws.neon.tech/neondb/auth";
const API_URL = "https://br-royal-moon-bgg0di2k-dumraufapi.compute.c-9.eu-central-1.aws.neon.tech";
const auth = createAuthClient(AUTH_URL);
let session = null;
let membership = null;
let checked = false;
let busy = false;
let chatBusy = false;
let message = "";
let transcript = [];
let mounted = false;

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
}
async function token() {
  // Use the signed API JWT exposed by the active Neon Auth session.
  // The client does not provide a separate auth.token() method.
  const result = await auth.getSession();
  if (result?.error) throw new Error(result.error.message || "Не удалось получить сессию Neon Auth");
  const accessToken = result?.data?.session?.token;
  if (typeof accessToken !== "string" || !accessToken) {
    throw new Error("Neon Auth не выдал access token для текущей сессии");
  }
  return accessToken;
}
async function api(path, options = {}) {
  const accessToken = await token();
  const response = await fetch(API_URL + path, {
    ...options,
    headers: { "content-type": "application/json", ...(options.headers || {}), authorization: "Bearer " + accessToken }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.message || payload.error || ("API HTTP " + response.status));
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}
function widgetMarkup() {
  if (!checked) return '<div class="neon-widget"><p>Проверяем защищённую сессию Neon…</p></div>';
  if (!session) return '<div class="neon-widget"><div class="neon-kicker">NEON AUTH</div><h2>Вход в DUMICH</h2><p>Авторизация защищает доступ к данным организации и ALEX.</p><form id="neon-auth-form"><label>Email<input name="email" type="email" autocomplete="username" required placeholder="you@example.com"></label><label>Пароль<input name="password" type="password" minlength="8" autocomplete="current-password" required placeholder="Не менее 8 символов"></label><label>Имя для регистрации<input name="name" type="text" autocomplete="name" placeholder="Ваше имя"></label><div class="neon-actions"><button type="submit" class="outline-button" data-mode="signin" ' + (busy ? 'disabled' : '') + '>Войти</button><button type="submit" class="neon-primary" data-mode="signup" ' + (busy ? 'disabled' : '') + '>Создать аккаунт</button></div></form><p class="neon-feedback" role="status">' + esc(message) + '</p></div>';
  if (!membership) return '<div class="neon-widget"><div class="neon-kicker">NEON AUTH · SESSION VERIFIED</div><h2>Аккаунт подтверждён</h2><p>Пользователь: <b>' + esc(session.user?.email || "—") + '</b></p><p>Для этой учётной записи ещё не назначена активная организация. Данные и функции ALEX пока закрыты.</p><p class="neon-feedback" role="status">' + esc(message || "Ожидается назначение членства владельцем.") + '</p><button class="outline-button" type="button" data-neon-action="signout">Выйти</button></div>';
  const items = transcript.map(item => '<div class="neon-message neon-message--' + item.role + '"><b>' + (item.role === "user" ? "Вы" : "ALEX") + '</b><p>' + esc(item.content) + '</p></div>').join("");
  return '<div class="neon-widget neon-chat"><div class="neon-chat-status"><span>● Защищённое соединение</span><span>' + esc(membership.organization?.name || "Организация подключена") + ' · ' + esc(membership.membership?.role || "") + '</span></div><div class="neon-transcript">' + (items || '<div class="neon-chat-empty">Напишите ALEX. Ответ придёт через Neon API и существующий Runtime.</div>') + '</div><form id="neon-chat-form"><textarea name="message" rows="2" maxlength="12000" required placeholder="Сообщение ALEX…" ' + (chatBusy ? 'disabled' : '') + '></textarea><button type="submit" class="neon-primary" ' + (chatBusy ? 'disabled' : '') + '>' + (chatBusy ? 'Обработка…' : 'Отправить') + '</button></form><p class="neon-feedback" role="status">' + esc(message) + '</p><button type="button" class="neon-logout" data-neon-action="signout">Выйти из аккаунта</button></div>';
}
function paint() {
  const panel = document.querySelector(".chat-panel");
  if (!panel) return;
  panel.querySelector(".chat-disabled")?.remove();
  panel.querySelector(".chat-composer")?.remove();
  let widget = panel.querySelector("#neon-auth-widget");
  if (!widget) {
    widget = document.createElement("section");
    widget.id = "neon-auth-widget";
    panel.appendChild(widget);
  }
  widget.innerHTML = widgetMarkup();
}
async function refresh() {
  checked = false; paint();
  try {
    const result = await auth.getSession();
    const data = result?.data;
    session = data?.session ? { ...data, user: data.user || data.session.user } : data?.user ? { user: data.user, session: data } : null;
    membership = null; message = "";
    if (session?.user) {
      try { membership = await api("/v1/me"); }
      catch (error) {
        if (error.status === 403 && error.payload?.error === "tenant_membership_required") message = "Вход выполнен. Требуется назначить организацию и роль.";
        else message = error.message;
      }
    }
  } catch (error) { session = null; membership = null; message = error.message; }
  checked = true; paint();
}
async function handleAuth(form, mode) {
  busy = true; message = ""; paint();
  const values = new FormData(form);
  const credentials = { email: String(values.get("email") || "").trim(), password: String(values.get("password") || "") };
  try {
    const result = mode === "signup"
      ? await auth.signUp.email({ ...credentials, name: String(values.get("name") || credentials.email.split("@")[0]) })
      : await auth.signIn.email(credentials);
    if (result?.error) throw new Error(result.error.message || "Ошибка авторизации");
    await refresh();
  } catch (error) { message = error.message || "Не удалось выполнить вход"; }
  busy = false; paint();
}
async function sendChat(form) {
  const text = String(new FormData(form).get("message") || "").trim();
  if (!text || chatBusy || !membership) return;
  transcript.push({ role: "user", content: text });
  chatBusy = true; message = ""; paint();
  try {
    const result = await api("/v1/agent/run", { method: "POST", body: JSON.stringify({ messages: transcript }) });
    const answer = result.response?.text ?? result.response?.content ?? "";
    if (answer) transcript.push({ role: "assistant", content: answer });
    else message = "Агент вернул статус " + (result.status || "без ответа") + (result.trace_id ? " · trace_id " + result.trace_id : "");
  } catch (error) { message = error.message + (error.payload?.trace_id ? " · trace_id " + error.payload.trace_id : ""); }
  chatBusy = false; paint();
}
document.addEventListener("submit", event => {
  if (event.target.id === "neon-auth-form") { event.preventDefault(); void handleAuth(event.target, event.submitter?.dataset.mode || "signin"); }
  if (event.target.id === "neon-chat-form") { event.preventDefault(); void sendChat(event.target); }
});
document.addEventListener("click", event => {
  if (event.target.closest('[data-neon-action="signout"]')) {
    auth.signOut().then(() => { session = null; membership = null; transcript = []; message = ""; checked = true; paint(); });
  }
});
window.addEventListener("dumich:render", paint);
export function mountNeonIntegration() {
  if (!mounted) mounted = true;
  paint();
  if (!checked) void refresh();
}
