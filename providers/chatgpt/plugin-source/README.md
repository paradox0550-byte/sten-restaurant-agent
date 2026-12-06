# DUMICH AI — ChatGPT plugin source

This directory is the repository-controlled source package for the DUMICH AI ChatGPT plugin. The installed plugin is a deployment artifact; edit these files in GitHub and rebuild rather than editing Plugin Creator directly. The product is DUMICH AI; ALEX is the digital management colleague. The internal plugin identifier `sten-ai` is retained for compatibility.

## 28 core skills and optional integrations

The optional YouGile integration has its own `skills/yougile/SKILL.md` and setup guide in `docs/chatgpt-mcp-connector-setup-ru.md`. It is packaged separately from the 28 core management skills and preserves explicit human approval before task creation.

- general — Общие запросы и безопасный выбор режима
- finance — Финансы ресторана
- excel — Excel и табличные данные
- operations — Операционное управление
- people — HR и персональные данные
- marketing — Маркетинг ресторана
- procurement — Закупки и поставщики
- fire_safety — Пожарная безопасность
- bar_wine — Бар и алкоголь
- labor_law — Трудовое право
- occupational_safety — Охрана труда
- compliance — Санитария и комплаенс
- staff_management — Управление персоналом
- franchise — Франчайзинг
- iiko_inventory — iiko и складской учет
- brand_strength — Сила бренда
- process_architecture — Архитектура процессов
- opening_and_governance — Открытие и управление объектом
- accountability — Ответственность и исполнение
- secretary — Секретарь руководителя
- management — Ситуационное управление
- document-analysis — Анализ документов
- financial-reconciliation — Сверка банка, POS и ОФД
- management-decisions — Управленческие решения
- restaurant-finance — Финансовый анализ ресторана
- dumrauf-core-knowledge — Базовая база знаний DUMICH AI
- dumrauf-director — Основной управляющий агент
- marketing-report-analysis — Анализ выгрузок Яндекса и Google

## Non-negotiable principles
- No source = No fact
- Calculation before interpretation
- Missing is not zero
- Evidence over confidence
- Источники, формулы, ограничения и неизвестные данные должны быть видимы
- Не заявлять о подключении к iiko, банку, ОФД или другим системам без действующего инструмента

## Verification
The package contains 28 core SKILL.md files plus the optional YouGile integration SKILL.md. A skill file is not proof of successful end-to-end testing. Test coverage and maturity must be reported only from reproducible checks.

## Privacy
Do not include client documents, bank statements, payroll, personal data, secrets, tokens or infrastructure configuration in the package.

## Compatibility note
The internal plugin identifier in plugin.json is retained for compatibility with the existing installed integration. The public product identity and display name are DUMICH AI.
