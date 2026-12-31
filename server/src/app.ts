import { serveStatic } from "@hono/node-server/serve-static";
import { createNodeWebSocket } from "@hono/node-ws";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { env } from "./config/env.js";
import type { Deps } from "./deps.js";
import type { AppEnv } from "./hono-env.js";
import { authMiddleware } from "./middleware/auth.js";
import { corsMiddleware } from "./middleware/cors.js";
import { registerChatroomRoutes } from "./routes/chatroom-routes.js";
import { registerContactRoutes } from "./routes/contact-routes.js";
import { registerFileRoutes } from "./routes/file-routes.js";
import { registerGroupRoutes } from "./routes/group-routes.js";
import { registerLogRoutes } from "./routes/log-routes.js";
import { registerMessageRoutes } from "./routes/message-routes.js";
import { registerRtcRoutes } from "./routes/rtc-routes.js";
import { registerSessionRoutes } from "./routes/session-routes.js";
import { registerUserRoutes } from "./routes/user-routes.js";
import { registerAgentWsRoute } from "./routes/ws-agent-route.js";
import { registerWsChatRoute } from "./routes/ws-chat-route.js";
import { registerWsDashboardRoute } from "./routes/ws-dashboard-route.js";

const stripPrefix = (prefix: string) => (path: string) =>
  path.startsWith(prefix) ? path.slice(prefix.length) : path;

export function createApp(deps: Deps) {
  const app = new Hono<AppEnv>();
  const { injectWebSocket, upgradeWebSocket, wss } = createNodeWebSocket({ app });
  // Bound buffering in ws before per-channel parsing and validation.
  wss.options.maxPayload = Math.max(256 * 1024, env.AGENT_WS_MAX_MESSAGE_BYTES);

  app.use("*", corsMiddleware);
  const uploadMiB: Record<string, number> = {
    "/message/upload-file": 51,
    "/message/upload-avatar": 6,
    "/file/upload-chunk": 6,
  };
  app.use("*", async (c, next) => {
    if (c.req.method !== "POST") return next();
    return bodyLimit({
      maxSize: (uploadMiB[c.req.path] ?? 1) * 1024 * 1024,
      onError: (c) => c.json({ code: 413, message: "payload too large" }, 413),
    })(c, next);
  });
  app.use("/static/*", async (c, next) => {
    if (!/^\/static\/(files|avatars)\/[\w-][\w.-]*$/.test(c.req.path)) return c.notFound();
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Content-Security-Policy", "default-src 'none'; sandbox");
    if (
      !/^(image\/(png|jpeg|gif|webp|avif)|video\/(mp4|webm)|audio\/\w+)$/i.test(
        c.res.headers.get("Content-Type") ?? "",
      )
    ) {
      c.header("Content-Disposition", "attachment");
    }
  });
  app.use("*", authMiddleware(deps, upgradeWebSocket));
  app.onError((err, c) => {
    console.error("unhandled error:", err);
    return c.json({ code: 500, message: "Internal Server Error" });
  });

  // Liveness probe for container orchestration / reverse proxies (GET is
  // unauthenticated by design — see authMiddleware).
  app.get("/health", (c) => c.json({ status: "ok" }));

  // User-uploaded content. Served from the configured STATIC_* directories so
  // the env overrides actually take effect (writes already honor them).
  app.use(
    "/static/avatars/*",
    serveStatic({
      root: env.STATIC_AVATAR_DIR,
      rewriteRequestPath: stripPrefix("/static/avatars"),
    }),
  );
  app.use(
    "/static/files/*",
    serveStatic({ root: env.STATIC_FILE_DIR, rewriteRequestPath: stripPrefix("/static/files") }),
  );

  registerUserRoutes(app, deps);
  registerGroupRoutes(app, deps);
  registerSessionRoutes(app, deps);
  registerContactRoutes(app, deps);
  registerMessageRoutes(app, deps);
  registerFileRoutes(app);
  registerChatroomRoutes(app, deps);
  registerRtcRoutes(app);
  registerLogRoutes(app);

  registerWsChatRoute(app, deps, upgradeWebSocket);
  registerAgentWsRoute(app, deps, upgradeWebSocket);
  registerWsDashboardRoute(app, deps, upgradeWebSocket);

  // The frontend is NOT served from this process: the SPA is deployed
  // separately behind Nginx (see docker/nginx.conf.template), which
  // reverse-proxies every API/WS/upload path here.

  return { app, injectWebSocket };
}
