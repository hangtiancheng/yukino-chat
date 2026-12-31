import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { z } from "zod";

it("keeps group ownership, membership, active phones and session state consistent", async () => {
  const directory = await mkdtemp(join(tmpdir(), "chat-membership-"));
  const database = join(directory, "test.db");
  vi.stubEnv("DATABASE_PROVIDER", "sqlite");
  vi.stubEnv("DATABASE_URL", "file:" + database);
  vi.stubEnv("REDIS_URL", "");
  try {
    const migrations = join(import.meta.dirname, "../prisma-sqlite/migrations");
    const sqlite = new DatabaseSync(database);
    try {
      const entries = await readdir(migrations, { withFileTypes: true });
      for (const folder of entries
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort()) {
        sqlite.exec(await readFile(join(migrations, folder, "migration.sql"), "utf8"));
      }
    } finally {
      sqlite.close();
    }
    const { createDeps, shutdownDeps } = await import("../src/deps.js");
    const { createApp } = await import("../src/app.js");
    const deps = createDeps();
    try {
      await deps.users.ensureYukinoUser();
      const { app } = createApp(deps);
      async function post(url: string, token: string, body: object = {}, code = 200) {
        const res = await app.request(url, {
          method: "POST",
          headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const response = z
          .object({ code: z.number(), message: z.string(), data: z.unknown().optional() })
          .parse(await res.json());
        expect(response.code, url + " " + response.message).toBe(code);
        return response.data;
      }
      async function register(phone: string) {
        const [, auth] = await deps.users.register(phone, "pass1234", "Tester");
        if (!auth) throw new Error("Registration failed");
        return { id: auth.user_info.uuid, token: auth.token };
      }
      const admin = await register("13700000000");
      const owner = await register("13700000001");
      const member = await register("13700000002");
      const other = await register("13700000003");
      const group = z
        .object({ uuid: z.string() })
        .parse(await post("/group/create-group", owner.token, { name: "Test", add_mode: 0 }));
      const id = { group_id: group.uuid };
      await post("/user/delete-users", admin.token, { uuid_list: [owner.id] }, 403);
      await deps.db.userInfo.update({ where: { uuid: admin.id }, data: { isAdmin: 1 } });
      await post("/user/delete-users", admin.token, { uuid_list: [owner.id] }, 400);
      await Promise.all(
        [member, other].map((u) => post("/group/enter-group-directly", u.token, id)),
      );
      expect(await post("/group/get-group-info", owner.token, id)).toMatchObject({ member_cnt: 3 });
      for (const status of [1, 0]) {
        await post("/group/set-groups-status", admin.token, { uuid_list: [group.uuid], status });
        const sessions = await post("/session/get-group-session-list", member.token);
        if (status === 1) expect(sessions).toBeNull();
        else expect(sessions).toMatchObject([id]);
      }
      await post("/user/delete-users", admin.token, { uuid_list: [member.id] });
      await post("/user/get-user-info", member.token, {}, 401);
      expect(await post("/group/get-group-info", owner.token, id)).toMatchObject({
        members: [owner.id, other.id],
        member_cnt: 2,
      });
      expect((await register("13700000002")).id).not.toBe(member.id);
      await post("/group/delete-groups", admin.token, { uuid_list: [group.uuid] });
      await post("/user/delete-users", admin.token, { uuid_list: [owner.id] });
      await post("/user/get-user-info", owner.token, {}, 401);
    } finally {
      await shutdownDeps(deps);
    }
  } finally {
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  }
}, 30000);
