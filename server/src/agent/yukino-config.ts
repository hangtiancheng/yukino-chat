import {
  AppConfigSchema,
  type CodeModeConfig,
  CodeModeConfigSchema,
  getConfigSourcePath,
  type HookConfig,
  loadConfig,
  memoryEnabled,
} from "@yukino.js/yukino";
import type { MCPServerConfig, PermissionMode, ProviderConfig } from "@yukino.js/yukino/sdk";
import { env } from "../config/env.js";

export interface AgentConfig {
  provider: ProviderConfig;
  mcpServers: MCPServerConfig[];
  hooks: HookConfig[];
  /** Auto-memory switch from config `enable_memory` (defaults to enabled). */
  memoryEnabled: boolean;
  permissionMode: PermissionMode;
  codeMode?: CodeModeConfig;
}

let cached: AgentConfig | null | undefined;

export function loadAgentConfig(): AgentConfig | null {
  if (cached !== undefined) return cached;
  cached = resolveAgentConfig();
  return cached;
}

export function resolveAgentConfig(settings: typeof env = env): AgentConfig | null {
  const envProvider = Boolean(settings.YUKINO_AI_BASE_URL && settings.YUKINO_AI_MODEL);
  const cfg = readAgentConfigFile(settings.YUKINO_CONFIG_PATH, envProvider);
  const provider = cfg.providers.find((entry) => entry.name === settings.YUKINO_AI_PROVIDER);
  if (!provider && !envProvider) {
    if (cfg.providers.length > 0) {
      throw new Error(`Yukino provider not found: ${settings.YUKINO_AI_PROVIDER}`);
    }
    return null;
  }
  return {
    provider: {
      ...provider,
      name: provider?.name ?? "yukino",
      protocol: settings.YUKINO_AI_PROTOCOL || provider?.protocol || "openai-compat",
      base_url: settings.YUKINO_AI_BASE_URL || provider?.base_url || "",
      model: settings.YUKINO_AI_MODEL || provider?.model || "",
      ...(settings.YUKINO_AI_API_KEY && { api_key: settings.YUKINO_AI_API_KEY }),
    },
    mcpServers: cfg.mcp_servers,
    hooks: cfg.hooks,
    memoryEnabled: memoryEnabled(cfg),
    permissionMode: cfg.permission_mode ?? "default",
    codeMode: CodeModeConfigSchema.parse({
      ...cfg.code_mode,
      mode: settings.YUKINO_CODE_MODE ?? (getConfigSourcePath(cfg) ? cfg.code_mode.mode : "on"),
    }),
  };
}

function readAgentConfigFile(path: string | undefined, envProvider: boolean) {
  try {
    return loadConfig(path, { allowEmptyProviders: true });
  } catch (error) {
    if (envProvider && error instanceof Error && "code" in error && error.code === "ENOENT") {
      return AppConfigSchema.parse({});
    }
    throw error;
  }
}
