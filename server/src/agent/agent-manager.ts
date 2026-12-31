import { createHash } from "node:crypto";
import { newMessage, YUKINO_NAME, YUKINO_UUID } from "../common/ids.js";
import { fmtDateTime, nowDate } from "../common/time.js";
import { env } from "../config/env.js";
import type { PrismaDB } from "../database/prisma.js";
import type { ChatHub } from "../hub/chat-hub.js";
import { AgentRuntime, type ChatSink, makeWorkDir } from "./agent-runtime.js";
import { AgentStores } from "./agent-stores.js";
import { loadAgentConfig } from "./yukino-config.js";

/**
 * Single cadence for both the connection heartbeat and idle eviction. 30s
 * matches the remote server's ping interval; a half-open socket is dropped
 * once it has been unseen for the runtime's HEARTBEAT_STALE_MS.
 */
const SWEEP_INTERVAL_MS = 30_000;

export class AgentManager {
  private runtimes = new Map<string, AgentRuntime>();
  private retiring = new Map<string, Promise<void>>();
  private readonly sink: ChatSink;
  private sweepTimer: NodeJS.Timeout | null = null;
  readonly available: boolean;
  private closed = false;
  private disposal: Promise<void> | null = null;

  constructor(
    private readonly db: PrismaDB,
    private readonly hub: ChatHub,
  ) {
    this.available = loadAgentConfig() !== null;
    this.sink = this.makeSink();
  }

  start() {
    if (this.sweepTimer) return;
    this.sweepTimer = setInterval(() => this.sweep(), SWEEP_INTERVAL_MS);
  }

  /**
   * One periodic pass over every live runtime: first heartbeat its
   * connections (terminating half-open sockets so connectionCount reflects
   * reality), then evict runtimes that are disconnected, idle and not mid-run.
   * The heartbeat is what makes eviction safe in a multi-user host — a client
   * that vanished without a close frame would otherwise pin its runtime, and
   * its whole agent handle, forever.
   */
  private sweep() {
    const now = Date.now();
    for (const [uuid, runtime] of this.runtimes) {
      runtime.sweepConnections(now);
      if (
        !runtime.isBusy() &&
        runtime.connectionCount === 0 &&
        now - runtime.lastActivity > env.AGENT_IDLE_MS
      ) {
        this.runtimes.delete(uuid);
        const pending = runtime
          .dispose()
          .catch((error: unknown) => console.error("Agent disposal failed", error))
          .finally(() => this.retiring.delete(uuid));
        this.retiring.set(uuid, pending);
      }
    }
  }

  async getOrCreate(userId: string): Promise<AgentRuntime> {
    await this.retiring.get(userId);
    if (this.closed) throw new Error("Agent manager is disposed");
    let runtime = this.runtimes.get(userId);
    if (!runtime) {
      const config = loadAgentConfig();
      if (!config) {
        throw new Error("Yukino is not configured on this server");
      }
      runtime = new AgentRuntime({
        userId,
        workDir: makeWorkDir(process.cwd(), userId),
        config,
        stores: new AgentStores(this.db),
        sink: this.sink,
      });
      this.runtimes.set(userId, runtime);
    }
    return runtime;
  }

  private makeSink(): ChatSink {
    return {
      saveAssistantText: async (userId, chatSessionId, text, context) => {
        let name = YUKINO_NAME;
        let avatar = "";
        const user = await this.db.userInfo.findFirst({
          where: { uuid: YUKINO_UUID },
        });
        if (user) {
          name = user.nickname;
          avatar = user.avatar;
        }
        const insert = (db: Pick<PrismaDB, "message">) =>
          db.message.create({
            data: {
              uuid: context
                ? "M" +
                  createHash("sha256")
                    .update(JSON.stringify([userId, chatSessionId, context.inputId]))
                    .digest("hex")
                    .slice(0, 31)
                : newMessage(),
              sessionId: chatSessionId,
              type: 0,
              content: text,
              sendId: YUKINO_UUID,
              sendName: name,
              sendAvatar: avatar,
              receiveId: userId,
              status: 0,
              createdAt: nowDate(),
            },
          });
        const msg = context
          ? await context.stores.commit(context.sessionId, context.messages, context.skills, insert)
          : await insert(this.db);
        try {
          this.hub.sendRaw(
            JSON.stringify({
              uuid: msg.uuid,
              send_id: msg.sendId,
              send_name: msg.sendName,
              send_avatar: msg.sendAvatar,
              receive_id: msg.receiveId,
              type: msg.type,
              content: msg.content,
              url: msg.url,
              file_size: msg.fileSize,
              file_name: msg.fileName,
              file_type: msg.fileType,
              created_at: fmtDateTime(msg.createdAt),
            }),
            [userId],
          );
        } catch {
          console.error("Assistant message delivery failed", msg.uuid);
        }
        return msg.uuid;
      },
    };
  }

  dispatch(userId: string, chatSessionId: string, messageId: string, content: string) {
    void this.getOrCreate(userId)
      .then((runtime) => runtime.dispatch({ chatSessionId, messageId, content }))
      .catch((err) => {
        void this.sink
          .saveAssistantText(
            userId,
            chatSessionId,
            "I can't reply right now — Yukino is not configured on this server.",
          )
          .catch(() => console.error("Agent failure notification could not be stored"));
        console.error("AgentManager.dispatch:", err instanceof Error ? err.message : err);
      });
  }

  saveAssistantText(userId: string, chatSessionId: string, text: string): Promise<string> {
    return this.sink.saveAssistantText(userId, chatSessionId, text);
  }

  disposeAll(): Promise<void> {
    if (this.disposal) return this.disposal;
    this.closed = true;
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    const runtimes = [...this.runtimes.values()];
    this.runtimes.clear();
    this.disposal = Promise.all([
      ...this.retiring.values(),
      ...runtimes.map((runtime) => runtime.dispose()),
    ]).then(() => undefined);
    return this.disposal;
  }
}
