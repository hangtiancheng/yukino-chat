#!/usr/bin/env node
// Uploaded alone. deploy.ts runs this under flock on the host.
import { execFile } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

const exec = promisify(execFile);
const db = "server/prisma-sqlite/dev.db";
const service = "yukino-chat.service";
const healthUrl = "http://127.0.0.1:8001/health";
const read = (path: string) => readFileSync(path, "utf8");
const remove = (path: string) => rmSync(path, { recursive: true, force: true });
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

export async function deploy(
  args: string[],
  { upload = import.meta.dirname, site = "/var/www/yukino-chat", backups = "/root/backups" } = {},
) {
  const [repo, branch, old, head, host] = args;
  check(repo && branch && old && head && host, "Missing release arguments");
  process.chdir(repo);
  let interrupted = false;
  let recovering = false;
  const interrupt = () => {
    interrupted = true;
  };
  const signals = ["SIGHUP", "SIGINT", "SIGTERM"] as const;
  function ensureRunning() {
    if (interrupted && !recovering) throw new Error("Release interrupted");
  }
  async function run(command: string, ...args: string[]) {
    ensureRunning();
    const { stdout, stderr } = await exec(command, args, { maxBuffer: 64 * 1024 * 1024 });
    if (stderr) process.stderr.write(stderr);
    return stdout.trim();
  }
  const git = (...args: string[]) => run("git", ...args);
  const unit = (action: string) => run("systemctl", action, service);
  const property = (key: string) => run("systemctl", "show", service, "-p", key, "--value");
  async function checkTree() {
    check(
      (await git("rev-parse", "HEAD")) === old &&
        !(await git("status", "--porcelain", "--untracked-files=normal")),
      "Remote checkout changed",
    );
  }
  async function health(url: string, ...flags: string[]) {
    const body = await run(
      "curl",
      "--noproxy",
      "*",
      "--connect-timeout",
      "3",
      "--max-time",
      "6",
      "-fsS",
      ...flags,
      url,
    );
    check(body === '{"status":"ok"}', "Health check failed");
  }
  check(
    (await git("rev-parse", "--show-toplevel")) === repo &&
      (await git("branch", "--show-current")) === branch,
    "Wrong checkout",
  );
  check((await property("WorkingDirectory")) === join(repo, "server"), "Wrong service directory");
  await unit("is-active");
  check(
    (await property("EnvironmentFiles")).includes(repo + "/.env "),
    "Install the systemd unit first",
  );
  const rootEnv = read(".env"),
    serverEnv = read("server/.env");
  check(/^JWT_SECRET=.{32,}$/m.test(rootEnv), "JWT_SECRET needs at least 32 characters");
  check(/^DATABASE_PROVIDER=sqlite$/m.test(serverEnv), "Expected SQLite");
  check(
    !/^\s*(export\s+)?(DATABASE_URL|STATIC_.*_DIR)\s*=/m.test(rootEnv + "\n" + serverEnv),
    "Custom data paths require a matching backup plan",
  );
  check(
    statSync(db).size &&
      statSync("server/static").isDirectory() &&
      lstatSync(site).isDirectory() &&
      statSync(join(site, "index.html")).isFile(),
    "Missing runtime data or site",
  );
  await run("nginx", "-t");
  await checkTree();
  if (old !== head) {
    await git("fetch", "--no-tags", join(upload, "update.bundle"), "HEAD");
    check((await git("rev-parse", "FETCH_HEAD")) === head, "Bundle revision mismatch");
  }
  const changed = (path: string) =>
    git(
      "diff",
      "--no-renames",
      "--name-only",
      old,
      head,
      "--",
      path,
      "package.json",
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      "client/package.json",
      ".npmrc",
      "patches",
    );
  const serverChanged = await changed("server");
  const manifestsChanged = await changed("server/package.json");

  const mask = process.umask(0o077);
  mkdirSync(backups, { recursive: true });
  const snapshot = mkdtempSync(
    join(
      backups,
      "yukino-chat-" +
        new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-") +
        ".",
    ),
  );
  console.log("[deploy] backup:", snapshot);
  writeFileSync(join(snapshot, "revision"), old + "\n");
  const archive = join(snapshot, "files.tar.gz");
  const stage = mkdtempSync(join(dirname(repo), ".yukino-deploy."));
  const release = join(stage, "release");
  const dist = join(release, "client/dist");
  const sdk = "yukino-code/packages/yukino";
  const sentry = "yukino-sentry/sentry";
  const siblings = [sdk, sentry].flatMap((pkg) => [pkg + "/package.json", pkg + "/dist"]);
  const saved = new Map<string, string | undefined>();
  const databaseFiles: string[] = [];
  // Numbered slots keep sibling paths outside the checkout from escaping staging.
  function save(path: string) {
    const dest = join(stage, "old-" + saved.size);
    const exists = lstatSync(path, { throwIfNoEntry: false });
    if (exists) renameSync(path, dest);
    saved.set(path, exists ? dest : undefined);
  }
  async function differs(file: string, installed: string) {
    if (!existsSync(installed)) return true;
    try {
      await run("diff", "-qr", join(release, file), installed);
      return false;
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === 1) return true;
      throw error;
    }
  }
  let web = "",
    stopped = false,
    updated = false,
    migrating = false;
  for (const signal of signals) process.on(signal, interrupt);
  try {
    web = mkdtempSync(site + ".deploy.");
    mkdirSync(release);
    await run(
      "tar",
      "--no-same-owner",
      "--no-same-permissions",
      "-xzf",
      join(upload, "release.tgz"),
      "-C",
      release,
    );
    check(!(await run("find", release, "-type", "l", "-print", "-quit")), "Symlink in release");
    for (const file of [
      "server/dist/index.js",
      sdk + "/dist/lib/index.js",
      sdk + "/dist/lib/tools.js",
      sentry + "/dist/index.js",
    ]) {
      const info = statSync(join(release, file));
      check(info.isFile() && info.size, "Invalid artifact: " + file);
    }
    for (const [pkg, name] of [
      [sdk, "@yukino.js/yukino"],
      [sentry, "@yukino.js/sentry"],
    ] as const) {
      check(
        JSON.parse(read(join(release, pkg, "package.json"))).name === name,
        "Invalid package: " + pkg,
      );
    }
    // Changes in either file: dependency are independent of the Chat Git revision.
    const replacements: string[] = [];
    for (const file of siblings) {
      if (await differs(file, join("..", file))) replacements.push(file);
    }
    const deps =
      manifestsChanged || replacements.length > 0 || !existsSync("server/node_modules/.bin/prisma");
    const backend = deps || serverChanged || (await differs("server/dist", "server/dist"));
    const asset = read(join(dist, "index.html")).match(/\/assets\/index-[a-zA-Z0-9_-]+\.js/)?.[0];
    check(asset && statSync(join(dist, asset)).size, "Missing entry asset");
    const next = join(web, "new");
    await run("cp", "-a", dist, next);
    await run("chown", "-R", "root:www-data", next);
    await run("chmod", "-R", "u=rwX,g=rX,o=", next);
    await checkTree();
    const files = [".env", "server/.env", "server/dist", "server/static"];
    if (backend) {
      stopped = true;
      await unit("stop");
      for (const file of readdirSync(dirname(db)))
        if (file.startsWith(basename(db))) databaseFiles.push(join(dirname(db), file));
      files.push(...databaseFiles);
    } else {
      const { backup, DatabaseSync } = await import("node:sqlite");
      const connection = new DatabaseSync(db, { readOnly: true });
      try {
        await backup(connection, join(snapshot, "dev.db"));
      } finally {
        connection.close();
      }
    }
    const previous = siblings.filter((file) => existsSync(join("..", file)));
    await run(
      "tar",
      "-czf",
      archive,
      ...files,
      "-C",
      dirname(site),
      basename(site),
      "-C",
      dirname(repo),
      ...previous,
    );
    writeFileSync(join(backups, "LATEST_YUKINO_CHAT_BACKUP"), snapshot + "\n");
    process.umask(0o022);
    if (old !== head) {
      updated = true;
      await git("reset", "--hard", head);
    }
    for (const file of replacements) {
      const target = join("..", file);
      mkdirSync(dirname(target), { recursive: true });
      save(target);
      renameSync(join(release, file), target);
    }
    if (deps) {
      for (const path of ["node_modules", "client/node_modules", "server/node_modules"]) save(path);
      await run("pnpm", "install", "--frozen-lockfile", "--prod", "--filter", "server");
    }
    if (backend) {
      save("server/dist");
      renameSync(join(release, "server/dist"), "server/dist");
      migrating = true;
      await run("env", "DATABASE_PROVIDER=sqlite", "pnpm", "-C", "server", "db:deploy");
      migrating = false;
      await unit("start");
      for (let retry = 0; retry < 30; retry++) {
        try {
          await health(healthUrl);
          break;
        } catch {
          ensureRunning();
          await sleep(1000);
        }
      }
    }
    await health(healthUrl);
    await unit("is-active");
    ensureRunning();
    save("client/dist");
    renameSync(dist, "client/dist");
    renameSync(site, join(web, "previous"));
    renameSync(next, site);
    const https = ["--resolve", host + ":443:127.0.0.1"];
    await health("https://" + host + "/api/health", ...https);
    for (const file of ["/index.html", asset]) {
      const output = join(stage, "download");
      await run(
        "curl",
        "--noproxy",
        "*",
        "--max-time",
        "10",
        "-fsS",
        ...https,
        "-o",
        output,
        "https://" + host + file,
      );
      check(readFileSync(output).equals(readFileSync(join(site, file))), "HTTPS content mismatch");
    }
    ensureRunning();
    console.log("[deploy] verified", head);
  } catch (error) {
    console.error("[deploy] failed, recovery files:", snapshot);
    recovering = true;
    try {
      if (web && existsSync(join(web, "previous"))) {
        if (existsSync(site)) renameSync(site, join(web, "failed"));
        renameSync(join(web, "previous"), site);
      }
      if (stopped) await unit("stop");
      if (updated) await git("reset", "--keep", old);
      for (const [path, previous] of saved) {
        remove(path);
        if (previous) renameSync(previous, path);
      }
      // After a successful migration the new backend may have accepted writes.
      if (migrating) {
        for (const suffix of ["-wal", "-shm", "-journal"]) rmSync(db + suffix, { force: true });
        await run("tar", "-xzf", archive, ...databaseFiles);
      }
      if (stopped) {
        await unit("reset-failed").catch(() => {});
        await unit("start");
      }
    } catch (recovery) {
      throw new AggregateError([error, recovery], "Manual recovery required: " + stage + " " + web);
    }
    if (web) remove(web);
    remove(stage);
    throw error;
  } finally {
    process.umask(mask);
    for (const signal of signals) process.off(signal, interrupt);
  }
  remove(web);
  remove(stage);
}

if (
  import.meta.main ??
  (process.argv[1] && import.meta.filename === realpathSync(process.argv[1]))
) {
  process.env.PATH = "/root/.local/node24/bin:" + process.env.PATH;
  process.env.npm_config_better_sqlite3_binary_host =
    "https://registry.npmmirror.com/-/binary/better-sqlite3";
  await deploy(process.argv.slice(2));
}
