import type { Hono } from "hono";
import { back } from "../common/envelope.js";
import { buildIceServers } from "../common/turn.js";
import { env } from "../config/env.js";
import type { AppEnv } from "../hono-env.js";
import { tokenUUID } from "../middleware/auth.js";

export function registerRtcRoutes(app: Hono<AppEnv>) {
  app.post("/rtc/ice", (c) => {
    const iceServers = buildIceServers(tokenUUID(c), {
      host: env.TURN_HOST,
      secret: env.TURN_SECRET,
      port: env.TURN_PORT,
      ttlSeconds: env.TURN_TTL_SECONDS,
    });
    return back(c, ["success", { ice_servers: iceServers }, 0]);
  });
}
