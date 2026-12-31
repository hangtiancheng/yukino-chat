#!/usr/bin/env node
// Real Git bundles, tar archives and SQLite databases. Host services are stubs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { packRelease } from "./deploy.ts";
import { deploy } from "./remote.ts";

const read = (path: string) => readFileSync(path, "utf8");
const write = writeFileSync;
const mkdir = (path: string) => mkdirSync(path, { recursive: true });
const db = "server/prisma-sqlite/dev.db";

function stub(tool: string, args: string[]) {
  const root = process.env.FIXTURE!;
  const fail = process.env.FAIL;
  const action = args.at(-1)!;
  switch (tool) {
    case "systemctl":
      appendFileSync(join(root, "events"), args[0] + "\n");
      if (args.includes("WorkingDirectory")) console.log(root + "/repo/server");
      if (args.includes("EnvironmentFiles")) console.log(root + "/repo/.env (ignore_errors=no)");
      break;
    case "pnpm":
      if (args[0] === "install") {
        assert.deepEqual(args, ["install", "--frozen-lockfile", "--prod", "--filter", "server"]);
        assert(existsSync("../yukino-code/packages/yukino/dist/lib/tools.js"));
        assert.equal(read("../yukino-sentry/sentry/dist/index.js"), "sentry");
        appendFileSync(join(root, "events"), "install\n");
        mkdir("node_modules");
        mkdir("server/node_modules/.bin");
        write("server/node_modules/.bin/prisma", "test");
        write("node_modules/version", "new");
        if (fail === "install") process.exitCode = 1;
      } else if (action === "db:deploy") {
        assert.equal(process.env.DATABASE_PROVIDER, "sqlite");
        if (fail === "migrate") {
          write(db, "broken");
          write(db + "-wal", "broken");
          process.exitCode = 1;
        }
      } else throw new Error("Unexpected pnpm command");
      break;
    case "curl": {
      const path = new URL(action).pathname;
      if (path.endsWith("/health")) console.log('{"status":"ok"}');
      else {
        const output = args[args.indexOf("-o") + 1]!;
        write(
          output,
          fail === "asset" && path.startsWith("/assets/") ? "stale" : read(root + "/site" + path),
        );
      }
      break;
    }
    case "nginx":
    case "chown":
      break;
    default:
      throw new Error("Unexpected tool " + tool);
  }
}

