import {
  type CodeModeConfig,
  type HookConfig,
  loadConfig,
  type MCPServerConfig,
  memoryEnabled,
  type ProviderConfig,
} from "@yukino.js/yukino";
import { env } from "../config/env.js";

export interface AgentConfig {
  provider: ProviderConfig;
  mcpServers: MCPServerConfig[];
  hooks: HookConfig[];
  /** Auto-memory switch from config `enable_memory` (defaults to enabled). */
  memoryEnabled: boolean;
  permissionMode: string;
  codeMode?: CodeModeConfig;
}

let cached: AgentConfig | null | undefined;

export function loadAgentConfig(): AgentConfig | null {
  if (cached !== undefined) return cached;
  cached = resolveAgentConfig();
  return cached;
}

export function resolveAgentConfig(settings: typeof env = env): AgentConfig | null {
  if (!settings.YUKINO_AI_BASE_URL || !settings.YUKINO_AI_MODEL) {
    const cfg = loadConfig(settings.YUKINO_CONFIG_PATH, { allowEmptyProviders: true });
    if (cfg.providers.length > 0) {
      const provider = cfg.providers.find((entry) => entry.name === settings.YUKINO_AI_PROVIDER);
      if (!provider) throw new Error(`Yukino provider not found: ${settings.YUKINO_AI_PROVIDER}`);
      return {
        provider: {
          ...provider,
          ...(settings.YUKINO_AI_BASE_URL && { base_url: settings.YUKINO_AI_BASE_URL }),
          ...(settings.YUKINO_AI_MODEL && { model: settings.YUKINO_AI_MODEL }),
          ...(settings.YUKINO_AI_PROTOCOL && { protocol: settings.YUKINO_AI_PROTOCOL }),
          ...(settings.YUKINO_AI_API_KEY && { api_key: settings.YUKINO_AI_API_KEY }),
        },
        mcpServers: cfg.mcp_servers,
        hooks: cfg.hooks,
        memoryEnabled: memoryEnabled(cfg),
        permissionMode: cfg.permission_mode ?? "default",
        codeMode: {
          ...cfg.code_mode,
          ...(settings.YUKINO_CODE_MODE && { mode: settings.YUKINO_CODE_MODE }),
        },
      };
    }
  }
  if (settings.YUKINO_AI_BASE_URL === "" || settings.YUKINO_AI_MODEL === "") {
    return null;
  }
  return {
    provider: {
      name: "yukino",
      protocol: settings.YUKINO_AI_PROTOCOL === "" ? "openai-compat" : settings.YUKINO_AI_PROTOCOL,
      base_url: settings.YUKINO_AI_BASE_URL,
      model: settings.YUKINO_AI_MODEL,
      ...(settings.YUKINO_AI_API_KEY ? { api_key: settings.YUKINO_AI_API_KEY } : {}),
    },
    mcpServers: [],
    hooks: [],
    memoryEnabled: true,
    permissionMode: "default",
    codeMode: { mode: settings.YUKINO_CODE_MODE ?? "on", inline_budget: 12000 },
  };
}
