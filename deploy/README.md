# VPS deployment foundation

These files prepare the private database layer only. They do **not** deploy a usable DUMRAUF application yet: the repository still needs a production HTTP API host and persistent runtime adapters.

## On the VPS
1. Install a supported Ubuntu LTS release and Docker Engine with the Compose plugin.
2. Clone the approved repository revision.
3. Copy `.env.example` to `.env` on the VPS.
4. Generate a long unique PostgreSQL password and set it in `.env`. Never commit or send this file.
5. Run `docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d` from the repository root.
6. Verify database health with `docker compose -f deploy/docker-compose.yml ps`.

Before the first run, place the environment file at `deploy/.env` (or adjust the command to the chosen deployment layout). The Compose file intentionally does not publish port 5432 to the host or internet.

## Important
- Do not expose PostgreSQL publicly.
- Configure encrypted off-host backups and test restore before storing business data.
- Do not add real API keys to GitHub files, commit messages, issues, or logs.
- The API service, reverse proxy, TLS, migrations, monitoring and durable runtime adapters are still to be implemented.
