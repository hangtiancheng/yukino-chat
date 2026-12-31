import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, expect, it } from "vitest";
import { env } from "../src/config/env.js";
import type { AppEnv } from "../src/hono-env.js";
import { registerFileRoutes } from "../src/routes/file-routes.js";

const app = new Hono<AppEnv>();
app.use("*", async (c, next) => {
  c.set("uuid", c.req.header("user") ?? "Alice");
  await next();
});
registerFileRoutes(app);

const original = { STATIC_FILE_DIR: env.STATIC_FILE_DIR, STATIC_CHUNK_DIR: env.STATIC_CHUNK_DIR };
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "chat-upload-"));
  env.STATIC_CHUNK_DIR = join(root, "parts");
  env.STATIC_FILE_DIR = join(root, "files");
});
afterEach(async () => {
  Object.assign(env, original);
  await rm(root, { recursive: true, force: true });
});

function manifest(...chunks: string[]) {
  const hash = createHash("sha256");
  for (const chunk of chunks) hash.update(createHash("sha256").update(chunk).digest());
  return {
    file_hash: hash.digest("hex"),
    file_name: "test.txt",
    ext_name: "txt",
    chunk_cnt: chunks.length,
  };
}
async function post(path: string, body: object, user = "Alice") {
  const res = await app.request("/file/" + path, {
    method: "POST",
    headers: { user },
    body: body instanceof FormData ? body : JSON.stringify(body),
  });
  const result: unknown = await res.json();
  return result;
}
function upload(id: ReturnType<typeof manifest>, index: number, value: string) {
  const data = new FormData();
  data.set("chunk_idx", String(index));
  data.set("file_hash", id.file_hash);
  data.set("ext_name", id.ext_name);
  data.set("chunk", new Blob([value]));
  return post("upload-chunk", data);
}
it("isolates partial uploads and assembles out-of-order chunks in index order", async () => {
  const part = "A".repeat(5 * 1024 * 1024);
  const id = manifest(part, "end");
  expect(await upload(id, 1, "end")).toMatchObject({ code: 200 });
  expect(await post("verify", id)).toMatchObject({ data: { pending_chunks: [0] } });
  expect(await post("verify", id, "Bob")).toMatchObject({ data: { pending_chunks: [0, 1] } });
  expect(await post("merge", id)).toMatchObject({ code: 400 });
  await upload(id, 0, part);
  expect(await post("merge", id, "Bob")).toMatchObject({ code: 400 });
  const merged = await post("merge", id);
  expect(merged).toMatchObject({ code: 200, data: { file_size: String(part.length + 3) } });
  expect(await post("merge", id)).toEqual(merged);
  expect(await readFile(join(env.STATIC_FILE_DIR, id.file_hash + ".txt"), "utf8")).toBe(
    part + "end",
  );
  expect(await post("verify", id)).toMatchObject({ data: { uploaded: true } });
});
it("discards corrupt data and publishes only verified content on retry", async () => {
  const id = manifest("ok");
  await upload(id, 0, "corrupt");
  expect(await post("merge", id)).toMatchObject({ code: 400 });
  expect(await readdir(env.STATIC_FILE_DIR)).toEqual([]);
  expect(await post("verify", id)).toMatchObject({ data: { pending_chunks: [0] } });
  await upload(id, 0, "ok");
  expect(await post("merge", id)).toMatchObject({ code: 200 });
});
it("rejects invalid counts, oversized parts, malformed paths and short interior parts", async () => {
  const id = manifest("a", "b");
  for (const chunk_cnt of [0, -1, 1.5, 411, undefined]) {
    expect(await post("merge", { ...id, chunk_cnt })).toMatchObject({ code: 400 });
  }
  expect(await post("verify", { ...id, ext_name: "../txt" })).toMatchObject({ code: 400 });
  expect(await upload(id, 0, "a".repeat(5 * 1024 * 1024 + 1))).toMatchObject({ code: 400 });
  expect(await upload(id, 410, "x")).toMatchObject({ code: 400 });
  await upload(id, 0, "a");
  await upload(id, 1, "b");
  expect(await post("merge", id)).toMatchObject({ code: 400 });
  expect(await post("verify", id)).toMatchObject({ data: { pending_chunks: [0, 1] } });
});
it("round trips an empty file as one empty chunk", async () => {
  const id = manifest("");
  await upload(id, 0, "");
  expect(await post("merge", id)).toMatchObject({ code: 200, data: { file_size: "0" } });
});
