<div align="center">

# Yukino Chat

**A self-hosted, real-time chat platform — direct & group messaging, audio/video
calls, resumable file transfer, and a private AI coding agent per user.**

Built on a React 19 + Vite frontend and a Node.js/TypeScript backend (Hono +
Prisma), with the Yukino agent embedded in-process via
[`@yukino.js/yukino`](https://github.com/hangtiancheng/yukino-code).

![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6?logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-24-5FA04E?logo=nodedotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-FF4438?logo=redis&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-yellow)

</div>

---

## Overview

Yukino Chat is a full-stack instant-messaging server and web client, organised
as a pnpm workspace (`client/` + `server/`). It covers the core IM feature set
— accounts, contacts, groups, sessions, rich messages and WebRTC calls — and
goes one step further by hosting **Yukino**, an AI coding agent, as a
first-class chat participant. Every signed-in user gets their own isolated
agent workspace, streamed live into the conversation.

```
┌──────────────┐  static SPA   ┌──────────────┐  /api/* proxy  ┌─────────────────────────┐     ┌────────────┐
│   Browser    │ ────────────> │    Nginx     │ ─────────────> │   Chat Server (Node)    │ ──> │ PostgreSQL │
│  React 19    │ <──────────── │  edge (TLS)  │ <───────────── │   Hono + Prisma + ws    │ ──> │ Redis      │
└──────┬───────┘   index.html  └──────────────┘   HTTP + WS    └────────────┬────────────┘     └────────────
       │ /api/agent/ws                                                      │ embeds (in-process)
       V                                                          ┌──────────V────────────┐
┌──────────────┐                                                  │     AgentManager      │
│  Agent UI    │ <──────────────────────────────────────────────> │ 1 @yukino.js runtime  │
│  streaming   │                    JSON-RPC 2.0                  │      per user         │
└──────────────┘                                                  └───────────────────────┘
```

The frontend and backend are fully separated: Nginx serves the built SPA and
reverse-proxies every `/api/*` path (HTTP, WebSocket, uploads) to the Node
server, which exposes **only** the API — it never serves frontend files.

## Features

### Messaging

- **Direct & group conversations** with auto-created/restored sessions, unread
  counts, last-message previews and activity ordering.
- **Rich message types** — text, image, file, video, AV signaling and system
  notifications.
- **Rich composer** powered by TipTap, with streaming Markdown rendering
  (code, math, Mermaid diagrams) via Streamdown.
- **Contacts** with tags, custom note names, online presence, blacklists and
  keyword search across users and groups.

### Groups

- Create groups with initial members + a welcome message, invite/remove
  members, and a member list carrying join time and last-speak time.
- Configurable join modes (direct entry vs. approval), leave and dismiss flows.

### Calls & Files

- **Audio & video calls** — 1v1 and group mesh — signaled over the `/wss`
  channel; the server tracks call rooms and per-user busy state.
- **Chunked file uploads** with instant upload (dedup by hash) and resume:
  `/file/verify` → `/file/upload-chunk` → `/file/merge` (5 MiB per full chunk, 2 GiB per file).

### AI Agent (Yukino)

- **One private agent per user**, embedded in-process through the
  `@yukino.js/yukino` package and living in an isolated workspace under
  `.yukino/chat/<uid>` (invalid workspace identifiers are rejected); runtimes are created lazily
  and evicted after 30 minutes of idle time.
- **Connection lifecycle hardened for many users** (mirrors Yukino's own
  `remote` server): `/agent/ws` detaches on close/error and a 30 s ping/pong
  heartbeat terminates half-open sockets, so `connectionCount` actually returns
  to zero and idle eviction can reclaim each per-user handle (LLM client, MCP
  connections, registry, conversation) instead of leaking it. A failed agent
  init is not cached — the next message retries — and a library-side abort
  settles a pending permission prompt immediately rather than pinning the run
  until the interaction timeout. Degraded events (failed tools, retries,
  compaction, agent errors) are logged server-side as JSONL keyed by user.
- **Read-only tool policy for the multi-user host**: the agent only sees
  Yukino's read tools (`ReadFile`/`Glob`/`Grep`/`WebFetch`, task board,
  `LoadSkill`, `AskUserQuestion`, explicitly authorized MCP tools). Write/command tools (Bash,
  `EditFile`, `WriteFile`, worktree, teams, subagent spawning) are filtered
  out of both the advertised schemas and execution. Path reads are contained
  to the user's own workspace (symlink-aware), `WebFetch` is guarded by
  a public IP check with pinned connections on every redirect, and
  fork-mode skills run in read-only subagents — delegation is not a write
  escape hatch. LSP integration is deliberately not wired up.
