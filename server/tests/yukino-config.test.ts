import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveAgentConfig } from "../src/agent/yukino-config.js";
import { env, envSchema } from "../src/config/env.js";

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});
async function settings(overrides: Partial<typeof env> = {}, extra = {}) {
  const directory = await mkdtemp(join(tmpdir(), "chat-provider-"));
  directories.push(directory);
  const path = join(directory, "config.yaml");
  await writeFile(
    path,
    JSON.stringify({
      providers: [
        {
          name: "other",
          protocol: "openai-compat",
          base_url: "https://other.example",
          model: "other",
        },
        {
          name: "ds-openai",
          protocol: "openai-compat",
          base_url: "https://ds.example",
          model: "configured-model",
          api_key: "fixture-key",
          thinking: "high",
          context_window: 1000000,
        },
      ],
      code_mode: { mode: "only", inline_budget: 8000 },
      enable_memory: true,
      permission_mode: "bypassPermissions",
      enable_coordinator_mode: true,
      auto_retry: false,
      auto_compaction: false,
      ...extra,
    }),
  );
  return {
    ...env,
    YUKINO_CONFIG_PATH: path,
    YUKINO_AI_PROVIDER: "ds-openai",
    YUKINO_AI_MODEL: "",
    YUKINO_AI_PROTOCOL: "" as const,
    YUKINO_AI_BASE_URL: "",
    YUKINO_AI_API_KEY: "",
    YUKINO_READONLY_MCP_TOOLS: "",
    ...overrides,
  };
}
describe("chat SDK configuration", () => {
  it("selects the named ds-openai provider and inherits CodeMode preferences", async () => {
    expect(resolveAgentConfig(await settings())).toMatchObject({
      provider: {
        name: "ds-openai",
        model: "configured-model",
        thinking: "high",
        context_window: 1000000,
      },
      preferences: {
        auto_compaction: false,
        auto_retry: false,
        code_mode: { mode: "only", inline_budget: 8000 },
      },
    });
  });
  it("honors the configured default and isolates executable settings", async () => {
    const cfg = resolveAgentConfig(await settings({ YUKINO_AI_PROVIDER: undefined }));
    expect(cfg?.provider.name).toBe("other");
    expect(cfg?.preferences).not.toHaveProperty("enable_memory");
    expect(cfg?.preferences).not.toHaveProperty("enable_coordinator_mode");
    expect(cfg?.preferences).not.toHaveProperty("permission_mode");
  });
  it("selects only the enabled server matching an exact SDK tool name", async () => {
    const server = { name: "docs-search", command: "fixture" };
    const opt = { YUKINO_READONLY_MCP_TOOLS: "mcp__docs_search__query" };
    const cfg = resolveAgentConfig(
      await settings(opt, { mcp_servers: [server, { name: "docs", command: "other" }] }),
    );
    expect(cfg?.mcpServers).toEqual([server]);
    for (const mcp_servers of [
      [{ ...server, enabled: false }],
      [server, { ...server, name: "docs_search" }],
    ]) {
      const input = await settings(opt, { mcp_servers });
      expect(() => resolveAgentConfig(input)).toThrow("MCP");
    }
    const wildcard = await settings(
      { YUKINO_READONLY_MCP_TOOLS: "mcp__docs_search__*" },
      { mcp_servers: [server] },
    );
    expect(() => resolveAgentConfig(wildcard)).toThrow("MCP");
  });
  it("validates endpoint and service limits", () => {
    expect(envSchema.safeParse({ YUKINO_AI_BASE_URL: "file:///tmp" }).success).toBe(false);
    expect(envSchema.safeParse({ AGENT_INTERACTION_TIMEOUT_MS: -1 }).success).toBe(false);
  });
  it("drops old model capabilities", async () => {
    const cfg = resolveAgentConfig(
      await settings(
        { YUKINO_AI_MODEL: "override-model" },
        {
          providers: [
            {
              name: "ds-openai",
              base_url: "https://example.com",
              model: "old",
              protocol: "openai-compat",
              reasoning: false,
            },
          ],
        },
      ),
    );
    expect(cfg?.provider.model).toBe("override-model");
    expect(cfg?.provider.reasoning).toBeUndefined();
  });
  it("requires separate credentials for an endpoint override", async () => {
    const config = await settings({
      YUKINO_AI_BASE_URL: "https://env.example",
      YUKINO_AI_MODEL: "env-model",
    });
    expect(() => resolveAgentConfig(config)).toThrow("YUKINO_AI_API_KEY");
    const resolved = resolveAgentConfig({ ...config, YUKINO_AI_API_KEY: "env-key" });
    expect(resolved?.provider.api_key).toBe("env-key");
    expect(resolved?.provider.base_url).toBe("https://env.example");
  });
  it("rejects ambiguous provider credentials", async () => {
    const providers = ["one", "two"].map((host) => ({
      name: "ds-openai",
      model: "model",
      protocol: "openai-compat",
      base_url: `https://${host}.example`,
    }));
    const config = await settings({}, { providers });
    expect(() => resolveAgentConfig(config)).toThrow("Ambiguous");
  });
  it("reports an unknown provider", async () => {
    const config = await settings({ YUKINO_AI_PROVIDER: "missing" });
    expect(() => resolveAgentConfig(config)).toThrow("Yukino provider not found: missing");
  });
  it("fails on an explicit missing file even with a complete environment provider", async () => {
    const input = await settings({
      YUKINO_CONFIG_PATH: "/missing/config.yaml",
      YUKINO_AI_BASE_URL: "https://example.com",
      YUKINO_AI_MODEL: "env-model",
    });
    expect(() => resolveAgentConfig(input)).toThrow();
  });
  it("distinguishes disabled, partial and standalone chat configurations", async () => {
    const settingsWithoutModel = await settings(
      { YUKINO_AI_PROVIDER: undefined },
      { providers: [] },
    );
    expect(resolveAgentConfig(settingsWithoutModel)).toBeNull();
    expect(() =>
      resolveAgentConfig({ ...settingsWithoutModel, YUKINO_AI_MODEL: "incomplete" }),
    ).toThrow("Incomplete");
    expect(
      resolveAgentConfig({
        ...settingsWithoutModel,
        YUKINO_AI_MODEL: "env-model",
        YUKINO_AI_BASE_URL: "https://example.com",
      })?.provider.model,
    ).toBe("env-model");
  });
});
