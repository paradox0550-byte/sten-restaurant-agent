import { createInternalNeonAuth } from "@neon/auth";
import "./style.css";

const AUTH_URL = "https://ep-royal-mountain-bg0ntrfi.neonauth.c-9.eu-central-1.aws.neon.tech/neondb/auth";
const API_URL = "https://br-icy-union-bg1psn45-dumraufapi.compute.c-9.eu-central-1.aws.neon.tech";
const neonAuth = createInternalNeonAuth(AUTH_URL);
const auth = neonAuth.adapter;
const root = document.querySelector("#app");

root.innerHTML = `
  <main class="shell">
    <header class="brand">
      <div class="brand-mark">D</div>
      <div><div class="brand-name">DUMICH AI</div><div class="brand-sub">AI MANAGEMENT PARTNER</div></div>
    </header>
    <section class="panel">
      <div class="eyebrow">HOReCa intelligence</div>
      <h1 id="heading">Добро пожаловать</h1>
      <p class="lead" id="lead">Войдите в личный кабинет или создайте аккаунт DUMICH AI.</p>
      <div class="tabs" role="tablist">
        <button class="tab active" id="loginTab" type="button">Вход</button>
        <button class="tab" id="signupTab" type="button">Регистрация</button>
      </div>
      <form id="authForm">
        <label id="nameLabel" hidden>Имя
          <input id="name" name="name" autocomplete="name" maxlength="80" />
        </label>
        <label>Электронная почта
          <input id="email" name="email" type="email" autocomplete="email" required maxlength="254" />
        </label>
        <label>Пароль
          <input id="password" name="password" type="password" autocomplete="current-password" required minlength="8" maxlength="128" />
        </label>
        <label id="confirmPasswordLabel" hidden>Повторите пароль
          <input id="confirmPassword" name="confirmPassword" type="password" autocomplete="new-password" minlength="8" maxlength="128" />
        </label>
        <button class="submit" id="submit" type="submit">Войти</button>
      </form>
      <div id="notice" class="notice" role="status" aria-live="polite"></div>
      <section id="sessionBox" class="session" hidden>
        <div class="session-title">Аккаунт подтверждён</div>
        <p id="sessionEmail"></p>
        <div id="workspaceBox" class="workspace" hidden>
          <div class="session-title" id="workspaceName">Рабочее пространство</div>
          <p id="workspaceRole" class="pending">Проверяем права доступа…</p>
          <p id="workspaceStatus" class="pending">Проверяем подключение к DUMICH AI…</p>
        </div>
        <p id="membershipNotice" class="pending">Проверяем организацию и роль…</p>
        <button class="secondary" id="logout" type="button">Выйти</button>
      </section>
      <p class="footnote">Ваш пароль обрабатывается Neon Auth. DUMICH AI не сохраняет его на этой странице.</p>
    </section>
    <footer>© DUMICH AI · Безопасная авторизация</footer>
  </main>
`;

let mode = "login";
const $ = (id) => document.getElementById(id);
function message(text, kind = "") {
  $("notice").textContent = text;
  $("notice").className = "notice " + kind;
}
function setMode(next) {
  mode = next;
  $("loginTab").classList.toggle("active", mode === "login");
  $("signupTab").classList.toggle("active", mode === "signup");
  $("nameLabel").hidden = mode !== "signup";
  $("name").required = mode === "signup";
  $("password").autocomplete = mode === "signup" ? "new-password" : "current-password";
  $("password").setAttribute("aria-label", mode === "signup" ? "Пароль для нового аккаунта" : "Пароль для входа");
  const signupMode = mode === "signup";
  $("confirmPasswordLabel").hidden = !signupMode;
  $("confirmPassword").required = signupMode;
  $("confirmPassword").disabled = !signupMode;
  $("confirmPassword").value = "";
  $("nameLabel").hidden = !signupMode;
  $("name").disabled = !signupMode;
  $("name").value = signupMode ? $("name").value : "";
  $("heading").textContent = mode === "signup" ? "Создать аккаунт" : "С возвращением";
  $("lead").textContent = mode === "signup" ? "Зарегистрируйтесь, чтобы начать работу с DUMICH AI." : "Войдите в личный кабинет DUMICH AI.";
  $("submit").textContent = mode === "signup" ? "Создать аккаунт" : "Войти";
  $("authForm").setAttribute("data-mode", mode);
  message("");
}
$("loginTab").addEventListener("click", () => setMode("login"));
$("signupTab").addEventListener("click", () => setMode("signup"));

