import type { Hono } from "hono";
import { z } from "zod";
import { bindBody, str, strArr } from "../common/body.js";
import { back, RET_PARAM } from "../common/envelope.js";
import type { Deps } from "../deps.js";
import type { AppEnv } from "../hono-env.js";
import { requireAdmin } from "../middleware/admin.js";
import { tokenUUID } from "../middleware/auth.js";
import { rateLimit } from "../middleware/ratelimit.js";

const profileSchema = z.object({
  nickname: z.string().trim().min(3).max(10).optional(),
  email: z.email().max(128).optional(),
  birthday: z.iso.date().optional(),
  signature: z.string().max(512).optional(),
  avatar: z
    .string()
    .max(512)
    .regex(/^\/static\/avatars\/[\w.-]+$/)
    .optional(),
});
export function registerUserRoutes(app: Hono<AppEnv>, deps: Deps) {
  app.post("/login", rateLimit(10, 60_000), async (c) => {
    const body = await bindBody(c);
    if (!body) return back(c, ["invalid request body", null, RET_PARAM]);
    return back(c, await deps.users.login(str(body, "telephone"), str(body, "password")));
  });

  app.post("/register", rateLimit(10, 60_000), async (c) => {
    const body = await bindBody(c);
    if (!body) return back(c, ["invalid request body", null, RET_PARAM]);
    return back(
      c,
      await deps.users.register(
        str(body, "telephone"),
        str(body, "password"),
        str(body, "nickname"),
      ),
    );
  });

  app.post("/user/update-password", rateLimit(5, 60_000), async (c) => {
    const body = await bindBody(c);
    if (!body) return back(c, ["invalid request body", null, RET_PARAM]);
    return back(
      c,
      await deps.users.updatePassword(
        tokenUUID(c),
        c.get("loginId"),
        str(body, "current_password"),
        str(body, "password"),
      ),
    );
  });

  app.post("/user/search-user", async (c) => {
    const body = await bindBody(c);
    if (!body) return back(c, ["invalid request body", null, RET_PARAM]);
    return back(c, await deps.users.searchUsers(tokenUUID(c), str(body, "keyword")));
  });

  app.post("/user/update-user-info", async (c) => {
    const body = await bindBody(c);
    if (!body) return back(c, ["invalid request body", null, RET_PARAM]);
    const fields = profileSchema.safeParse(body);
    if (!fields.success) return back(c, ["invalid profile", RET_PARAM]);
    return back(c, await deps.users.updateUserInfo(tokenUUID(c), fields.data));
  });

  app.post("/user/get-user-info", async (c) => {
    return back(c, await deps.users.getUserInfo(tokenUUID(c)));
  });

  app.post("/user/get-user-info-list", requireAdmin(deps), async (c) => {
    const body = await bindBody(c);
    if (!body) return back(c, ["invalid request body", null, RET_PARAM]);
    return back(c, await deps.users.getUserInfoList(tokenUUID(c)));
  });

  app.post("/user/able-users", requireAdmin(deps), async (c) => {
    const body = await bindBody(c);
    if (!body) return back(c, ["invalid request body", null, RET_PARAM]);
    return back(c, await deps.users.ableUsers(strArr(body, "uuid_list")));
  });

  app.post("/user/disable-users", requireAdmin(deps), async (c) => {
    const body = await bindBody(c);
    if (!body) return back(c, ["invalid request body", null, RET_PARAM]);
    return back(c, await deps.users.disableUsers(strArr(body, "uuid_list")));
  });

  app.post("/user/delete-users", requireAdmin(deps), async (c) => {
    const body = await bindBody(c);
    if (!body) return back(c, ["invalid request body", null, RET_PARAM]);
    return back(c, await deps.users.deleteUsers(strArr(body, "uuid_list")));
  });

  app.post("/user/set-admin", requireAdmin(deps), async (c) => {
    const body = await bindBody(c);
    if (!body) return back(c, ["invalid request body", null, RET_PARAM]);
    if (body.is_admin !== 0 && body.is_admin !== 1) return back(c, ["invalid role", RET_PARAM]);
    return back(c, await deps.users.setAdmin(strArr(body, "uuid_list"), body.is_admin));
  });

  app.post("/user/ws-logout", async (c) => {
    const body = await bindBody(c);
    if (!body) return back(c, ["invalid request body", null, RET_PARAM]);
    const uuid = tokenUUID(c);
    const ownerId = str(body, "owner_id");
    if (ownerId !== "" && ownerId !== uuid) {
      return c.json({ code: 403, message: "owner_id does not match the token" });
    }
    await deps.logins.logout(uuid, c.get("loginId"));
    return back(c, ["logout successful", null, 0]);
  });
}
