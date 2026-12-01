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
  `/file/verify` → `/file/upload-chunk` → `/file/merge` (chunks ≤ 10 MiB).

### AI Agent (Yukino)

- **One private agent per user**, embedded in-process through the
  `@yukino.js/yukino` package and living in an isolated workspace under
  `.yukino/chat/<uid>` (the id is reduced to a safe path segment so a crafted
  user id cannot traverse into another workspace); runtimes are created lazily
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
  `LoadSkill`, `AskUserQuestion`, MCP dispatch). Write/command tools (Bash,
  `EditFile`, `WriteFile`, worktree, teams, subagent spawning) are filtered
  out of both the advertised schemas and execution. Path reads are contained
  to the user's own workspace (symlink-aware), `WebFetch` is guarded by
  Yukino's public-URL assertion (no loopback/private/SSRF targets), and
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
- Conversation context (messages, active skills, permission mode) is persisted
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
| Database | PostgreSQL (default) or SQLite via Prisma 7 driver adapters (`@prisma/adapter-pg` / `@prisma/adapter-better-sqlite3`)                          |
| Cache    | Redis via ioredis — read-through cache for user info & session lists, degrades to the DB on Redis errors (in-memory store in tests)               |
| Agent    | [`@yukino.js/yukino`](https://github.com/hangtiancheng/yukino-code) embedded in the chat server (`AgentManager` / per-user `AgentSession` SDK)        |
| Tooling  | pnpm workspaces, ESLint (client), Biome (server), Vitest + node smoke scripts (server), Prettier                                                  |

## Getting Started

### Prerequisites

- **Node.js ≥ 24** (see `.nvmrc`) and **pnpm**
- **PostgreSQL** — required when `DATABASE_PROVIDER=pg` (default); a reachable instance (`DATABASE_URL`)
- **SQLite** — no external service when `DATABASE_PROVIDER=sqlite`; the database is a local file
- **Redis** — a reachable instance (`REDIS_URL`)

### Local development

```bash
pnpm install                              # installs both workspace packages

# 1. Backend
cd server
# create server/.env (see Configuration below), then apply migrations and run:
pnpm db:migrate                           # prisma migrate dev
pnpm dev                                  # tsx watch → listens on :8000

# SQLite mode (DATABASE_PROVIDER=sqlite in server/.env)
pnpm db:migrate                           # creates prisma-sqlite/dev.db from prisma-sqlite/migrations
pnpm dev

# 2. Frontend — from the repo root
cp client/.env.example client/.env        # VITE_API_URL=http://localhost:8000
pnpm --filter client dev                  # Vite dev server
```

## Configuration

### Backend — `server/.env`

| Variable                                                     | Default                                             | Description                                             |
| ------------------------------------------------------------ | --------------------------------------------------- | ------------------------------------------------------- |
| `PORT` / `HOST`                                              | `8000` / `0.0.0.0`                                  | Listen address                                          |
| `DATABASE_PROVIDER`                                          | `pg`                                                | Database backend: `pg` (PostgreSQL) or `sqlite`         |
| `DATABASE_URL`                                               | provider-dependent                                  | PostgreSQL connection string for `pg`; `file:` URL for `sqlite` (default `file:./prisma-sqlite/dev.db`) |
| `REDIS_URL`                                                  | `redis://localhost:6379`                            | Cache backend; empty string → in-memory (tests)         |
| `JWT_SECRET`                                                 | `yukino-chat-jwt-secret`                            | JWT signing secret — change in production               |
| `TOKEN_EXPIRE_HOURS`                                         | `336`                                               | Login token lifetime (14 days)                          |
| `CACHE_TTL_SECONDS`                                          | `300`                                               | Read-through cache entry TTL                            |
| `STATIC_AVATAR_DIR` / `STATIC_FILE_DIR` / `STATIC_CHUNK_DIR` | `./static/…`                                        | Upload directories (created on boot)                    |
| `SENTRY_LOG_DIR`                                             | `./logs`                                            | Frontend telemetry ingest dir (`POST /log`, JSONL)      |
| `AGENT_WS_MAX_MESSAGE_BYTES`                                 | `4194304`                                           | Max inbound frame size on `/agent/ws`                   |
| `AGENT_IDLE_MS`                                              | `1800000`                                           | Idle eviction for per-user agent runtimes (30 min)      |
| `AGENT_QUEUE_CAP`                                            | `8`                                                 | Prompt queue capacity per agent                         |
| `AGENT_INTERACTION_TIMEOUT_MS`                               | `300000`                                            | Timeout for pending permission/question prompts         |
| `YUKINO_AI_PROVIDER` / `YUKINO_CONFIG_PATH` | `ds-openai` / global config | Named provider and optional config path |
| `YUKINO_CODE_MODE` | inherited | CodeMode: `off`, `on` or `only` |
| `YUKINO_AI_PROTOCOL` / `_BASE_URL` / `_API_KEY` / `_MODEL` | _(empty)_ | Explicit provider field overrides |

The embedded agent uses `@yukino.js/yukino/sdk` and selects the named
`ds-openai` provider from `~/.yukino/config.yaml`. Set `YUKINO_AI_PROVIDER` to
select another provider or `YUKINO_CONFIG_PATH` for another configuration file.
`YUKINO_AI_*` fields override the selected provider. A complete base URL and model
also work without the config file.

The server inherits `code_mode`, memory, MCP, hooks and permission settings from
that file. `YUKINO_CODE_MODE=off|on|only` overrides CodeMode. CodeMode calls and
skill forks use the same read-only allowlist and per-user path containment as
direct tools. Workspace-local executable configuration is disabled; database
context is restored without replaying tools, and SDK sessions own cancellation
and resource disposal. No embedding/vector storage is currently used.

Run `pnpm -C server happy:fix` for type checking, formatting/lint fixes, the build
and all backend tests. With the local server running, `node server/tests/http-smoke.mjs`
and `node server/tests/ws-smoke.mjs` exercise HTTP and WebSocket flows.
`pnpm -C server test:live` strictly verifies a real model/CodeMode reply and its
read-only tool restrictions. It requires the running local server and makes an
LLM API call.

### Frontend — `client/.env`

| Variable       | Description                                                                                                                                  |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_API_URL` | Absolute backend origin (default `http://localhost:8000`, dev) or a same-origin path prefix (`/api`, behind Nginx in production)             |
| `VITE_WS_URL`  | Optional absolute `ws(s)://` override. Defaults to `VITE_API_URL` with the scheme swapped, or — for a relative prefix — the current page origin. |

## API Surface

All endpoints are `POST` unless noted. Every route except `/login`,
`/register`, `/user/update-password` and `/log` requires a JWT in the
`Authorization` header; admin routes additionally require `is_admin`.
`/login`, `/register` and `/user/update-password` are rate-limited per client
IP (10/10/5 requests per minute respectively; behind Nginx the real client IP
is read from `X-Forwarded-For`). `GET /health` is a public liveness probe and
`POST /log` ingests frontend telemetry batches (JSONL under `SENTRY_LOG_DIR`).

| Group       | Examples                                                                                                 |
| ----------- | -------------------------------------------------------------------------------------------------------- |
| `/user`     | `search-user`, `update-user-info`, `get-user-info`, `set-admin` (admin), `delete-users` (admin)          |
| `/group`    | `create-group`, `invite-group-members`, `leave-group`, `dismiss-group`, `delete-groups` (admin)          |
| `/session`  | `open-session`, `get-user-session-list`, `get-group-session-list`, `mark-session-read`, `delete-session` |
| `/contact`  | `apply-contact`, `pass-contact-apply`, `add-tag`, `black-contact`, `delete-contact`                      |
| `/message`  | `get-message-list`, `get-group-message-list`, `upload-file`, `upload-avatar`                             |
| `/file`     | `verify`, `upload-chunk`, `merge`                                                                        |
| `/chatroom` | `get-online-users`, `get-callers`                                                                        |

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
└── scripts/                   # repo utilities (bulk rename)
```

## Docker

Two images, strict frontend/backend separation:

| Image                        | Build                     | Responsibility                                                            |
| ---------------------------- | ------------------------- | ------------------------------------------------------------------------- |
| `nginx` (edge)               | `docker/nginx.Dockerfile` | Serves the built SPA; reverse-proxies `/api/*` → `app:8000` (prefix stripped) |
| `app` (backend)              | root `Dockerfile`         | Hono API + WebSockets + uploads; runs `prisma migrate deploy` on boot      |

```bash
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
- **`/user/update-password` is unauthenticated by design** (legacy
  forgot-password parity — no email/SMS verification exists). Anyone knowing a
  telephone number can reset that account's password (rate-limited to 5
  attempts per minute per IP). Front it with a verification step before
  exposing it publicly.
- **Redis is optional but recommended.** On Redis errors every cache read
  degrades to a DB miss instead of failing; with `REDIS_URL=""` the cache runs
  fully in memory (intended for tests).
- **Run migrations before booting a new version**: `pnpm db:deploy`
  (`prisma migrate deploy`). `DATABASE_PROVIDER` selects the schema and
  migration directory, so it must match the database in use.
- **The agent needs a provider** (`~/.yukino/config.yaml` or `YUKINO_AI_*`
  env) — without one the server runs fine but the assistant is unavailable.

## Scripts

Root (workspace):

```bash
pnpm --filter client <script>   # run a client script
pnpm --filter server <script>   # run a server script
```

Frontend (`client/`):

```bash
pnpm dev          # Vite dev server
pnpm build        # tsc -b && vite build
pnpm lint         # eslint .
pnpm format       # prettier
pnpm preview      # preview the production build
```

Backend (`server/`):

```bash
pnpm dev          # tsx watch src/index.ts (hot reload)
pnpm build        # generates Prisma clients, typechecks, then esbuild-bundles src/index.ts to dist/index.js
pnpm start        # node dist/index.js
pnpm test         # vitest run
pnpm typecheck    # tsc -b --noEmit
pnpm lint         # biome check .
pnpm db:migrate   # prisma migrate dev for DATABASE_PROVIDER (local development)
pnpm db:deploy    # prisma migrate deploy for DATABASE_PROVIDER (production)
pnpm prisma:generate  # regenerate PostgreSQL + SQLite clients
```

Server smoke tests run against a live server:

```bash
node server/tests/http-smoke.mjs   # register → login → session → message flow
node server/tests/ws-smoke.mjs     # /wss realtime flow
```

## License

Released under the MIT License (see the copyright headers in each source file).