async function testRelease(root: string) {
  const { DatabaseSync } = await import("node:sqlite");
  process.chdir(root);
  process.env.FIXTURE = root;
  process.env.PATH = root + "/bin:" + process.env.PATH;
  const repo = join(root, "repo"),
    upload = join(root, "upload"),
    site = join(root, "site"),
    backups = join(root, "backups");
  const local = join(root, "local/chat");
  const sdk = "yukino-code/packages/yukino";
  const sentry = "yukino-sentry/sentry";
  const sdkBuild = join(root, "local", sdk);
  const sentryBuild = join(root, "local", sentry);
  for (const path of [
    "bin",
    upload,
    site,
    local + "/client/dist/assets",
    local + "/server/dist",
    sdkBuild + "/dist/lib",
    sentryBuild + "/dist",
    sentry + "/dist",
  ])
    mkdir(path);
  for (const tool of ["systemctl", "pnpm", "curl", "chown", "nginx"])
    symlinkSync(import.meta.filename, "bin/" + tool);
  write(sdkBuild + "/package.json", JSON.stringify({ name: "@yukino.js/yukino" }));
  write(sdkBuild + "/dist/lib/tools.js", "sdk");
  write(sdkBuild + "/dist/lib/index.js", "index");
  write(sentryBuild + "/package.json", JSON.stringify({ name: "@yukino.js/sentry" }));
  write(sentryBuild + "/dist/index.js", "sentry");
  write(sentry + "/dist/index.js", "old");
  write(sentry + "/package.json", "old");
  write(sentry + "/keep", "unrelated");
  write(local + "/client/dist/index.html", "/assets/index-test.js");
  write(local + "/client/dist/assets/index-test.js", "bundle");
  write(local + "/client/dist/assets/index-test.js.map", "excluded");
  write(local + "/server/dist/.env", "excluded");
  const pack = () => packRelease(local, join(upload, "release.tgz"));
  pack();
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
  function commit(message: string) {
    git("add", ".");
    git("commit", "-qm", message);
    return git("rev-parse", "HEAD");
  }
  function init(path: string, version: string) {
    git("init", "-qb", "main", path);
    process.chdir(path);
    git("config", "user.email", "test@example.invalid");
    git("config", "user.name", "Test");
    git("config", "commit.gpgsign", "false");
    write(".gitignore", "dist/\n.env\nnode_modules/\n*.db\nstatic/\n");
    mkdir("server");
    write("server/app", version);
    return commit("first");
  }
  const outputs = [
    "node_modules/version",
    "client/dist/index.html",
    "server/dist/index.js",
    site + "/index.html",
  ];
  function runtime() {
    process.chdir(repo);
    for (const path of [
      "node_modules",
      "server/static",
      "server/dist",
      "server/prisma-sqlite",
      "client/dist",
    ])
      mkdir(path);
    for (const file of outputs) write(file, "old");
    write(".env", "JWT_SECRET=" + "x".repeat(32));
    write("server/.env", "DATABASE_PROVIDER=sqlite");
    const conn = new DatabaseSync(db);
    conn.exec("CREATE TABLE sample(id INT)");
    conn.close();
    copyFileSync(db, "../original");
  }
  let old = init("source", "v1");
  git("clone", "-q", ".", repo);
  write("server/app", "v2");
  write("pnpm-lock.yaml", "");
  const head = commit("next");
  const bundle = join(upload, "update.bundle");
  git("bundle", "create", bundle, "HEAD", "^" + old);
  runtime();
  async function release(mode: string) {
    process.env.FAIL = mode;
    await deploy([repo, "main", old, head, "example.invalid"], { upload, site, backups });
  }
  await assert.rejects(release("missing"), /server\/dist\/index.js/);
  assert(!read("../events").includes("stop"));
  write(local + "/server/dist/index.js", "new");
  pack();
  for (const mode of ["install", "migrate", "asset"]) {
    write("../events", "");
    await assert.rejects(release(mode), {
      message:
        mode === "asset"
          ? /HTTPS content mismatch/
          : mode === "install"
            ? /install --frozen-lockfile/
            : /db:deploy/,
    });
    assert.equal(git("rev-parse", "HEAD"), old);
    assert.equal(read("../events").trim().split("\n").at(-1), "start");
    assert.deepEqual(readFileSync(db), readFileSync("../original"));
    assert(!existsSync(db + "-wal"));
    assert(!existsSync("../" + sdk + "/package.json"));
    assert(!existsSync("../" + sdk + "/dist"));
    assert(!existsSync("server/node_modules"));
    assert.equal(read("../" + sentry + "/dist/index.js"), "old");
    assert.equal(read("../" + sentry + "/package.json"), "old");
    for (const file of outputs) assert.equal(read(file), "old");
    console.log("PASS rollback after", mode);
  }
  async function verify() {
    await release("success");
    assert.equal(git("rev-parse", "HEAD"), head);
    assert.equal(read("server/dist/index.js"), "new");
    assert.equal(read("server/app"), "v2");
    assert(!existsSync("server/dist/.env"));
    assert(!existsSync(site + "/assets/index-test.js.map"));
    assert.equal(read("../" + sentry + "/keep"), "unrelated");
    assert.equal(read("../" + sdk + "/dist/lib/tools.js"), read(sdkBuild + "/dist/lib/tools.js"));
    assert.equal(read(site + "/index.html"), read(local + "/client/dist/index.html"));
  }
  await verify();
  old = head;
  write("../events", "");
  await verify();
  assert(!read("../events").includes("stop"));
  const snapshot = read(backups + "/LATEST_YUKINO_CHAT_BACKUP").trim();
  const copy = new DatabaseSync(snapshot + "/dev.db", { readOnly: true });
  assert.deepEqual(copy.prepare("SELECT * FROM sample").all(), []);
  copy.close();
  console.log("PASS release and redeploy");
  write(sdkBuild + "/dist/lib/tools.js", "sdk-v2");
  pack();
  write("../events", "");
  await assert.rejects(release("asset"), /HTTPS content mismatch/);
  assert.equal(read("../" + sdk + "/dist/lib/tools.js"), "sdk");
  await verify();
  assert(read("../events").includes("install"));
  console.log("PASS SDK-only update and rollback");
  process.chdir(root);
  rmSync(repo, { recursive: true });
  old = init(repo, "legacy");
  git("-C", "../source", "bundle", "create", bundle, "HEAD");
  runtime();
  await verify();
  console.log("PASS unrelated history");
}

if (process.env.FIXTURE && basename(process.argv[1]!) !== "test.ts") {
  stub(basename(process.argv[1]!), process.argv.slice(2));
} else {
  const cwd = process.cwd();
  const root = realpathSync(mkdtempSync(join(tmpdir(), "yukino-release-")));
  try {
    await testRelease(root);
  } finally {
    process.chdir(cwd);
    rmSync(root, { recursive: true, force: true });
  }
}
