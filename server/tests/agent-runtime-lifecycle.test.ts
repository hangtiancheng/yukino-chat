import { tmpdir } from "node:os";
import path from "node:path";
import { RuntimePreferencesSchema } from "@yukino.js/yukino/config";

import { describe, expect, it } from "vitest";

import { type AgentConnection, AgentRuntime, makeWorkDir } from "../src/agent/agent-runtime.js";

/**
 * Connection-lifecycle unit tests. These exercise the multi-user reclamation
 * path directly (no LLM or SDK session creation): a runtime must drop half-open
 * sockets so connectionCount returns to zero and idle eviction can reclaim the
 * per-user handle.
 */
function makeRuntime(): AgentRuntime {
  return new AgentRuntime({
    userId: "Utestuser01",
    workDir: path.join(tmpdir(), "yukino-chat-runtime-test"),
    config: {
      provider: {
        name: "test",
        protocol: "openai-compat",
        base_url: "http://127.0.0.1:9/v1",
        model: "test-model",
        api_key: "test-key",
      },
      mcpServers: [],
      readonlyMcpTools: [],
      preferences: RuntimePreferencesSchema.parse({ code_mode: { mode: "on" }, auto_retry: false }),
    },
    stores: {
      async getOrCreateSession() {
        throw new Error("unexpected session");
      },
      async loadContext() {
        throw new Error("unexpected snapshot");
      },
      async saveContext() {
        throw new Error("unexpected snapshot");
      },
      async commit() {
        throw new Error("unexpected commit");
      },
    },
    sink: { saveAssistantText: async () => "" },
  });
}

interface FakeConn {
  conn: AgentConnection;
  calls: { ping: number; terminate: number; close: number; sent: object[] };
}

function fakeConn(id: string, lastSeen: number): FakeConn {
  const calls = { ping: 0, terminate: 0, close: 0, sent: [] as object[] };
  const conn: AgentConnection = {
    id,
    lastSeen,
    send: (msg) => {
      calls.sent.push(msg);
    },
    close: () => {
      calls.close += 1;
    },
    ping: () => {
      calls.ping += 1;
    },
    terminate: () => {
      calls.terminate += 1;
    },
  };
  return { conn, calls };
}

describe("AgentRuntime connection sweep", () => {
  it("pings live connections and keeps them", async () => {
    const runtime = makeRuntime();
    const now = Date.now();
    const { conn, calls } = fakeConn("live", now);
    await runtime.attach(conn);

    runtime.sweepConnections(now);

    expect(calls.ping).toBe(1);
    expect(calls.terminate).toBe(0);
    expect(runtime.connectionCount).toBe(1);
  });

  it("terminates and removes half-open connections", async () => {
    const runtime = makeRuntime();
    const now = Date.now();
    const stale = fakeConn("stale", now - 76_000);
    const fresh = fakeConn("fresh", now);
    await runtime.attach(stale.conn);
    await runtime.attach(fresh.conn);

    runtime.sweepConnections(now);

    expect(stale.calls.terminate).toBe(1);
    expect(stale.calls.ping).toBe(0);
    expect(fresh.calls.ping).toBe(1);
    expect(fresh.calls.terminate).toBe(0);
    // connectionCount drops so idle eviction can reclaim the runtime.
    expect(runtime.connectionCount).toBe(1);
    runtime.detach(fresh.conn);
    expect(runtime.connectionCount).toBe(0);
  });

  it("detach releases the connection slot", async () => {
    const runtime = makeRuntime();
    const { conn } = fakeConn("c1", Date.now());
    await runtime.attach(conn);
    expect(runtime.connectionCount).toBe(1);

    runtime.detach(conn);

    expect(runtime.connectionCount).toBe(0);
  });
});

describe("makeWorkDir", () => {
  it("builds a per-user workspace under the chat root", () => {
    expect(makeWorkDir("/root", "Uabc123")).toBe(path.join("/root", ".yukino", "chat", "Uabc123"));
  });

  it("rejects invalid names instead of mapping them to another user's directory", () => {
    for (const invalid of [
      "",
      "../../etc",
      "..",
      "U/evil",
      "a\\b",
      "U/../Uother",
      "a".repeat(65),
    ]) {
      expect(() => makeWorkDir("/root", invalid)).toThrow("Invalid workspace user ID");
    }
  });

  it("keeps distinct users in distinct workspaces", () => {
    expect(makeWorkDir("/root", "Ualice")).not.toBe(makeWorkDir("/root", "Ubob"));
  });
});
