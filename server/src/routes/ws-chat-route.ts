import type { Hono } from "hono";
import type { UpgradeWebSocket } from "hono/ws";
import type { WebSocket } from "ws";
import type { Deps } from "../deps.js";
import type { AppEnv } from "../hono-env.js";
import type { ClientConn } from "../hub/chat-hub.js";
import { MessagePipeline } from "../hub/message-pipeline.js";

export function registerWsChatRoute(
  app: Hono<AppEnv>,
  deps: Deps,
  upgradeWebSocket: UpgradeWebSocket<WebSocket>,
) {
  const pipeline = new MessagePipeline(deps);

  app.get("/wss", (c) => {
    const uuid = c.get("uuid");
    const clientId = c.req.query("client_id") ?? "";
    if (clientId !== "" && clientId !== uuid) {
      return c.json({ code: 403, message: "client_id does not match the token" });
    }
    let conn: ClientConn | null = null;

    return upgradeWebSocket(c, {
      onOpen: (_evt, wsCtx) => {
        const raw = wsCtx.raw;
        if (!raw) return;
        deps.logins.track(uuid, raw, c.get("loginId"), c.get("expiresAt"));
        conn = { uuid, ws: raw, alive: true, lastSeen: Date.now() };
        raw.on("pong", () => {
          if (conn) {
            conn.alive = true;
            conn.lastSeen = Date.now();
          }
        });
        deps.hub.register(conn);
      },
      onMessage: (evt, ws) => {
        if (ws.readyState !== 1) return;
        if (conn) {
          conn.alive = true;
          conn.lastSeen = Date.now();
        }
        const data = evt.data;
        if (typeof data !== "string") return;
        pipeline.handleFrame(uuid, data);
      },
      onClose: () => {
        if (conn) {
          deps.hub.unregister(conn);
          conn = null;
        }
      },
    });
  });
}
