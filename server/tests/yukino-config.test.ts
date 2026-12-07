import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveAgentConfig } from "../src/agent/yukino-config.js";
import { env } from "../src/config/env.js";

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});
async function settings(overrides: Partial<typeof env> = {}) {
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
      enable_memory: false,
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
    YUKINO_CODE_MODE: undefined,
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
      memoryEnabled: false,
      codeMode: { mode: "only", inline_budget: 8000 },
    });
  });
  it("honors explicit model and CodeMode overrides", async () => {
    expect(
      resolveAgentConfig(
        await settings({ YUKINO_AI_MODEL: "override-model", YUKINO_CODE_MODE: "on" }),
      ),
    ).toMatchObject({
      provider: { model: "override-model" },
      codeMode: { mode: "on", inline_budget: 8000 },
    });
  });
  it("inherits chat settings when both provider URL and model are overridden", async () => {
    expect(
      resolveAgentConfig(
        await settings({
          YUKINO_AI_BASE_URL: "https://env.example",
          YUKINO_AI_MODEL: "env-model",
        }),
      ),
    ).toMatchObject({
      provider: {
        name: "ds-openai",
        base_url: "https://env.example",
        model: "env-model",
        api_key: "fixture-key",
      },
      codeMode: { mode: "only", inline_budget: 8000 },
      memoryEnabled: false,
    });
  });
  it("reports an unknown provider", async () => {
    const config = await settings({ YUKINO_AI_PROVIDER: "missing" });
    expect(() => resolveAgentConfig(config)).toThrow("Yukino provider not found: missing");
  });
  it("uses a complete environment provider without loading a config file", async () => {
    expect(
      resolveAgentConfig(
        await settings({
          YUKINO_CONFIG_PATH: "/missing/config.yaml",
          YUKINO_AI_MODEL: "env-model",
          YUKINO_AI_BASE_URL: "https://env.example",
          YUKINO_AI_API_KEY: "env-key",
        }),
      ),
    ).toMatchObject({
      provider: { model: "env-model", base_url: "https://env.example", api_key: "env-key" },
    });
  });
});
