# DUMICH Graphite Intelligence — frontend

This is a dependency-free browser interface for the DUMICH AI app shell.

## Run locally

From the repository root, start a static HTTP server:

```bash
python3 -m http.server 4173
```

Open `http://localhost:4173/frontend/`.

The interface currently implements:
- Responsive dashboard shell for desktop, tablet and mobile.
- Canonical navigation labels and paths from the approved app-shell architecture.
- ALEX workspace layout with explicit unavailable states for chat, history and files.
- Empty states for all business metrics and operational data.

No API, authentication, business data, agent execution or external integrations are connected. This frontend intentionally does not generate demo KPI values or simulated ALEX replies.

The app uses the shared styles in `design-system/` and adds only layout-specific styles in `frontend/styles.css`.
