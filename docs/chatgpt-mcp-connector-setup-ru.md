# Подключение DUMRAUF YouGile MCP к ChatGPT

## Что предоставляет сервер
Endpoint: `https://br-royal-moon-bgg0di2k-dumraufapi.compute.c-9.eu-central-1.aws.neon.tech/mcp`

Протокол: MCP Streamable HTTP, stateless JSON-RPC 2.0, версия протокола `2025-03-26`.
Аутентификация: `Authorization: Bearer <DUMRAUF_API_TOKEN>`. Ключ YouGile и секрет исполнения остаются только в Neon environment.

Доступные инструменты:
- `yougile_list_projects`
- `yougile_list_boards`
- `yougile_list_columns`
- `yougile_list_users`
- `yougile_list_tasks`
- `yougile_get_task`
- `yougile_prepare_task`

Создание/исполнение задачи намеренно отсутствует среди MCP tools. Модель может только подготовить одноразовый черновик. Исполнение выполняется отдельным GitHub Actions workflow с защитой `yougile-production` и секретом `DUMRAUF_YOUGILE_APPROVAL_TOKEN`.

## Настройка в ChatGPT
1. Открой ChatGPT → Settings → Apps (или Connectors, в зависимости от версии интерфейса).
2. Включи режим разработчика, если он требуется для добавления собственного приложения.
3. Выбери создание приложения/коннектора с удалённым MCP-сервером.
4. Укажи URL выше и Streamable HTTP.
5. Настрой Bearer authentication с `DUMRAUF_API_TOKEN` как секретом. Не вставляй ключ в URL или описание.
6. Сохрани приложение и проверь, что перечисленные инструменты доступны в чате.

Доступность создания собственных MCP-коннекторов зависит от плана, рабочего пространства и настроек администратора. Если UI не предлагает этот вариант, подключение нельзя завершить только обновлением skill-пакета.

## Сценарий работы
1. DUMRAUF читает проекты/доски/колонки/пользователей.
2. Пользователь выбирает существующее место.
3. `yougile_prepare_task` сохраняет черновик, fingerprint и срок действия. Задача в YouGile ещё не существует.
4. DUMRAUF показывает пользователю точный текст карточки, назначение и срок.
5. После согласия пользователя доверенный оператор запускает workflow `.github/workflows/approve-yougile-task.yml` с approvalId и fingerprint. GitHub Environment запрашивает reviewer approval.
6. Сервер исполняет только исходный payload, совпадающий с fingerprint; approval одноразовый и ограничен по времени.

## Безопасность
- Не публикуйте API-токены в чате, репозитории, workflow inputs или логах.
- Не добавляйте execute tool в MCP manifest.
- Не используйте модельный аргумент `confirmed: true` как разрешение.
- Если запрос не подтверждён в защищённом GitHub Environment, карточка не создаётся.
