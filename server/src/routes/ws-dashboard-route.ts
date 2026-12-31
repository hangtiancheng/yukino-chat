import type { Hono } from "hono";
import type { UpgradeWebSocket } from "hono/ws";
import type { WebSocket } from "ws";
import { z } from "zod";
import type { Deps } from "../deps.js";
import type { AppEnv } from "../hono-env.js";
import { isAdmin } from "../middleware/auth.js";

const deleteCommand = z.object({
  action: z.literal("delete"),
  group: z.enum(["user_info", "session_list"]),
  key: z.string().min(1).max(64),
});
const SNAPSHOT_INTERVAL_MS = 2000;

export function registerWsDashboardRoute(
  app: Hono<AppEnv>,
  deps: Deps,
  upgradeWebSocket: UpgradeWebSocket<WebSocket>,
) {
  app.get("/dashboard/ws", (c) => {
    const uuid = c.get("uuid");
    return (async () => {
      if (!(await isAdmin(deps, uuid))) {
        return c.json({ code: 403, message: "admin privilege required" });
      }
      return upgradeWebSocket(c, {
        onOpen: async (_evt, wsCtx) => {
          const raw = wsCtx.raw;
          if (!raw) return;
          deps.logins.track(uuid, raw, c.get("loginId"), c.get("expiresAt"));
          let timer: NodeJS.Timeout | null = null;
          const push = async () => {
            try {
              const snapshot = await deps.cache.snapshot();
              if (raw.readyState === raw.OPEN) raw.send(JSON.stringify(snapshot));
            } catch {}
          };
          await push();
          if (raw.readyState !== raw.OPEN) return;
          timer = setInterval(() => void push(), SNAPSHOT_INTERVAL_MS);
          raw.once("close", () => {
            if (timer) clearInterval(timer);
          });
        },
        onMessage: async (evt, ws) => {
          if (ws.readyState !== 1) return;
          const data = evt.data;
          if (typeof data !== "string" || data.length > 1024) return;
          try {
            const cmd = deleteCommand.safeParse(JSON.parse(data));
            if (cmd.success && (await isAdmin(deps, uuid))) {
              await deps.cache.deleteKey(cmd.data.group, cmd.data.key);
            }
          } catch {
            return;
          }
        },
      });
    })();
  });
}