- **Slash commands & skills** wired from the Yukino command registry:
  `/help`, `/status`, `/clear`, `/compact`, `/skills`, `/goal`, user commands
  (`~/.yukino/prompts`) and skills (`~/.yukino/skills`, `~/.agents/skills`)
  — inline skills run in-conversation, fork skills in a read-only subagent.
  Host-only commands (`/quit`, `/model`, `/resume`, …) are rejected.
- Live streaming of token deltas, thinking, tool calls and permission prompts
  over a dedicated `/agent/ws` socket using JSON-RPC 2.0; finalized replies
  are written back into the chat transcript as ordinary messages so they
  survive reloads and show up in session previews.
- Conversation context (messages and active skills) is persisted
  in the `agent_sessions` table (PostgreSQL or SQLite, per `DATABASE_PROVIDER`)
  and rehydrated across server restarts.
- Slash-command menu, permission gating and interactive question prompts in the
  composer.

### Operations

- **Admin console** (`/manager`) for user/group management: enable/disable,
  set admin, batch delete and status control.
- **Live cache dashboard** (`/dashboard`, admin-only) streaming Redis cache
  snapshots over `/dashboard/ws`, with key eviction from the UI.
- **Installable PWA** — add-to-home-screen with an auto-updating service
  worker.

## Tech Stack

