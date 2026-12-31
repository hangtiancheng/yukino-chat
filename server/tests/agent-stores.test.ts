import type { Message } from "@yukino.js/yukino/conversation";
import { describe, expect, it } from "vitest";
import { decodeAgentContext } from "../src/agent/agent-stores.js";

describe("agent context", () => {
  it("restores SDK calls, results and reasoning without executing tools", () => {
    const messages: Message[] = [
      {
        role: "assistant",
        content: "",
        toolUses: [{ toolUseId: "read", toolName: "ReadFile", arguments: { file_path: "note" } }],
        thinkingBlocks: [{ type: "thinking", thinking: "check", signature: "sig" }],
      },
      {
        role: "user",
        content: "",
        toolResults: [
          {
            toolUseId: "read",
            content: "hello",
            contentBlocks: [{ type: "text", text: "hello" }],
            isError: false,
          },
        ],
      },
    ];
    expect(decodeAgentContext({ version: 2, messages }, ["docs"])).toEqual({
      version: 2,
      messages,
      activeSkills: ["docs"],
    });
  });
  it("accepts empty database defaults and rejects malformed nested data", () => {
    expect(decodeAgentContext({}, [])).toEqual({ version: 2, messages: [], activeSkills: [] });
    for (const entry of [
      { toolUses: [null] },
      { thinkingBlocks: [{}] },
      { toolResults: [{ content: "missing id" }] },
    ]) {
      expect(() =>
        decodeAgentContext({ messages: [{ role: "user", content: "", ...entry }] }, []),
      ).toThrow("Invalid agent snapshot");
    }
    expect(() => decodeAgentContext({ version: 9, messages: [] }, [])).toThrow(
      "Invalid agent snapshot",
    );
  });
});
