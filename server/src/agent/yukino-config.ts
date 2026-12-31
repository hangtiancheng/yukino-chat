import { resolveInvocationProvider } from "@yukino.js/yukino/bootstrap";
import {
  type AppConfig,
  loadConfig,
  type ProviderConfig,
  type RuntimePreferences,
  RuntimePreferencesSchema,
  resolveDefaultProvider,
} from "@yukino.js/yukino/config";
import { type MCPServerConfig, mcpToolNamePrefix } from "@yukino.js/yukino/mcp";
import { env } from "../config/env.js";

export interface AgentConfig {
  provider: ProviderConfig;
  preferences: RuntimePreferences;
  mcpServers: MCPServerConfig[];
  readonlyMcpTools: string[];
  skills?: AppConfig["skills"];
}

let cached: AgentConfig | null | undefined;

export function loadAgentConfig(): AgentConfig | null {
  if (cached === undefined) cached = resolveAgentConfig();
  return cached;
}

function readOnlyIntegrations(servers: MCPServerConfig[], names: string) {
  const readonlyMcpTools = [
    ...new Set(
      names
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean),
    ),
  ];
  const selected = new Set<MCPServerConfig>();
  for (const name of readonlyMcpTools) {
    const matches = servers.filter((server) => {
      const prefix = mcpToolNamePrefix(server.name);
      return (
        server.enabled !== false &&
        name.startsWith(prefix) &&
        /^\w+$/u.test(name.slice(prefix.length))
      );
    });
    // SDK normalization can map distinct server names to the same tool prefix.
    if (matches.length !== 1 || !matches[0])
      throw new Error("Expected an unambiguous enabled MCP tool name");
    selected.add(matches[0]);
  }
  return { readonlyMcpTools, mcpServers: [...selected] };
}

export function resolveAgentConfig(settings: typeof env = env): AgentConfig | null {
  const cfg = loadConfig(settings.YUKINO_CONFIG_PATH, { allowEmptyProviders: true });
  const named = settings.YUKINO_AI_PROVIDER;
  const matches = named ? cfg.providers.filter((p) => p.name === named) : [];
  if (named && !matches.length) throw new Error(`Yukino provider not found: ${named}`);
  if (matches.length > 1) throw new Error(`Ambiguous Yukino provider: ${named}`);
  const provider = named
    ? matches[0]
    : cfg.providers.length
      ? resolveDefaultProvider(cfg.providers, cfg.default_provider)
      : undefined;
  const endpoint = settings.YUKINO_AI_BASE_URL || provider?.base_url;
  const model = settings.YUKINO_AI_MODEL || provider?.model;
  if (!endpoint || !model) {
    if (
      endpoint ||
      model ||
      settings.YUKINO_AI_PROTOCOL ||
      settings.YUKINO_AI_API_KEY ||
      settings.YUKINO_READONLY_MCP_TOOLS
    )
      throw new Error("Incomplete Yukino provider configuration");
    return null;
  }
  const protocol = settings.YUKINO_AI_PROTOCOL || provider?.protocol || "openai-compat";
  const inherit = provider && endpoint === provider.base_url && protocol === provider.protocol;
  if (provider && !inherit && !settings.YUKINO_AI_API_KEY)
    throw new Error("Set YUKINO_AI_API_KEY for a different provider endpoint or protocol");
  const target: ProviderConfig = {
    ...(inherit && provider),
    name: provider?.name ?? named ?? "chat",
    protocol,
    base_url: endpoint,
    model: inherit ? provider.model : model,
    ...(settings.YUKINO_AI_API_KEY && { api_key: settings.YUKINO_AI_API_KEY }),
  };
  return {
    provider: resolveInvocationProvider([target], 0, { model }),
    preferences: RuntimePreferencesSchema.parse(cfg),
    skills: cfg.skills,
    ...readOnlyIntegrations(cfg.mcp_servers, settings.YUKINO_READONLY_MCP_TOOLS),
  };
}
