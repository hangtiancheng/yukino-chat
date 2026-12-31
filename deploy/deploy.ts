#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { realpathSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const root = join(import.meta.dirname, "..");
const password = process.env.DEPLOY_PASSWORD;
const env = { ...process.env };
delete env.DEPLOY_PASSWORD;

function run(cmd: string, args: string[], capture = false, extra: NodeJS.ProcessEnv = {}) {
  const result = spawnSync(cmd, args, {
    cwd: root,
    encoding: "utf8",
    env: { ...env, ...extra },
    stdio: ["ignore", capture ? "pipe" : "inherit", "inherit"],
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${cmd} failed (${result.signal ?? result.status})`);
  return result.stdout?.trim() ?? "";
}

const packages = ["yukino-code/packages/yukino", "yukino-sentry/sentry"];

export function packRelease(checkout: string, archive: string) {
  execFileSync(
    "tar",
    [
      "--exclude=.sourcemaps",
      "--exclude=*.map",
      "--exclude=._*",
      "--exclude=.DS_Store",
      "--exclude=.env",
      "--exclude=.env.*",
      "--exclude=node_modules",
      "-czf",
      archive,
      "-C",
      checkout,
      "client/dist",
      "server/dist",
      "-C",
      join(checkout, ".."),
      ...packages.flatMap((pkg) => [pkg + "/package.json", pkg + "/dist"]),
    ],
    { env: { ...env, COPYFILE_DISABLE: "1" } },
  );
}

export function buildRelease(archive: string) {
  for (const pkg of packages) run("pnpm", ["-C", join(root, "..", pkg), "build"]);
  // Refresh the workspace's file: copies before type checking and bundling.
  run("pnpm", ["install", "--frozen-lockfile"]);
  run("pnpm", ["-C", "server", "build"]);
  run("pnpm", ["-C", "client", "build"], false, { VITE_API_URL: "/api", VITE_WS_URL: "" });
  packRelease(root, archive);
}

function main() {
  if (process.argv.slice(2).some((arg) => arg === "--password" || arg.startsWith("--password=")))
    throw new Error("Use an SSH key or DEPLOY_PASSWORD instead of a command-line password");
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      host: { type: "string" },
      user: { type: "string" },
      port: { type: "string", default: env.DEPLOY_PORT ?? "22" },
      branch: { type: "string", default: env.DEPLOY_BRANCH ?? "main" },
      "repo-path": { type: "string", default: env.DEPLOY_REPO_PATH ?? "/root/yukino-chat" },
      "public-host": { type: "string", default: env.DEPLOY_PUBLIC_HOST },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(`Usage: ./deploy/deploy.ts [host] [user] [--host HOST] [--user USER] [--port PORT]
  [--branch BRANCH] [--repo-path PATH] [--public-host HTTPS_HOST]
Defaults: root, port 22, main, /root/yukino-chat. Set DEPLOY_HOST or pass a host.
Use an SSH key or DEPLOY_PASSWORD. See deploy/README.md.`);
    return;
  }
  if (positionals.length > 2) throw new Error("Passwords are not accepted on the command line");
  const host = values.host ?? positionals[0] ?? env.DEPLOY_HOST ?? "";
  const user = values.user ?? positionals[1] ?? env.DEPLOY_USER ?? "root";

  const { branch, port, "repo-path": repo } = values;
  const hostname = /^[a-z0-9][a-z0-9.-]*$/i;
  if (!hostname.test(host) || !/^[a-z_][a-z0-9_-]*$/i.test(user))
    throw new Error("Invalid SSH or public host/user");
  if (!/^\d+$/.test(port) || +port < 1 || +port > 65535) throw new Error("Invalid SSH port");
  if (
    !/^\/(?:[\w.-]+\/)*[\w.-]+$/.test(repo) ||
    repo.split("/").some((p) => p === ".." || p === ".")
  )
    throw new Error("Invalid repository path");
  if (!/^[\w][\w./-]*$/.test(branch)) throw new Error("Invalid branch");
  const publicHost =
    values["public-host"] ??
    run("ssh", ["-G", "-T", "-p", port, user + "@" + host], true).match(/^hostname (\S+)$/m)?.[1];
  if (!publicHost || !hostname.test(publicHost))
    throw new Error("Set DEPLOY_PUBLIC_HOST to the certificate host");
  const git = (...args: string[]) => run("git", args, true);
  git("check-ref-format", "--branch", branch);
  const head = git("rev-parse", "HEAD");
  function checkTree() {
    if (git("status", "--porcelain", "--untracked-files=all") || git("rev-parse", "HEAD") !== head)
      throw new Error("Commit or stash local changes before deploying");
  }
  checkTree();
  if (git("ls-remote", "--exit-code", "origin", "refs/heads/" + branch).split(/\s/)[0] !== head)
    throw new Error("HEAD does not match the pushed branch");

  const temp = mkdtempSync(join(tmpdir(), "yukino-deploy-"));
  const auth: NodeJS.ProcessEnv = {};
  const target = user + "@" + host;
  const flags = [
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    "ConnectTimeout=15",
    "-o",
    "ServerAliveInterval=15",
    "-o",
    "NumberOfPasswordPrompts=1",
  ];
  const ssh = (command: string, capture = true) =>
    run("ssh", ["-T", "-p", port, ...flags, target, command], capture, auth);
  let remote: string | undefined;
  try {
    if (password) {
      const askpass = join(temp, "askpass");
      writeFileSync(askpass, "#!/bin/sh\nprintf '%s\\n' \"$DEPLOY_PASSWORD\"\n", { mode: 0o700 });
      Object.assign(auth, {
        SSH_ASKPASS: askpass,
        SSH_ASKPASS_REQUIRE: "force",
        DISPLAY: env.DISPLAY || ":0",
        DEPLOY_PASSWORD: password,
      });
    } else flags.push("-o", "BatchMode=yes");
    const old = ssh(`cd '${repo}' && git rev-parse HEAD`);
    if (!/^[a-f0-9]{40}$/.test(old)) throw new Error("Invalid remote revision");
    const files: string[] = [];
    if (old !== head) {
      const bundle = join(temp, "update.bundle");
      let hasOld = true;
      try {
        git("cat-file", "-e", old + "^{commit}");
      } catch {
        hasOld = false;
      }
      git("bundle", "create", bundle, ...(hasOld ? ["HEAD", "^" + old] : ["HEAD"]));
      files.push(bundle);
    }
    const archive = join(temp, "release.tgz");
    buildRelease(archive);
    checkTree();
    files.push(archive, join(import.meta.dirname, "remote.ts"));
    const path = ssh("mktemp -d /tmp/yukino-deploy.XXXXXXXXXX");
    if (!/^\/tmp\/yukino-deploy\.[a-zA-Z0-9]{10}$/.test(path))
      throw new Error("Invalid staging directory");
    remote = path;
    run("scp", ["-q", "-P", port, ...flags, ...files, target + ":" + path + "/"], false, auth);
    ssh(
      `flock -n -F /run/lock/yukino-chat.deploy /root/.local/node24/bin/node '${path}/remote.ts' '${repo}' '${branch}' '${old}' '${head}' '${publicHost}'`,
      false,
    );
    console.log(`Deployed ${head} and verified HTTPS`);
  } finally {
    try {
      if (remote) ssh(`rm -rf -- '${remote}'`);
    } catch {
      console.warn("[deploy] Could not remove temporary upload directory:", remote);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }
}

if (
  import.meta.main ??
  (process.argv[1] && import.meta.filename === realpathSync(process.argv[1]))
) {
  try {
    main();
  } catch (error) {
    console.error("[deploy]", error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
