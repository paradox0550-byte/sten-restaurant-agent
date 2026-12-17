# Dumich COO — interface structure, phase one

Objective: a responsive command center for restaurant managers; fewer clicks to regular work and no duplicated or invented KPIs.

## Navigation
The existing 15 paths remain stable, including external deep links.

| Group | Routes |
| --- | --- |
| Working day | Home, tasks, ALEX |
| Business management | Finance, operations, people, guests, marketing, audits, communications |
| Analysis and knowledge | Analytics, documents |
| Administration | Organization and objects, integrations, settings |

Desktop: permanent, scrollable grouped navigation. Mobile: Home, Tasks, Finance, ALEX, More. More exposes every non-primary authorized route; integration navigation keeps the existing owner/admin rule used by the mobile drawer. Backend authorization is unchanged.

## Home
Object and period are explicit before calculating finances. Six finance KPIs use the operational journal only; accounting is a later stage. Execution counts reflect only the loaded matching board; they are not organization-wide totals. Unknown values remain unavailable rather than zero. ALEX may prepare a scoped analysis draft, but the user must send it. Direct links reach the working modules. No repeated dashboard summary.

## Page structure and styling
Finance and analytics use accessible in-page section links, avoiding rerender on section selection. Existing calculators, imports, journals, integration, task, document, guest and access workflows remain on their paths. Graphite palette is retained, with restrained mint accents, compact cards, tabular amounts, clear spacing and consistent page headings. Small-screen navigation is scrollable and all touch actions remain reachable.

## Release sequence
1. UI/navigation only, tested in fixture mode with a clearly labelled synthetic data preview. Keep API/Neon/Production unchanged; no database migration in this phase.
2. Separately approve the financial closing activation (migration 061, reviewed backup and live acceptance); set `financePeriodsEnabled: true` only with the server ready.

Global scope is not silently imposed on sources that have independent filters. Further page-specific interaction and live acceptance will follow after reviewing this layout.
