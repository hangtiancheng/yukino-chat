import { randomUUID } from "node:crypto";
import type { WebSocket } from "ws";
import { env } from "../config/env.js";
import type { PrismaDB } from "../database/prisma.js";
import { parseToken, signToken } from "./jwt.js";

export class LoginSessions {
  private sockets = new Map<string, Set<WebSocket>>();

  constructor(private readonly db: PrismaDB) {}

  async issue(uuid: string, passwordHash: string) {
    const loginId = randomUUID();
    const { count } = await this.db.userInfo.updateMany({
      where: { uuid, status: 0, deletedAt: null, password: passwordHash },
      data: { loginId },
    });
    if (!count) return null;
    this.disconnect(uuid);
    return signToken(uuid, env.JWT_SECRET, env.TOKEN_EXPIRE_HOURS * 3600, loginId);
  }

  async verify(token: string) {
    const claims = parseToken(token, env.JWT_SECRET);
    if (!claims || typeof claims.jti !== "string" || !claims.jti) return null;
    const user = await this.db.userInfo.findUnique({
      where: { uuid: claims.uuid, status: 0, deletedAt: null },
      select: { loginId: true },
    });
    return user?.loginId === claims.jti ? claims : null;
  }

  async logout(uuid: string, loginId: string) {
    const { count } = await this.db.userInfo.updateMany({
      where: { uuid, loginId },
      data: { loginId: null },
    });
    if (count) this.disconnect(uuid);
  }

  track(uuid: string, socket: WebSocket, loginId: string, expiresAt: number) {
    const sockets = this.sockets.get(uuid) ?? new Set<WebSocket>();
    this.sockets.set(uuid, sockets);
    sockets.add(socket);
    let timer: NodeJS.Timeout | undefined;
    const checkExpiry = () => {
      const remaining = expiresAt * 1000 - Date.now();
      if (remaining <= 0) socket.close(4001, "Session expired");
      else timer = setTimeout(checkExpiry, Math.min(remaining, 2147483647)).unref();
    };
    checkExpiry();
    // Cover revocations between HTTP authentication and WebSocket upgrade.
    void this.db.userInfo
      .findUnique({ where: { uuid, loginId, status: 0, deletedAt: null }, select: { uuid: true } })
      .then((user) => {
        if (!user) socket.close(4001, "Session ended");
      })
      .catch(() => socket.close(1011, "Session check failed"));
    socket.once("close", () => {
      clearTimeout(timer);
      sockets.delete(socket);
      if (!sockets.size && this.sockets.get(uuid) === sockets) this.sockets.delete(uuid);
    });
  }

  disconnect(uuid: string) {
    const sockets = this.sockets.get(uuid);
    this.sockets.delete(uuid);
    for (const socket of sockets ?? []) socket.close(4001, "Session ended");
  }
}
