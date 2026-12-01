import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LLMClient, StreamEvent } from "@yukino.js/yukino";
import { type AgentSession, createAgentSession } from "@yukino.js/yukino/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentRuntime } from "../src/agent/agent-runtime.js";
import type { AgentStores } from "../src/agent/agent-stores.js";

const end: StreamEvent = {
  type: "stream_end",
  stopReason: "end_turn",
  usage: { inputTokens: 2, outputTokens: 3, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
};
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const release of cleanup.splice(0).reverse()) await release();
});

async function fixture(firstCall: StreamEvent[]) {
  const directory = await mkdtemp(join(tmpdir(), "chat-sdk-"));
  let calls = 0;
  const client: LLMClient = {
    protocol: "openai-compat",
    setSystemPrompt() {},
    async *stream() {
      if (calls++ === 0 && firstCall.length) {
        yield* firstCall;
        yield { ...end, stopReason: "tool_use" };
      } else {
        yield { type: "text_delta", text: "SDK reply" };
        yield end;
      }
    },
  };
  let sdk: AgentSession | undefined;
  const messages: Record<string, unknown>[] = [];
  const saveContext = vi.fn();
  const saveText = vi.fn(async () => "assistant-1");
  const runtime = new AgentRuntime({
    userId: "Utest",
    workDir: directory,
    config: {
      provider: {
        name: "test",
        protocol: "openai-compat",
        base_url: "https://example.com/v1",
        model: "test",
      },
      mcpServers: [],
      hooks: [],
      permissionMode: "bypassPermissions",
      memoryEnabled: false,
      codeMode: { mode: "on", inline_budget: 12000 },
    },
    stores: {
      getOrCreateSession: async () => ({ id: "session-1" }),
      loadContext: async () => ({
        messages: [{ role: "user", content: "previous message" }],
        activeSkills: [],
      }),
      saveContext,
    } as unknown as AgentStores,
    sink: { saveAssistantText: saveText },
    createSession: async (options) => {
      const result = await createAgentSession({ ...options, client });
      sdk = result.session;
      return result;
    },
  });
  cleanup.push(async () => {
    await runtime.dispose();
    await rm(directory, { recursive: true, force: true });
  });
  await runtime.attach({
    id: "connection",
    lastSeen: Date.now(),
    send: (message) => messages.push(message as Record<string, unknown>),
    close() {},
    ping() {},
    terminate() {},
  });
  const run = async (content: string) => {
    const before = messages.filter((message) => message.method === "session/command_done").length;
    runtime.dispatch({ chatSessionId: "chat-1", messageId: "user-1", content });
    await vi.waitUntil(
      () => messages.filter((message) => message.method === "session/command_done").length > before,
    );
  };
  return {
    runtime,
    directory,
    messages,
    saveContext,
    saveText,
    run,
    sdk: () => sdk,
    calls: () => calls,
  };
}

describe("chat AgentSession integration", () => {
  it("runs CodeMode with contained read tools and no write or command escape", async () => {
    const state = await fixture([
      {
        type: "tool_call_complete",
        toolId: "code-1",
        toolName: "CodeMode",
        arguments: {
          code: `const read = await tools.ReadFile({file_path: "hello.txt"});
        const denied = await tools.ReadFile({file_path: "/etc/passwd"});
        return {read: read.output, denied: denied.isError, bash: typeof tools.Bash, write: typeof tools.WriteFile, workflow: typeof tools.Workflow};`,
        },
      },
    ]);
    await writeFile(join(state.directory, "hello.txt"), "contained content");
    await state.run("Inspect the file");
    const result = state.messages.find(
      (message) =>
        message.method === "agent/tool_result" &&
        (message.params as { toolId?: string }).toolId === "code-1",
    );
    expect(result).toBeDefined();
    const params = result?.params as { output: string; isError: boolean };
    expect(params.isError, params.output).toBe(false);
    expect(params.output).toContain("contained content");
    expect(params.output).toContain('"denied":true');
    expect(params.output).toContain('"bash":"undefined"');
    expect(params.output).toContain('"write":"undefined"');
    expect(params.output).toContain('"workflow":"undefined"');
    expect(state.calls()).toBe(2);
    expect(state.saveText).toHaveBeenCalledWith("Utest", "chat-1", "SDK reply");
    expect(
      state
        .sdk()
        ?.getMessages()
        .some((message) => message.content === "previous message"),
    ).toBe(true);
  });

  it("rotates SDK state on clear and retains the read-only policy", async () => {
    const state = await fixture([]);
    const old = state.sdk()?.runtime;
    await state.run("/clear");
    expect(state.sdk()?.runtime).not.toBe(old);
    expect(state.sdk()?.getMessages()).toEqual([]);
    expect(state.sdk()?.runtime.toolFilter?.("Bash")).toBe(false);
    expect(state.sdk()?.runtime.toolFilter?.("CodeMode")).toBe(true);
    expect(state.calls()).toBe(0);
    await state.run("Hello after clear");
    expect(state.calls()).toBe(1);
  });

  it("cancels a pending SDK question and disposes the session", async () => {
    const state = await fixture([
      {
        type: "tool_call_complete",
        toolId: "ask-1",
        toolName: "AskUserQuestion",
        arguments: {
          questions: [
            { question: "Choose?", options: [{ label: "A" }, { label: "B" }], multiSelect: false },
          ],
        },
      },
    ]);
    const running = state.run("Ask me");
    await vi.waitUntil(() => state.messages.some((message) => message.method === "question/ask"));
    state.runtime.cancel();
    await running;
    expect(state.runtime.isBusy()).toBe(false);
    await state.runtime.dispose();
    expect(state.sdk()?.isDisposed).toBe(true);
  });
});