async function refreshSession() {
  try {
    const result = await auth.getSession();
    const data = result?.data;
    const session = data?.session;
    const user = data?.user;
    if (!user) return false;

    $("authForm").hidden = true;
    $("sessionBox").hidden = false;
    $("sessionEmail").textContent = user.email || user.name || "Пользователь";
    $("heading").textContent = "Вы вошли";
    $("lead").textContent = "Авторизация прошла успешно.";
    $("loginTab").hidden = true;
    $("signupTab").hidden = true;

    const accessToken = await neonAuth.getJWTToken();
    if (typeof accessToken !== "string" || !accessToken) {
      $("membershipNotice").textContent = "Сессия активна, но Neon Auth не выдал API-токен. Повторите вход.";
      return true;
    }

    $("membershipNotice").textContent = "Проверяем организацию и роль…";
    let response;
    try {
      response = await fetch(API_URL + "/v1/me", {
        method: "GET",
        headers: { authorization: "Bearer " + accessToken, accept: "application/json" },
        cache: "no-store"
      });
    } catch {
      $("membershipNotice").textContent = "Не удалось связаться с API DUMICH AI. Возможна сетевая блокировка или проблема VPN. Проверьте подключение и повторите вход.";
      return true;
    }
    const membership = await response.json().catch(() => ({}));
    if (!response.ok) {
      const authMessages = {
        bearer_token_missing: "Neon Auth не передал Bearer-токен в API. Повторите вход.",
        jwt_algorithm_or_kid_invalid: "API получил токен с неподдерживаемым алгоритмом или без kid.",
        jwt_issuer_mismatch: "Издатель токена (iss) не совпадает с настройкой API.",
        jwt_audience_mismatch: "Аудитория токена (aud) не совпадает с настройкой API.",
        jwt_expired: "Срок действия токена истёк. Выйдите и войдите снова.",
        jwt_not_active: "Токен ещё не активен. Проверьте время устройства и повторите вход.",
        jwt_signing_key_not_found: "Ключ подписи kid отсутствует в JWKS Neon Auth.",
        jwt_signature_invalid: "Подпись токена не прошла проверку. Проверьте JWKS и алгоритм.",
        jwks_fetch_failed: "API не смог загрузить ключи Neon Auth (JWKS).",
        jwks_invalid: "Neon Auth вернул некорректный набор JWKS.",
        jwt_subject_missing: "В токене отсутствует идентификатор пользователя (sub).",
        tenant_membership_required: "Аккаунт подтверждён, но активное членство в организации не найдено.",
        membership_lookup_failed: "API не смог проверить членство в базе данных."
      };
      const apiError = typeof membership?.error === "string" ? membership.error : "";
      $("membershipNotice").textContent = authMessages[apiError] || (response.status === 403
        ? "Аккаунт найден, но доступ к организации ещё не назначен."
        : response.status === 401
          ? "API отклонил токен. Код: " + (apiError || "unauthorized")
          : "Не удалось проверить доступ к рабочему пространству. Код: " + (apiError || response.status));
      return true;
    }
    if (membership?.status !== "ok" || membership?.membership?.status !== "active") {
      $("membershipNotice").textContent = "API не подтвердил активное членство. Доступ не открыт.";
      return true;
    }

    $("workspaceBox").hidden = false;
    $("workspaceName").textContent = membership.organization?.name || "Рабочее пространство";
    const roleLabels = { owner: "Владелец", admin: "Администратор", manager: "Управляющий", analyst: "Аналитик", viewer: "Наблюдатель" };
    $("workspaceRole").textContent = "Ваша роль: " + (roleLabels[membership.membership.role] || membership.membership.role);
    $("workspaceStatus").textContent = "Подключение к DUMICH AI подтверждено.";
    $("membershipNotice").textContent = "Доступ к рабочему пространству открыт.";
    $("membershipNotice").className = "pending success";
    return true;
  } catch (error) {
    $("membershipNotice").textContent = error?.message || "Не удалось проверить сессию и доступ.";
    return false;
  }
}

$("authForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("submit");
  button.disabled = true;
  message(mode === "signup" ? "Создаём аккаунт…" : "Проверяем данные…");
  const email = $("email").value.trim();
  const password = $("password").value;
  if (mode === "signup" && password !== $("confirmPassword").value) {
    message("Пароли не совпадают. Проверьте оба поля.", "error");
    button.disabled = false;
    return;
  }
  try {
    const result = mode === "signup"
      ? await auth.signUp.email({ name: $("name").value.trim(), email, password })
      : await auth.signIn.email({ email, password });
    if (result?.error) throw new Error(result.error.message || "Не удалось выполнить авторизацию");
    message(mode === "signup" ? "Аккаунт создан. Проверяем сессию…" : "Вход выполнен. Проверяем сессию…", "success");
    const active = await refreshSession();
    if (!active) message("Запрос выполнен. Если требуется подтверждение почты, проверьте входящие письма.", "success");
  } catch (error) {
    message(error?.message || "Ошибка авторизации. Попробуйте ещё раз.", "error");
  } finally {
    button.disabled = false;
  }
});

$("logout").addEventListener("click", async () => {
  try {
    await auth.signOut();
    $("authForm").hidden = false;
    $("sessionBox").hidden = true;
    $("workspaceBox").hidden = true;
    $("membershipNotice").textContent = "Проверяем организацию и роль…";
    $("membershipNotice").className = "pending";
    $("loginTab").hidden = false;
    $("signupTab").hidden = false;
    setMode("login");
    message("Вы вышли из аккаунта.", "success");
  } catch (error) {
    message(error?.message || "Не удалось завершить сеанс.", "error");
  }
});

refreshSession();
