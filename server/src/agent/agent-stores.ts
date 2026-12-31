import type { Message } from "@yukino.js/yukino/conversation";
import {
  KeptMessageSchema,
  rebuildFromSession,
  ToolArtifactSchema,
} from "@yukino.js/yukino/session";
import { z } from "zod";
import type { PrismaDB } from "../database/prisma.js";
import type { Prisma } from "../generated/prisma/client.js";

export interface AgentContext {
  version?: number;
  messages: Message[];
  /** Names of skills activated in the persisted conversation. */
  activeSkills: string[];
}

// The database stores SDK Message objects in camelCase. Use the SDK's own
// validators for nested payloads and its decoder for rich tool result blocks.
const fields = KeptMessageSchema.shape;
const data = z.record(z.string(), z.unknown());
const toolResult = z
  .object({
    toolUseId: z.string().min(1),
    content: z.string(),
    contentBlocks: z.array(z.unknown()).optional(),
    structuredContent: data.optional(),
    rawContent: z.array(z.unknown()).optional(),
    artifact: ToolArtifactSchema.optional(),
    isError: z.boolean(),
  })
  .transform(
    ({ toolUseId, content, contentBlocks, structuredContent, rawContent, artifact, isError }) => {
      const [message] = rebuildFromSession([
        {
          role: "user",
          content: "",
          timestamp: 0,
          tool_results: [
            {
              tool_use_id: toolUseId,
              content,
              content_blocks: contentBlocks,
              structured_content: structuredContent,
              raw_content: rawContent,
              artifact,
              is_error: isError,
            },
          ],
        },
      ]);
      const result = message?.toolResults?.[0];
      if (!result) throw new Error("Invalid tool result");
      return result;
    },
  );
const messageSchema = z
  .object({
    role: fields.role,
    content: fields.content,
    userInput: fields.user_input,
    userBash: fields.user_bash,
    fileOperations: fields.file_operations,
    thinkingBlocks: fields.thinking_blocks,
    toolUses: z
      .array(
        z.object({
          toolUseId: z.string().min(1),
          toolName: z.string().min(1),
          arguments: data,
          providerItemId: z.string().optional(),
          parseError: z.string().optional(),
        }),
      )
      .optional(),
    toolResults: z.array(toolResult).optional(),
  })
  .refine((m) => m.role === "user" || typeof m.content === "string");
const snapshotSchema = z.union([
  z.strictObject({}).transform(() => ({ version: 2, messages: [] })),
  z.object({
    version: z.union([z.literal(1), z.literal(2)]).default(1),
    messages: z.array(messageSchema),
  }),
]);
export function decodeAgentContext(context: unknown, skills: unknown): AgentContext {
  try {
    return { ...snapshotSchema.parse(context), activeSkills: z.array(z.string()).parse(skills) };
  } catch {
    throw new Error("Invalid agent snapshot");
  }
}

export class AgentStores {
  private version?: Date;
  constructor(private readonly db: PrismaDB) {}

  async getOrCreateSession(userId: string, permissionMode: string): Promise<{ id: string }> {
    const existing = await this.db.agentSession.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (existing) return existing;
    return this.db.agentSession.upsert({
      where: { userId },
      select: { id: true },
      update: {},
      create: { userId, permissionMode, status: "IDLE" },
    });
  }

  async loadContext(sessionId: string): Promise<AgentContext> {
    const row = await this.db.agentSession.findUnique({
      where: { id: sessionId },
      select: { context: true, activeSkills: true, lastActiveTime: true },
    });
    if (!row) throw new Error("Missing agent session");
    this.version = row.lastActiveTime;
    return decodeAgentContext(row.context, row.activeSkills);
  }

  async saveContext(sessionId: string, messages: Message[], activeSkills: string[]) {
    await this.commit(sessionId, messages, activeSkills, async () => undefined);
  }
  async commit<T>(
    sessionId: string,
    messages: Message[],
    activeSkills: string[],
    write: (tx: Prisma.TransactionClient) => Promise<T>,
  ) {
    const previous = this.version;
    if (!previous) throw new Error("Agent context has not been loaded");
    const lastActiveTime = new Date(Math.max(Date.now(), previous.getTime() + 1));
    const result = await this.db.$transaction(async (tx) => {
      await tx.agentSession.update({
        where: { id: sessionId, lastActiveTime: previous },
        data: {
          context: {
            version: 2,
            messages: z.array(z.json()).parse(JSON.parse(JSON.stringify(messages))),
          },
          activeSkills,
          lastActiveTime,
          status: "IDLE",
        },
      });
      return write(tx);
    });
    this.version = lastActiveTime;
    return result;
  }
}
