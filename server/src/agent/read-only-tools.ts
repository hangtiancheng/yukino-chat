/**
 * Read-only tool policy for the chat-embedded Yukino agent.
 *
 * Multi-user isolation model — every user gets one AgentRuntime with a private
 * workspace (.yukino/chat/<uid>), and this module makes sure the agent cannot
 * reach outside it:
 *
 * - The SDK registry applies the allowlist to tool discovery and invocation,
 *   including CodeMode and MCP dispatch.
 *   Write/command tools (Bash, EditFile, WriteFile, worktree, teams, subagent
 *   spawning, plan-mode control) are excluded entirely.
 * - containReadTools() wraps the path-based read tools so ReadFile/Glob/Grep
 *   only resolve paths inside the user's own workspace. Yukino's permission
 *   layer path-sandboxes writes only, so without this a ReadFile call could
 *   reach another user's workspace or host files (~/.yukino/config.yaml).
 * - WebFetch is guarded by a public-address check (blocks loopback, private,
 *   link-local and reserved ranges, including DNS-resolved ones).
 * - Skill forks borrow tools from the same registry and inherit their guards.
 */

import { lookup } from "node:dns/promises";
import { realpathSync } from "node:fs";
import { get as httpGet } from "node:http";
import { get as httpsGet } from "node:https";
import { isIP } from "node:net";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

import type { Tool, ToolContext, ToolRegistry, ToolResult } from "@yukino.js/yukino/tools";
import { asErrorString, isPublicIpAddress } from "@yukino.js/yukino/utils";

/**
 * Tools the chat agent may use. This mirrors every read-category tool that
 * the SDK registers, plus the
 * per-session internal-state tools (task board, goal) and the MCP gateway.
 *
 * Deliberately excluded even though the library tags them "read":
 *   - EnterPlanMode / ExitPlanMode — they flip permissionMode, which would let
 *     the model escape the always-read-only chat invariant.
 *   - TeamList — team orchestration is disabled (enableCoordinatorMode: false),
 *     so it can only ever return an empty list.
 *   - LSP — language-server integration is intentionally not wired into the
 *     chat host (no `lsp_servers` are ever configured).
 *
 * External tools require an exact operator-controlled allowlist.
 */
const READ_ONLY_TOOLS = [
  "CodeMode",
  // File / code inspection (path-contained by containReadTools).
  "ReadFile",
  "Glob",
  "Grep",
  // Network read (public-address guarded by containReadTools).
  "WebFetch",
  // Tool discovery + the gateway that actually invokes MCP tools.
  "ToolSearch",

  // Skills (re-registered with a read-only fork host in applyReadOnlyPolicy).
  "LoadSkill",
  // Interaction and structured output.
  "AskUserQuestion",
  "SyntheticOutput",
  // Per-session internal state — no filesystem mutation.
  "TodoWrite",
  "TaskOutput",
  "Goal",
] as const;

export function applyReadOnlyToolPolicy(
  registry: ToolRegistry,
  root: string,
  external: string[] = [],
): void {
  if (external.some((n) => !/^mcp__\w+__\w+$/u.test(n)))
    throw new Error("Invalid MCP tool allowlist");
  registry.setPolicy({
    ...registry.getPolicy(),
    role: "readonly",
    allowlist: [...READ_ONLY_TOOLS, ...external, ...(external.length ? ["McpCall"] : [])],
  });
  containReadTools(registry, root);
}

/* ------------------------------ path containment ------------------------------ */

/** Mirrors yukino's resolveToolPath "~" expansion. */
function expandHome(raw: string): string {
  if (raw === "~") return homedir();
  if (raw.startsWith("~/")) return join(homedir(), raw.slice(2));
  return raw;
}

/** Resolves symlinks through the deepest existing ancestor (yukino canonicalPath semantics). */
export function canonicalize(target: string): string {
  let current = resolve(target);
  const missing: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(current), ...missing);
    } catch {
      const parent = dirname(current);
      if (parent === current) return resolve(target);
      missing.unshift(basename(current));
      current = parent;
    }
  }
}

