# Marketing integrations — read-only foundation

Status: adapter framework and API surface are implemented. No live Google/Yandex OAuth connection is included yet.

## Supported providers

- `ga4`
- `google_search_console`
- `google_ads`
- `yandex_metrika`
- `yandex_webmaster`
- `yandex_direct`

## Runtime wiring

The host application constructs provider adapters and injects them into `createMarketingService({ adapters, connectionStore })`, then passes that service to `createDumraufApiHandler({ pool, env, marketingService })`.

Each adapter implements:

```js
{
  async getReport({ tenantId, accountId, from, to, dimensions, metrics }) {
    // Fetch provider data using server-held credentials.
    // Return { metrics, dimensions?, currency?, retrievedAt?, status?, warnings? }.
  }
}
```

The service validates tenant and date range, selects only an explicitly registered provider adapter, and normalizes source provenance. The API exposes GET-only report endpoints. A missing adapter returns `503 marketing_not_configured`.

## Read-only security requirements before production

1. Use dedicated least-privilege read-only accounts/scopes wherever provider APIs support them.
2. Keep OAuth client secrets and refresh tokens in a server-side secret manager/encrypted credential store; never expose tokens to the model or commit them.
3. Enforce a provider-specific allowlist of report/read methods. Do not rely on HTTP method alone as a complete authorization boundary.
4. Bind account IDs to the authenticated tenant on the server. Never trust a model-supplied tenant ID or arbitrary account ID.
5. For Google Ads and Yandex Direct, use provider account roles and a strict read-only method allowlist; their API access token alone does not guarantee read-only behavior.
6. Log provider, tenant, account, requested period, result status and request ID; never log tokens or raw personal data.
7. Test each adapter against official API responses and compare totals with the provider UI before marking a connection `connected`.

## API endpoints

- `GET /v1/marketing/connections`
- `GET /v1/marketing/ga4/report`
- `GET /v1/marketing/gsc/report`
- `GET /v1/marketing/google-ads/report`
- `GET /v1/marketing/metrika/report`
- `GET /v1/marketing/webmaster/report`
- `GET /v1/marketing/direct/report`

Report query parameters: `accountId`, `from`, `to`, optional comma-separated `dimensions` and `metrics`.

## Current boundary

This foundation does not claim that external accounts are connected. Provider-specific OAuth flows, credential persistence, pagination, quota/retry handling, metric mapping and live API contract tests are the next implementation milestone. The Intelligence Core is not modified.
