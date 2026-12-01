# Architecture Decision: ChatGPT-first DUMRAUF

- Status: accepted by product owner
- Date: 2026-12-01
- Decision: DUMRAUF remains a provider-neutral product with one canonical intelligence core, knowledge base, governance model and operational data contract. ChatGPT is the primary user-facing execution environment. Additional model providers (including Qwen and Claude) are future adapters, not separate products.

## Product requirements

1. The owner must not need to install, run or maintain Node.js or a private server.
2. The primary user experience should live in ChatGPT: instructions, skills, knowledge files, supported connected apps/tools, and approval-gated workflows.
3. The canonical source code and knowledge remain provider-neutral. Provider-specific packaging must not fork business rules or duplicate the canonical methodology.
4. Use native ChatGPT capabilities and supported connectors first. For external systems, use an existing authorized connector where available; otherwise clearly identify the missing integration boundary.
5. Do not describe a source as connected, live, continuously monitored or autonomous until an authenticated supported integration has been configured and tested against real data.
6. If a capability cannot run natively in ChatGPT (for example, unattended polling of an arbitrary private API), explain the limitation and offer the smallest managed integration option. Do not silently assume a user-operated Node.js service.
7. Qwen and Claude support is a later phase. Add provider adapters only after the ChatGPT-first workflow has passed acceptance tests; preserve the same tenant isolation, evidence rules, approval gates and audit contract.

## Important implementation distinction

The repository currently uses Node.js for CI, deterministic unit tests, validation and reproducible package builds. This is a developer/CI build requirement, not a requirement for the restaurant operator to install or operate Node.js.

The current provider-neutral runtime is an injected host contract. It does not itself supply production authentication, durable storage, live provider SDKs, a deployed API, or live iiko/POS/Google Forms polling. The ChatGPT OpenAPI file is a template with a placeholder server and no paths; it is not a deployed integration.

## ChatGPT-first delivery model

- Knowledge and behavioral layer: ChatGPT project/GPT instructions and attached versioned knowledge pack.
- Analysis layer: host-model reasoning plus deterministic calculations only where a supported execution tool is available.
- Data layer: supported ChatGPT connectors/apps and user-authorized file/report imports.
- Actions: only explicitly supported tools, with human approval for consequential operations.
- Recurrence: supported ChatGPT automation/scheduling only where the required source and action are available; no claim of always-on background execution from an ordinary chat.
- Evidence: source IDs, timestamps, tenant/site scope, freshness and data gaps remain visible. Missing data is never interpreted as zero or compliance.

## Acceptance criteria for “working in ChatGPT”

1. The current knowledge pack is installed and version traceable.
2. Core operational workflows can be invoked in ChatGPT and return structured, evidence-labelled results.
3. All eight daily-monitor domains can be evaluated from supplied or connected normalized observations.
4. Tenant/site isolation, missing-data behavior and approval gates pass tests.
5. Each claimed live connector has a successful authenticated read test and documented field mapping.
6. Daily reports and alerts are only called automated after a real scheduled workflow is configured and a delivery test succeeds.
7. A provider-neutral regression suite passes before enabling any additional model provider.

## Explicit non-goal

“100% inside ChatGPT” does not mean arbitrary private APIs can be polled continuously by the language model with no connector, permission or execution service. ChatGPT is the primary interface and reasoning host; external data access and unattended execution remain bounded by the platform's supported integrations.
