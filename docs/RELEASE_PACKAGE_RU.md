# DUMICH AI 1.0.5 — пакет релиза

**Статус:** подготовка релиза. Публикация выполняется только после успешных проверок точного release commit.

## Что входит в поставку

### 1. ChatGPT plugin package
- Канонический исходник: `providers/chatgpt/plugin-source/`.
- Сборка: `npm run build:chatgpt-plugin`.
- Архив: `dist/dumich-ai-chatgpt-plugin.tar.gz`.
- Внутри пакета — `SOURCE_REVISION.txt` с точным commit SHA.
- Включает 27 канонических навыков и reference-файлы, собранные из единой базы знаний.
- Предназначен для обновления существующего приватного ChatGPT-плагина. Внутренний plugin ID `sten-ai` сохраняется для совместимости.

### 2. ChatGPT Project knowledge pack
- Источники: `providers/chatgpt/knowledge-pack/` и `providers/chatgpt/project-instructions-ru.md`.
- Архив: `dist/dumich-ai-knowledge-pack-1.0.5.zip`.
- Это отдельный набор контекста для ChatGPT Project, не исполняемый плагин и не серверная интеграция.

### 3. Контрольные файлы
- `SHA256SUMS.txt` — контрольные суммы артефактов.
- `CONTENTS.txt` — перечень файлов релизной поставки.

## Бренд и совместимость
- Продукт: **DUMICH AI**.
- Цифровой коллега: **ALEX**.
- Позиционирование: **AI Management Partner**.
- Первая специализация: **HoReCa**.
- Внутренний plugin ID `sten-ai`, skill IDs, пути навыков, API и интеграционные контракты сохраняются.
- Пользовательский плагин обновляется поверх существующей приватной установки; текущая аудитория и доступы не меняются.

## Проверки допуска
1. Сверить версии package, package manifest, methodology manifest и обоих plugin manifests.
2. Установить зависимости.
3. Проверить Evidence Registry и formal proof graph.
4. Проверить package manifest и ChatGPT Project pack.
5. Выполнить secret scan.
6. Выполнить полный набор автоматических тестов.
7. Собрать knowledge pack и ChatGPT plugin archive.
8. Проверить точную ревизию в SOURCE_REVISION.txt, состав архивов и SHA-256.
9. Убедиться, что GitHub Release содержит четыре ожидаемых Assets.
10. Только после проверки артефакта обновить существующий пользовательский плагин через Plugin Creator.

## Опубликованный релиз
- GitHub Release: https://github.com/paradox0550-byte/sten-restaurant-agent/releases/tag/v1.0.5
- Release workflow run: https://github.com/paradox0550-byte/sten-restaurant-agent/actions/runs/47526996166
- Release tag commit: `ac3e0af8822831bd29e819723242b09e880c48f6`.
- 225/225 автоматических тестов пройдены; Evidence Registry, formal proof graph, package validation, Project pack validation, secret scan, обе сборки и контрольные суммы успешны.
- Assets: `dumich-ai-chatgpt-plugin.tar.gz`, `dumich-ai-knowledge-pack-1.0.5.zip`, `SHA256SUMS.txt`, `CONTENTS.txt`.

## Состояние установленного пользовательского плагина
- Plugin ID: `sten-ai` (сохранён для совместимости).
- Version: `1.0.5`.
- Scope / discoverability: `USER` / `PRIVATE`.
- SOURCE_REVISION: `a54dc09f37ed010381e2054db4a69bcc0fd9fa39`.
- Сохранены 27 основных навыков и отдельный YouGile integration skill.

## Изменения версии 1.0.5
- Завершён переход пользовательского интерфейса и метаданных на бренд DUMICH AI.
- ALEX закреплён как цифровой управленческий коллега.
- Обновлены описания продукта и позиционирование AI Management Partner.
- Сохранены 27 skill IDs, внутренний plugin ID и интеграционная совместимость.
- Исправлен release workflow: сборка использует актуальные имена архивов DUMICH AI, сверяет версии всех манифестов и включает proof validation и ChatGPT Project validation.
- Изменения не затрагивают Expert Intelligence Core, методологию, расчётные модули, Evidence Registry, API или интеграционные контракты.

## Ограничения
Успешные тесты подтверждают только проверенные автоматизированные сценарии. Они не являются юридическим заключением, аудитом production-инфраструктуры или гарантией экспертной корректности всех управленческих выводов. Не включать клиентские документы, банковские выписки, персональные данные, токены и секреты в поставку.
