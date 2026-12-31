import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Hono } from "hono";
import { z } from "zod";
import { bindBody, fileOf } from "../common/body.js";
import { ok, paramError } from "../common/envelope.js";
import { env } from "../config/env.js";
import type { AppEnv } from "../hono-env.js";

const CHUNK_BYTES = 5 * 1024 * 1024;
const MAX_BYTES = 2 * 1024 ** 3;
const MAX_COUNT = Math.ceil(MAX_BYTES / CHUNK_BYTES);
const identity = z.object({
  file_hash: z
    .string()
    .regex(/^[a-f0-9]{64}$/i)
    .toLowerCase(),
  ext_name: z
    .string()
    .regex(/^[a-z0-9]{1,10}$/i)
    .toLowerCase(),
});
const manifest = identity.extend({ chunk_cnt: z.number().int().min(1).max(MAX_COUNT) });
const part = identity.extend({
  chunk_idx: z
    .string()
    .regex(/^(0|[1-9]\d{0,2})$/)
    .transform(Number)
    .pipe(z.number().max(MAX_COUNT - 1)),
});
const merge = manifest.extend({ file_name: z.string().min(1).max(255) });
type Identity = z.infer<typeof identity>;
const filename = (id: Identity) => id.file_hash + "." + id.ext_name;
const chunkDir = (user: string, id: Identity) =>
  path.join(env.STATIC_CHUNK_DIR, user, filename(id));
const finalPath = (id: Identity) => path.join(env.STATIC_FILE_DIR, filename(id));
const url = (id: Identity) => "/static/files/" + filename(id);

async function existingSize(id: Identity) {
  try {
    return (await stat(finalPath(id))).size;
  } catch (err) {
    if (err instanceof Error && "code" in err && err.code === "ENOENT") return null;
    throw err;
  }
}

// Match the worker: SHA-256 of the ordered, binary SHA-256 digests.
// Hold at most one part in memory and publish only the verified file.
async function assemble(dir: string, id: z.infer<typeof merge>) {
  await mkdir(env.STATIC_FILE_DIR, { recursive: true });
  const tmp = path.join(env.STATIC_FILE_DIR, "." + randomUUID() + ".part");
  const file = await open(tmp, "wx");
  try {
    const digest = createHash("sha256");
    let size = 0;
    try {
      for (let index = 0; index < id.chunk_cnt; index++) {
        const chunk = await readFile(path.join(dir, "chunk-" + index));
        size += chunk.length;
        if (
          size > MAX_BYTES ||
          chunk.length > CHUNK_BYTES ||
          (index < id.chunk_cnt - 1 && chunk.length !== CHUNK_BYTES) ||
          (index > 0 && chunk.length === 0)
        ) {
          await rm(dir, { recursive: true, force: true });
          return null;
        }
        digest.update(createHash("sha256").update(chunk).digest());
        await file.writeFile(chunk);
      }
    } finally {
      await file.close();
    }
    if (digest.digest("hex") !== id.file_hash) {
      // Corrupt parts must not be offered as resumable on the next attempt.
      await rm(dir, { recursive: true, force: true });
      return null;
    }
    await rename(tmp, finalPath(id));
    await rm(dir, { recursive: true, force: true });
    return size;
  } catch (err) {
    if (err instanceof Error && "code" in err && err.code === "ENOENT") return existingSize(id);
    throw err;
  } finally {
    await rm(tmp, { force: true });
  }
}

export function registerFileRoutes(app: Hono<AppEnv>) {
  app.post("/file/verify", async (c) => {
    const parsed = manifest.safeParse(await bindBody(c));
    if (!parsed.success) return paramError(c, "invalid file metadata");
    const id = parsed.data;
    if ((await existingSize(id)) !== null)
      return ok(c, "file already uploaded", { uploaded: true, url: url(id) });
    const entries = new Set(await readdir(chunkDir(c.get("uuid"), id)).catch(() => []));
    const pending = Array.from({ length: id.chunk_cnt }, (_, index) => index).filter(
      (index) => !entries.has("chunk-" + index),
    );
    return ok(c, "success", { uploaded: false, pending_chunks: pending });
  });
  app.post("/file/upload-chunk", async (c) => {
    const form = await c.req.parseBody().catch(() => null);
    const meta = part.safeParse(form);
    const chunk = fileOf(form?.chunk);
    if (
      !meta.success ||
      !chunk ||
      chunk.size > CHUNK_BYTES ||
      meta.data.chunk_idx * CHUNK_BYTES + chunk.size > MAX_BYTES
    )
      return paramError(c, "invalid chunk");
    const id = meta.data;
    const dir = chunkDir(c.get("uuid"), id);
    await mkdir(dir, { recursive: true });
    const tmp = path.join(dir, randomUUID());
    try {
      await writeFile(tmp, new Uint8Array(await chunk.arrayBuffer()), { flag: "wx" });
      await rename(tmp, path.join(dir, "chunk-" + id.chunk_idx));
    } finally {
      await rm(tmp, { force: true });
    }
    return ok(c, "chunk uploaded");
  });
  app.post("/file/merge", async (c) => {
    const parsed = merge.safeParse(await bindBody(c));
    if (!parsed.success) return paramError(c, "invalid merge metadata");
    const id = parsed.data;
    const size = (await existingSize(id)) ?? (await assemble(chunkDir(c.get("uuid"), id), id));
    if (size === null) return paramError(c, "missing or invalid chunks, retry upload");
    return ok(c, "merge successful", {
      url: url(id),
      file_name: id.file_name,
      file_size: String(size),
    });
  });
}