| Layer    | Technology                                                                                                                                        |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend | React 19, Vite 8, TypeScript 6, Tailwind CSS v4, shadcn/ui, Zustand, TanStack Query/Form/Virtual, TipTap 3, Streamdown, react-router v7, Zod      |
| Backend  | Node.js 24, TypeScript, [Hono](https://hono.dev) (HTTP + WebSocket via `@hono/node-server`/`@hono/node-ws` + `ws`), Zod validation, bcryptjs, JWT |
| Database | PostgreSQL (default) or SQLite via Prisma 7 driver adapters (`@prisma/adapter-pg` / `@prisma/adapter-better-sqlite3`)                             |
| Cache    | Redis via ioredis — read-through cache for user info & session lists, degrades to the DB on Redis errors (in-memory store in tests)               |
| Agent    | [`@yukino.js/yukino`](https://github.com/hangtiancheng/yukino-code) embedded in the chat server (`AgentManager` / per-user `AgentSession` SDK)    |
| Tooling  | pnpm workspaces, ESLint (client), Biome (server), Vitest + node smoke scripts (server), Prettier                                                  |

## Getting Started

### Prerequisites

- **Node.js 24** (see `.nvmrc`) and **pnpm 12.10.1**
- **PostgreSQL** — required when `DATABASE_PROVIDER=pg` (default); a reachable instance (`DATABASE_URL`)
- **SQLite** — no external service when `DATABASE_PROVIDER=sqlite`; the database is a local file
- **Redis** is optional. Set `REDIS_URL=` for the in-memory cache.

### Local packages

The two `file:` dependencies must be built before installation. Use this layout
on the workstation and build host. The Compose builds also use these directories
as named build contexts.

```text
github/
  yukino-chat/
  yukino-code/packages/yukino/dist/lib/index.js
  yukino-code/packages/yukino/dist/lib/tools.js
  yukino-sentry/sentry/dist/index.js
```

Use the build instructions in each sibling repository. For an existing checkout
with dependencies installed, run `pnpm -C ../yukino-code/packages/yukino build`
and `pnpm -C ../yukino-sentry/sentry build` after changing their source.
Then rerun `pnpm install --frozen-lockfile` in Chat to refresh the local copies.
Review and regenerate the lockfile if package dependencies changed.

### Local development

From the workspace root, start with an empty SQLite database and no external
services. These commands keep existing environment files intact.

```bash
pnpm setup
if [ ! -e server/.env ]; then
  (umask 077
   printf 'DATABASE_PROVIDER=sqlite\nREDIS_URL=\nHOST=127.0.0.1\nJWT_SECRET=%s\n' "$(openssl rand -hex 32)" > server/.env)
fi
test -e client/.env || cp client/.env.example client/.env
pnpm db:deploy
pnpm dev
```

Open the Vite URL and register with a test phone number matching `1[3-9]`
followed by nine digits, a 3–10 character nickname and a password of at least
six characters and at most 72 UTF-8 bytes. There is no SMS verification.
The API defaults to `http://localhost:8000`. For PostgreSQL, use
[server/.env.example](server/.env.example), create the database and set
`DATABASE_PROVIDER=pg` and the matching URL before migrations. Prisma and the
API both reject mismatched URL schemes.

## Configuration

### Backend — `server/.env`

| Variable                                                     | Default                            | Description                                                                                             |
| ------------------------------------------------------------ | ---------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `PORT` / `HOST`                                              | `8000` / `0.0.0.0`                 | Listen address                                                                                          |
| `DATABASE_PROVIDER`                                          | `pg`                               | Database backend: `pg` (PostgreSQL) or `sqlite`                                                         |
| `DATABASE_URL`                                               | provider-dependent                 | PostgreSQL connection string for `pg`; `file:` URL for `sqlite` (default `file:./prisma-sqlite/dev.db`) |
| `REDIS_URL`                                                  | `redis://localhost:6379`           | Cache backend; empty string → in-memory (tests)                                                         |
| `JWT_SECRET`                                                 | Random in development              | Required in production, at least 32 characters                                                          |
| `TRUST_PROXY`                                                | `false`                            | Use the rightmost forwarded IP only behind a trusted reverse proxy                                      |
| `TURN_HOST` / `TURN_SECRET`                                  | empty                              | STUN hostname and optional shared coturn secret                                                         |
| `TURN_PORT` / `TURN_TTL_SECONDS`                             | `3478` / `86400`                   | Relay port and credential lifetime                                                                      |
| `TOKEN_EXPIRE_HOURS`                                         | `336`                              | Login token lifetime (14 days)                                                                          |
| `CACHE_TTL_SECONDS`                                          | `300`                              | Read-through cache entry TTL                                                                            |
| `STATIC_AVATAR_DIR` / `STATIC_FILE_DIR` / `STATIC_CHUNK_DIR` | `./static/…`                       | Upload directories (created on boot)                                                                    |
| `SENTRY_LOG_DIR`                                             | `./logs`                           | Frontend telemetry ingest dir (`POST /log`, JSONL)                                                      |
| `AGENT_WS_MAX_MESSAGE_BYTES`                                 | `4194304`                          | Max inbound frame size on `/agent/ws`                                                                   |
| `AGENT_IDLE_MS`                                              | `1800000`                          | Idle eviction for per-user agent runtimes (30 min)                                                      |
| `AGENT_QUEUE_CAP`                                            | `8`                                | Prompt queue capacity per agent                                                                         |
| `AGENT_INTERACTION_TIMEOUT_MS`                               | `300000`                           | Timeout for pending permission/question prompts                                                         |
| `YUKINO_AI_PROVIDER` / `YUKINO_CONFIG_PATH`                  | SDK default provider / global file | Optional named provider and YAML path                                                                   |
| `YUKINO_READONLY_MCP_TOOLS`                                  | empty                              | Exact SDK tool names separated by commas                                                                |
| `YUKINO_AI_PROTOCOL` / `_BASE_URL` / `_API_KEY` / `_MODEL`   | empty                              | Explicit provider field overrides                                                                       |

The embedded agent reads the SDK default provider, runtime preferences and skill
settings from `~/.yukino/config.yaml` at startup. Set `YUKINO_AI_PROVIDER` to
select a provider by name. An explicit `YUKINO_CONFIG_PATH` must exist. Without
a global file, supply a complete URL and model, or leave AI settings empty to
disable the assistant. Changing a configured endpoint or protocol requires an
explicit `YUKINO_AI_API_KEY`. Restart the server after editing the file.

Set `code_mode: { mode: "on", inline_budget: 12000 }` in YAML to enable CodeMode
and run the live CodeMode smoke test. The SDK default is `off`. CodeMode and
skill forks share the same read-only tools and per-user path checks as direct calls.
Chat fixes the permission mode to `default` and disables hooks, automatic memory,
team coordination and project-local executable settings.

Use a dedicated HOME with instructions and skills safe for every chat user.
MCP requires read-only service credentials and an explicit list of SDK tool names
such as `mcp__docs_search__query` for server `docs-search` and tool `query`.
Ambiguous and disabled server names are rejected. A fresh runtime resets transient
goals, permission grants and usage counters. Restoring database context does not
replay tools. Chat does not use an embedding store.

### Frontend — `client/.env`

| Variable       | Description                                                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `VITE_API_URL` | Absolute backend origin (default `http://localhost:8000`, dev) or a same-origin path prefix (`/api`, behind Nginx in production)                 |
| `VITE_WS_URL`  | Optional absolute `ws(s)://` override. Defaults to `VITE_API_URL` with the scheme swapped, or — for a relative prefix — the current page origin. |

## API Surface

Send JSON with `POST` except for multipart uploads and the GET routes below.
Public endpoints include `/login`, `/register`, `GET /health`, static assets
and telemetry (`HEAD` and `POST /log`). Send `Authorization: Bearer <token>`
on other POST requests. Admin operations also check the current database role.
Inspect the JSON `code` as well as HTTP status. A successful data request
returns `code: 200` and an empty list can be `null`. Telemetry uses HTTP 204.

Login and registration each allow 10 requests per minute per IP, password
changes 5 and telemetry 60. Most requests have a 1 MiB body limit.
`POST /user/update-password` requires the current session and the JSON fields
`current_password` and `password`. A successful change invalidates the login.
There is no public reset endpoint.

Each account has one active login. Signing in replaces the previous token and closes its WebSocket connections with code `4001`. Clients should return to the login screen on this code. Run the database migrations before upgrading. Existing users will need to sign in again.

| Group       | Examples                                                                                                 |
| ----------- | -------------------------------------------------------------------------------------------------------- |
| `/user`     | `search-user`, `update-user-info`, `get-user-info`, `set-admin` (admin), `delete-users` (admin)          |
| `/group`    | `create-group`, `invite-group-members`, `leave-group`, `dismiss-group`, `delete-groups` (admin)          |
| `/session`  | `open-session`, `get-user-session-list`, `get-group-session-list`, `mark-session-read`, `delete-session` |
| `/contact`  | `apply-contact`, `pass-contact-apply`, `add-tag`, `black-contact`, `delete-contact`                      |
| `/message`  | `get-message-list`, `get-group-message-list`, `upload-file`, `upload-avatar`                             |
| `/file`     | `verify`, `upload-chunk`, `merge`                                                                        |
| `/rtc`      | `ice` returns temporary ICE server configuration for the authenticated caller                            |
| `/chatroom` | `get-online-users`, `get-callers`                                                                        |

Direct messages require an active contact. Group history and membership lists
require membership. Only the owner can invite active friends. User search
matches an exact phone number or part of a nickname and masks returned numbers.
Administrators must dismiss groups before deleting their owner. Deleting a member
updates the remaining membership and member count in the same transaction.

Direct file uploads accept 50 MiB and avatars accept 5 MiB. For resumable
uploads, split the file into 5 MiB parts with a possibly shorter final part.
An empty file has one empty part. Hash each part with SHA-256, concatenate
the raw digests in index order, then SHA-256 the result and encode as hex.

1. Send `file_hash`, `ext_name` (1–10 alphanumeric characters) and numeric
   `chunk_cnt` to `/file/verify`. Use the returned URL when `uploaded` is true.
2. For each pending index send those hash and extension fields, `chunk_idx`
   (zero-based) and the binary `chunk` as multipart to `/file/upload-chunk`.
3. Send the verification fields plus `file_name` to `/file/merge`. A failed
   digest check discards corrupt parts. Reverify before retrying.

Static assets under `/static/avatars` and `/static/files` are served publicly
(through the edge they are reached at `/api/static/...`); upload **chunks are
never served** — only merged files.

WebSocket channels (all `GET`, JWT passed in the `token` query parameter;
through the Nginx edge they are reached at `/api/wss`, `/api/agent/ws` and
`/api/dashboard/ws`):

| Channel         | Purpose                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------- |
| `/wss`          | Main realtime channel — messages, presence, call signaling; `client_id` must match the token |
| `/agent/ws`     | Yukino agent streaming over JSON-RPC 2.0 (tokens, tools, permission/question prompts)        |
| `/dashboard/ws` | Admin-only: live cache snapshots + key eviction                                              |

## Project Structure

```
yukino-chat/
├── client/                    # React frontend (workspace package "client")
│   ├── src/
│   │   ├── pages/             # Routes: chat, session-list, contact-list, manager, dashboard, auth
│   │   ├── components/        # UI: composer, message bubbles, agent cards, dialogs, shadcn/ui
│   │   ├── store/             # Zustand stores: auth, ws, call, agent, dashboard, preferences
│   │   ├── service/           # HTTP client, schemas, queries, chunked upload
│   │   └── workers/           # file-hash web worker (instant-upload dedup)
│   └── vite.config.ts         # Tailwind v4, PWA, @yukino.js/sentry, sourcemap moves
├── server/                    # Node.js backend (workspace package "server")
│   ├── src/
│   │   ├── routes/            # HTTP route tables + ws-chat / ws-agent / ws-dashboard routes
│   │   ├── services/          # Domain logic: user, session, contact, group, message
│   │   ├── hub/               # ChatHub, MessagePipeline, CallManager, frame types
│   │   ├── agent/             # AgentManager, AgentRuntime, event adapter, RPC protocol, stores
│   │   ├── middleware/        # JWT auth, admin gate, CORS, per-IP rate limiting
│   │   ├── cache/             # Redis read-through cache (+ in-memory fallback)
│   │   ├── database/          # Prisma client
│   │   └── config/            # Zod-validated environment
│   ├── prisma/                # PostgreSQL schema + migrations
│   ├── prisma-sqlite/         # SQLite schema + migrations
│   └── tests/                 # Vitest units + http/ws smoke scripts
├── docker/                    # Nginx edge image + config template, entrypoint
├── deploy/                    # SSH release scripts, host templates and rollback tests
└── docs/OPERATIONS.md         # Provisioning, backup and recovery
```

## Docker

Two images, strict frontend/backend separation:

| Image           | Build                     | Responsibility                                                                |
| --------------- | ------------------------- | ----------------------------------------------------------------------------- |
| `nginx` (edge)  | `docker/nginx.Dockerfile` | Serves the built SPA; reverse-proxies `/api/*` → `app:8000` (prefix stripped) |
| `app` (backend) | root `Dockerfile`         | Hono API + WebSockets + uploads; runs `prisma migrate deploy` on boot         |

```bash
test -s ../yukino-sentry/sentry/dist/index.js
test -s ../yukino-code/packages/yukino/dist/lib/index.js
test -s ../yukino-code/packages/yukino/dist/lib/tools.js
# Generate once and keep the same secret for subsequent starts.
export JWT_SECRET="$(openssl rand -hex 32)"
docker compose up --build   # postgres + redis + app + nginx on http://localhost:8000
```

- **Nginx is the only published port** (`${HTTP_PORT:-8000}:80`). The browser
  loads the SPA from it and calls the API through the same origin under
  `/api/` (HTTP, WebSocket and `/api/static/*` uploads are all proxied, with
  `Upgrade` headers and hour-long read timeouts for the chat/agent sockets).
- The SPA is built with `VITE_API_URL=/api` (compose build arg), so the
  frontend works on any domain without a rebuild. Override the backend
  upstream with `YUKINO_API_UPSTREAM` (default `app:8000`).
- The `app` entrypoint runs `prisma migrate deploy` before starting the
  server. `DATABASE_PROVIDER` picks `prisma/schema.prisma` +
  `prisma/migrations` (`pg`, default) or `prisma-sqlite/schema.prisma` +
  `prisma-sqlite/migrations` (`sqlite`).
- **SQLite mode**: set `DATABASE_PROVIDER=sqlite` and
  `DATABASE_URL=file:/app/data/yukino-chat.db` (persisted on the `app-data`
  volume; keep it out of `prisma-sqlite/` so the baked-in migrations directory
  is not shadowed). The `postgres` service stays defined but goes unused —
  `docker compose stop postgres` to reclaim it. There is no data sync between
  the two providers; switching providers starts from that provider's own
  migration history.
- Uploads live in `/app/server/static` and telemetry JSONL in
  `/app/server/logs` (named volumes in compose).
- TLS terminates in front of the edge container (or extend
  `docker/nginx.conf.template` with a 443 server block and certificate
  mounts).

## Deployment Constraints

> **Read before exposing this to a public network.**

- **Single instance only.** The message hub is an in-process channel; the
  WebSocket connection table, call rooms, rate-limit buckets and the agent
  runtime registry all live in process memory. Messages routed to a user
  connected to another instance would never be delivered. Plan capacity for
  one instance.
- **No TLS out of the box.** The backend and the bundled Nginx edge both
  speak plain HTTP/WS. Terminate TLS at the edge (extend
  `docker/nginx.conf.template`, or put another gateway in front) for anything
  beyond an internal network.
- **Set `NODE_ENV=production` and a persistent `JWT_SECRET`.** An omitted
  development key changes on restart. Never record WebSocket URLs with tokens.
- **Review file exposure.** Anyone with the URL can retrieve a completed file.
  Chunk state is scoped by uploader. Apply storage quotas and retention on the host.
- **Redis is optional but recommended.** On Redis errors every cache read
  degrades to a DB miss instead of failing; with `REDIS_URL=""` the cache runs
  fully in memory (intended for tests).
- **Run migrations before booting a new version**: `pnpm db:deploy`
  (`prisma migrate deploy`). `DATABASE_PROVIDER` selects the schema and
  migration directory, so it must match the database in use.
- **The agent needs a provider** (`~/.yukino/config.yaml` or `YUKINO_AI_*`
  env) — without one the server runs fine but the assistant is unavailable.

## Scripts

Run `pnpm` at the workspace root to list scripts.

| Root command                          | Purpose                                                                               |
| ------------------------------------- | ------------------------------------------------------------------------------------- |
| `pnpm setup` or `pnpm bootstrap`      | Frozen install and generation of both Prisma clients                                  |
| `pnpm dev`                            | Run Vite and the API together. `dev:web` and `dev:api` start them separately          |
| `pnpm build`                          | Type-check and build both packages. Use `start` for the API and `preview` for the SPA |
| `pnpm typecheck` or `pnpm tc`         | Check application code, tests, scripts and deployment tools                           |
| `pnpm lint` / `pnpm lint:fix`         | ESLint on the client and Biome on the server                                          |
| `pnpm format:check` / `pnpm fmt`      | Check formatting or rewrite files                                                     |
| `pnpm test`                           | Run Node's TypeScript client tests and the Vitest server suite                        |
| `pnpm test:deploy`                    | Exercise release and rollback in temporary repositories with stubbed host services    |
| `pnpm check` or `pnpm verify`         | Generate, type-check, lint, check formatting, test, test deployment and bundle        |
| `pnpm fix`                            | Apply formatting and lint fixes, then run all checks                                  |
| `pnpm db:generate` / `pnpm db:status` | Generate both clients or inspect the selected database                                |
| `pnpm db:deploy` / `pnpm db:migrate`  | Apply existing migrations or author development migrations                            |
| `pnpm db:studio`                      | Open Prisma Studio                                                                    |
| `pnpm deploy:help`                    | Print single-host deployment options                                                  |

Use `pnpm -C client check` or `pnpm -C server check` to check one package.
Use `pnpm -C client test:watch` or `pnpm -C server test:watch` during development.

### Integration checks

Use a disposable running server. These tests create accounts and groups and
exercise login limits. Allow a minute between runs on the same instance.
`SMOKE_BASE` defaults to `http://localhost:8000`.

- `pnpm test:http` covers account, contact, group, session and permission flows.
- `pnpm test:ws` covers realtime chat, calls, login revocation and the assistant.
  Configure a provider for SDK initialization. The default command is `/help`.
  Set `SMOKE_REPLY` only with a deterministic provider to check an actual reply.
- `pnpm test:smoke` runs WebSocket then HTTP checks.
- `pnpm test:live` requires an enabled CodeMode provider and makes a billable
  model request. It is excluded from `pnpm check`.

See [the deployment guide](deploy/README.md) and [operations runbook](docs/OPERATIONS.md)
for host setup, migration checks, backup and recovery.

## License

MIT, as declared in the workspace manifests.
