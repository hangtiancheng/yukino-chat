import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { UpgradeWebSocket } from "hono/ws";
import type { WebSocket } from "ws";
import { authError } from "../common/envelope.js";
import type { Deps } from "../deps.js";
import type { AppEnv } from "../hono-env.js";

const PUBLIC_PATHS = new Set(["/login", "/register", "/log"]);

const SOCKET_PATHS = new Set(["/wss", "/agent/ws", "/dashboard/ws"]);

export const authMiddleware = (deps: Deps, upgrade: UpgradeWebSocket<WebSocket>) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const socket = c.req.method === "GET" && SOCKET_PATHS.has(c.req.path);
    if (!socket && (c.req.method !== "POST" || PUBLIC_PATHS.has(c.req.path))) {
      return next();
    }
    const token = socket
      ? c.req.query("token")
      : c.req.header("Authorization")?.replace(/^Bearer /, "");
    if (!token) return authError(c, "missing token");
    const claims = await deps.logins.verify(token);
    if (!claims?.jti) {
      // Browsers cannot read an HTTP error from a failed WebSocket handshake.
      if (socket && c.req.header("Upgrade")?.toLowerCase() === "websocket") {
        return upgrade(c, { onOpen: (_, ws) => ws.close(4001, "Session ended") });
      }
      return authError(c, "invalid or expired token");
    }
    c.set("uuid", claims.uuid);
    c.set("loginId", claims.jti);
    c.set("expiresAt", claims.exp);
    await next();
  });

export function tokenUUID(c: Context<AppEnv>): string {
  return c.get("uuid") ?? "";
}

export async function isAdmin(deps: Deps, uuid: string): Promise<boolean> {
  if (uuid === "") return false;
  const user = await deps.db.userInfo.findFirst({
    where: { uuid, deletedAt: null, status: 0 },
    select: { isAdmin: true },
  });
  return user?.isAdmin === 1;
}
