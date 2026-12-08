# DUMICH Graphite Intelligence — frontend

## Local preview

Requires Node.js 18 or newer. From the repository root:

```bash
node frontend/preview-server.mjs
```

Open `http://127.0.0.1:4173/`. The preview server serves the frontend and shared design-system files and falls back to the app shell for the approved client-side routes, so refreshing a route also works.

To use another port:

```bash
PORT=8080 node frontend/preview-server.mjs
```

## Current scope

- Responsive dashboard shell for desktop, tablet and mobile.
- Canonical navigation labels and paths from the approved app-shell architecture.
- ALEX workspace layout with explicit unavailable states for chat, history and files.
- Empty states for all business metrics and operational data.

No API, authentication, business data, agent execution or external integrations are connected. The interface does not generate demo KPI values or simulated ALEX replies.

The app uses the shared styles in `design-system/` and adds layout-specific styles in `frontend/styles.css`.
