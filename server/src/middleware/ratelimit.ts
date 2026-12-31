import type { Context, MiddlewareHandler } from "hono";
import { rateLimited } from "../common/envelope.js";
import { env } from "../config/env.js";

function clientIP(c: Context): string {
  const fwd = c.req.header("X-Forwarded-For");
  if (env.TRUST_PROXY && fwd) {
    const first = fwd.split(",").at(-1);
    if (first) return first.trim();
    return fwd.trim();
  }
  const incoming = c.env?.incoming;
  const addr = incoming?.socket?.remoteAddress;
  return addr ?? "unknown";
}

export const rateLimit = (max: number, windowMs: number): MiddlewareHandler => {
  const hits = new Map<string, number[]>();

  let cleanupAt = 0;
  return async (c, next) => {
    const ip = clientIP(c);
    const now = Date.now();
    if (now >= cleanupAt) {
      cleanupAt = now + windowMs;
      for (const [key, times] of hits) if ((times.at(-1) ?? 0) <= now - windowMs) hits.delete(key);
    }
    const recent = (hits.get(ip) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= max) {
      hits.set(ip, recent);
      return rateLimited(c);
    }
    recent.push(now);
    hits.set(ip, recent);
    await next();
  };
};