/** True when the (symlink-resolved) target stays inside the (resolved) root. */
export function isPathContained(root: string, target: string): boolean {
  const rel = relative(canonicalize(root), canonicalize(target));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** Resolves raw against root (with "~" expansion); null when it escapes root. */
export function containedPath(root: string, raw: string): string | null {
  const absolute = resolve(root, expandHome(raw));
  return isPathContained(root, absolute) ? absolute : null;
}

const PARENT_SEGMENT = /(?:^|[/\\])\.\.(?:[/\\]|$)/u;

/** True for ".." path segments or absolute paths inside glob patterns. */
export function patternEscapes(pattern: string): boolean {
  return (
    pattern.startsWith("~") ||
    pattern.includes("\\") ||
    pattern.includes("..") ||
    PARENT_SEGMENT.test(pattern) ||
    isAbsolute(pattern)
  );
}

/* --------------------------------- tool wrapping --------------------------------- */

type Guard = (
  args: Record<string, unknown>,
  ctx: ToolContext,
) => Promise<ToolResult | null> | ToolResult | null;

function guarded(tool: Tool, guard: Guard): Tool {
  return {
    name: tool.name,
    description: tool.description,
    category: tool.category,
    deferred: tool.deferred,
    parameters: tool.parameters?.bind(tool),
    schema: tool.schema.bind(tool),
    isAvailable: tool.isAvailable?.bind(tool),
    isConcurrencySafe: tool.isConcurrencySafe?.bind(tool),
    permissionArguments: tool.permissionArguments?.bind(tool),
    execute: async (ctx, args) => {
      const scoped = { ...ctx };
      return (await guard(args, scoped)) ?? tool.execute(scoped, args);
    },
  };
}

/** Path arguments that must stay inside the workspace, per tool. */
const PATH_ARGS: Record<string, readonly string[]> = {
  ReadFile: ["file_path"],
  Glob: ["path"],
  Grep: ["path"],
};

/** Glob-style pattern arguments that must not traverse upward or go absolute. */
const PATTERN_ARGS: Record<string, readonly string[]> = {
  Glob: ["pattern"],
};

/* ------------------------------- public URL guard ------------------------------- */

function unbracketedHostname(url: URL): string {
  const { hostname } = url;
  return hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
}

/** Rejects URLs that are not http(s) or that resolve to any non-public address. */
export async function assertPublicHttpUrl(input: string): Promise<void> {
  await publicTarget(input);
}
async function publicTarget(input: string) {
  const url = new URL(input);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`unsupported protocol "${url.protocol}"`);
  }
  if (url.username || url.password) {
    throw new Error("URL must not contain credentials");
  }
  const hostname = unbracketedHostname(url);
  const addresses = isIP(hostname)
    ? [hostname]
    : (await lookup(hostname, { all: true, order: "verbatim" })).map((entry) => entry.address);
  if (addresses.length === 0 || addresses.some((address) => !isPublicIpAddress(address))) {
    throw new Error("URL resolves to a non-public network address");
  }
  return { url, hostname, address: addresses[0] };
}

export async function fetchPublic(input: string, abort?: AbortSignal) {
  const signal = AbortSignal.any([AbortSignal.timeout(15000), ...(abort ? [abort] : [])]);
  let target = input;
  for (let hop = 0; hop <= 4; hop++) {
    signal.throwIfAborted();
    const { url, hostname, address } = await publicTarget(target);
    signal.throwIfAborted();
    // Use the vetted literal for TCP, retaining the original Host, SNI and TLS identity.
    const secure = url.protocol === "https:";
    const res = await new Promise<import("node:http").IncomingMessage>((accept, reject) => {
      const get = secure ? httpsGet : httpGet;
      get(
        {
          hostname: address,
          port: url.port || (secure ? 443 : 80),
          path: url.pathname + url.search,
          headers: { host: url.host, accept: "text/*,application/json" },
          agent: false,
          signal,
          ...(secure && !isIP(hostname) && { servername: hostname }),
        },
        accept,
      ).on("error", reject);
    });
    const code = res.statusCode ?? 0;
    if (code >= 300 && code < 400 && res.headers.location) {
      res.destroy();
      target = new URL(res.headers.location, url).href;
      continue;
    }
    if (code < 200 || code >= 300) {
      res.destroy();
      throw new Error("HTTP " + code);
    }
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of res) {
      bytes += chunk.length;
      if (bytes > 1024 * 1024) throw new Error("Response exceeds 1 MiB");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString("utf8").slice(0, 50000);
  }
  throw new Error("Too many redirects");
}

function denyOutsideWorkspace(toolName: string, value: string): ToolResult {
  return {
    output:
      `Error: ${toolName} denied — "${value}" is outside this user's workspace. ` +
      "The chat agent can only read files inside its own workspace.",
    isError: true,
  };
}

/**
 * Re-registers ReadFile/Glob/Grep/WebFetch with multi-user containment guards.
 * Instances are replaced in place, so subagent registries that borrow from
 * this one inherit the wrapped tools.
 */
export function containReadTools(registry: ToolRegistry, root: string): void {
  for (const [name, pathArgs] of Object.entries(PATH_ARGS)) {
    const tool = registry.get(name);
    if (!tool) continue;
    const patternArgs = PATTERN_ARGS[name] ?? [];
    registry.replaceTools(
      [name],
      [
        guarded(tool, (args, ctx) => {
          if (resolve(ctx.cwd) !== resolve(root)) return denyOutsideWorkspace(name, ctx.cwd);
          const checker = ctx.permissionChecker;
          if (checker) {
            const scoped = checker.forCwd(root);
            scoped.canReadSearchPath = (path) =>
              isPathContained(root, path) && checker.canReadSearchPath(path);
            scoped.canTraverseSearchPath = (path) =>
              isPathContained(root, path) && checker.canTraverseSearchPath(path);
            ctx.permissionChecker = scoped;
          }
          for (const key of pathArgs) {
            const raw = args[key];
            if (typeof raw !== "string" || raw === "") continue;
            if (containedPath(root, raw) === null) return denyOutsideWorkspace(name, raw);
          }
          for (const key of patternArgs) {
            const raw = args[key];
            if (typeof raw === "string" && patternEscapes(raw)) {
              return denyOutsideWorkspace(name, raw);
            }
          }
          return null;
        }),
      ],
    );
  }

  const webFetch = registry.get("WebFetch");
  if (webFetch) {
    registry.replaceTools(
      ["WebFetch"],
      [
        guarded(webFetch, async (args, ctx) => {
          const url = args.url;
          try {
            if (typeof url !== "string") throw new Error("Missing URL");
            return { output: await fetchPublic(url, ctx.abortSignal), isError: false };
          } catch (err) {
            return {
              output: `Error: cannot fetch ${url} — ${asErrorString(err)}`,
              isError: true,
            };
          }
        }),
      ],
    );
  }
}
