import { createHmac } from "node:crypto";

export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

export interface TurnSettings {
  host: string;
  secret: string;
  port: number;
  ttlSeconds: number;
}

export function buildIceServers(
  userId: string,
  settings: TurnSettings,
  nowSeconds = Math.floor(Date.now() / 1000),
): IceServer[] {
  const host = settings.host.trim();
  if (!host) return [];

  const authority = `${host}:${settings.port}`;
  const servers: IceServer[] = [{ urls: [`stun:${authority}`] }];

  const secret = settings.secret.trim();
  if (!secret) return servers;

  const username = `${nowSeconds + settings.ttlSeconds}:${userId}`;
  const credential = createHmac("sha1", secret).update(username).digest("base64");
  servers.push({
    urls: [`turn:${authority}?transport=udp`, `turn:${authority}?transport=tcp`],
    username,
    credential,
  });
  return servers;
}
