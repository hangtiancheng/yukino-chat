# Single-host deployment

Run from a clean Chat checkout on the workstation. Install the dependencies
of both [sibling packages](../README.md#local-packages) there first. Use
Node 24 and pnpm 12.10.1 on both machines. The existing Ubuntu host needs
Git, tar, diff, curl, flock, systemd, Nginx and SQLite. Configure the host
separately before the first release.

The three TypeScript files run as native ES modules. `deploy.ts` builds
the release locally and uploads it with `remote.ts` to a temporary directory.
The host runs the latter under an exclusive lock with
`/root/.local/node24/bin/node`. Run `pnpm test:deploy` to exercise `test.ts`
locally without SSH.

## Host configuration

The files in `templates/` mirror the single host as of 2026-12-27. Compare
them with the installed files after host changes. Replace host addresses,
secrets, the Certbot account and renewal timestamps before saving any updates.
Never copy certificates, keys, databases or backups into this directory.

| Template under `templates/` | Host file |
| --- | --- |
| `root.env.example`, `server.env.example` | `/root/yukino-chat/.env`, `/root/yukino-chat/server/.env` |
| `systemd/yukino-chat.service` | `/etc/systemd/system/yukino-chat.service` |
| `nginx/nginx.conf` | `/etc/nginx/nginx.conf` |
| `nginx/conf.d/yukino-chat.conf.template` | `/etc/nginx/conf.d/yukino-chat.conf` |
| `coturn/turnserver.conf.template` | `/etc/turnserver.conf` |
| `firewalld/public.xml` | `/etc/firewalld/zones/public.xml` |
| `docker/daemon.json` | `/etc/docker/daemon.json` |
| `letsencrypt/renewal/ip.conf.example` | `/etc/letsencrypt/renewal/<public-host>.conf` |

Review these settings before reusing the snapshot. Global Nginx lists TLS
1.0 and 1.1, while the site specifies TLS 1.2 and 1.3. The API inherits
access logging, so WebSocket query tokens may appear in logs. The unit
leaves `NODE_ENV` unset and the server file omits `TRUST_PROXY`.
The local SPA build overrides the host's Vite values with `/api` and an
empty WebSocket URL.

Keep SSH aliases in `~/.ssh/config`. Verify the server host key before the
first release. Set `DEPLOY_HOST` to the alias in your shell. The script uses
the HostName from `ssh -G` for TLS unless `DEPLOY_PUBLIC_HOST` is set.
Do not commit rendered files, connection details or credentials.

- Copy `templates/server.env.example` to `server/.env` only on initial setup.
  Keep the existing secret in the repository root's ignored `.env` on the
  server. Both files must be root-owned with mode 600. Keep database and
  listener settings in `server/.env` only. The unit loads the root file
  before starting Prisma and Node. Generate a signing key once with
  `openssl rand -hex 32` and store it as `JWT_SECRET` in the root file.
  The release preflight requires at least 32 characters. Rotation invalidates
  existing logins. Keep `TRUST_PROXY=true` only behind the loopback proxy.
  Leave `DATABASE_URL` and `STATIC_*_DIR` unset for the backup layout.
- Resolve every placeholder in the root environment file before use.
  Set `TURN_HOST` to the public address and `TURN_PRIVATE_IP` to the
  relay interface address in the coturn template. Use the same independent
  `TURN_SECRET` in both files. The host allows TCP and UDP 3478 and UDP
  49160–49259 for relays.
- Install `templates/systemd/yukino-chat.service` under `/etc/systemd/system/`
  after reviewing paths and backing up the current unit. Run
  `systemctl daemon-reload`, restart the service and verify
  `curl -fsS http://127.0.0.1:8001/health` before deploying.
- Issue the certificate on the host using Certbot's webroot at
  `/var/www/html`. For an IP certificate use the shortlived profile,
  enable automatic renewal and configure a deploy hook to run
  `nginx -t && systemctl reload nginx`. The renewal example is documentation
  only. Certbot owns the actual account, renewal file and keys.
- Review the Nginx site template against the host. Render only the public
  host variable so Nginx variables such as `$uri` survive. Keep the output
  outside the checkout. Back up the existing site before installing it,
  then run `nginx -t` before reloading. Verify `certbot renew --dry-run`.
- The global Nginx, Docker and firewalld files are references. Preserve
  unrelated services and rules. Allow 80 for ACME, 443 for HTTPS and 8000
  for old links. The backend stays on loopback port 8001.

```bash
: "${DEPLOY_PUBLIC_HOST:?set the certificate host}"
export DEPLOY_PUBLIC_HOST
envsubst '${DEPLOY_PUBLIC_HOST}' < deploy/templates/nginx/conf.d/yukino-chat.conf.template
```

## Release

Run `pnpm check` locally. Check the [migration preflight](../docs/OPERATIONS.md#55-database-migrations)
before upgrading an existing database. Manage installed systemd and Nginx files
separately. The release script leaves them untouched.

1. The workstation builds the SDK and Sentry from the local sibling
   working trees. Review their changes before releasing. The pushed-branch
   check applies only to Chat. A frozen install refreshes the local
   `file:` packages before building the server (including Prisma clients)
   and the SPA.
2. Git transfers Chat revisions including manifests, lockfile and migrations.
   A separate `release.tgz` carries `client/dist`, `server/dist` and each
   sibling's `package.json` and `dist`. It excludes source maps, environment
   files and `node_modules`.
3. The host validates the staged release before stopping the service. It
   creates or updates `../yukino-code/packages/yukino` and
   `../yukino-sentry/sentry` beside the checkout. Reserve the package
   manifests and build directories there for deployment. No sibling clone
   or manual SDK upload is required.
4. Changes to either sibling, even at the same Chat revision, or to
   dependency inputs trigger `pnpm install --frozen-lockfile --prod --filter server`
   on the host. This installs native modules for Linux. The host swaps in
   the compiled server, applies SQLite migrations and starts the service
   when a backend update is needed.

```bash
: "${DEPLOY_HOST:?set the SSH alias}"
./deploy/deploy.ts "$DEPLOY_HOST"
```

SSH keys are preferred. Optional environment variables are `DEPLOY_PASSWORD`,
`DEPLOY_USER`, `DEPLOY_PORT`, `DEPLOY_BRANCH`, `DEPLOY_REPO_PATH` and
`DEPLOY_PUBLIC_HOST`. Run `./deploy/deploy.ts --help` for flags. The account needs
root access. Defaults assume the checkout at `/root/yukino-chat` on main.
The local HEAD must equal the pushed branch. Git bundles transfer only
missing commits (or the full history when the local repository lacks the
remote revision). Uncommitted files and overlapping deployments stop the
release.

Plan a maintenance window for backend updates. The service stops for the
snapshot, any dependency installation and migration. Frontend-only releases
use SQLite's online backup API and leave the service running. Verification
checks the backend and compares the HTTPS index and entry bundle through
local Nginx with certificate verification enabled. Check public reachability
separately from outside the host.

## Recovery

The server prints a private backup directory under `/root/backups`.
It contains the old revision, runtime environment, backend bundle, uploads,
web root and any existing sibling manifests and builds. The SQLite snapshot is in the archive for backend releases
and beside it as `dev.db` for frontend-only releases. Protect these backups
as secrets and monitor free space. Archive older copies off-host.

On failure the script attempts to restore the old checkout, dependencies,
build outputs and web root. A failed migration restores the stopped database
and sidecars. After a successful migration the database is retained to avoid
discarding new writes. Review the rollback plan for every migration. If the previous
backend cannot run on the new schema, stop writes and reconcile the snapshot
before manual recovery. A power loss or SIGKILL requires manual recovery.
