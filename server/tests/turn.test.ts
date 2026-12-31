import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildIceServers } from "../src/common/turn.js";

const settings = {
  host: "turn.example.com",
  secret: "top-secret",
  port: 3478,
  ttlSeconds: 3600,
};

describe("buildIceServers", () => {
  it("returns coturn REST credentials with an expiry", () => {
    const now = 1_700_000_000;
    const username = `${now + settings.ttlSeconds}:U123`;
    const credential = createHmac("sha1", settings.secret).update(username).digest("base64");

    expect(buildIceServers("U123", settings, now)).toEqual([
      { urls: ["stun:turn.example.com:3478"] },
      {
        urls: [
          "turn:turn.example.com:3478?transport=udp",
          "turn:turn.example.com:3478?transport=tcp",
        ],
        username,
        credential,
      },
    ]);
  });

  it("returns no ICE servers without a host", () => {
    expect(buildIceServers("U123", { ...settings, host: "  " })).toEqual([]);
  });

  it("returns STUN only without a shared secret", () => {
    expect(buildIceServers("U123", { ...settings, secret: "" })).toEqual([
      { urls: ["stun:turn.example.com:3478"] },
    ]);
  });
});
