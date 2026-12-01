import type { AgentEvent } from "@yukino.js/yukino";
import type { AgentSession, PromptInput, SessionEvent } from "@yukino.js/yukino/sdk";

export function toAgentEvent(event: SessionEvent): AgentEvent | undefined {
  switch (event.type) {
    case "stream_text":
      return { type: event.type, ...event.payload };
    case "thinking_text":
      return { type: event.type, ...event.payload };
    case "thinking_complete":
      return { type: event.type, ...event.payload };
    case "tool_use":
      return { type: event.type, ...event.payload };
    case "tool_result":
      return { type: event.type, ...event.payload };
    case "turn_complete":
      return { type: event.type, ...event.payload };
    case "loop_complete":
      return { type: event.type, ...event.payload };
    case "steering_delivered":
      return { type: event.type, ...event.payload };
    case "usage":
      return { type: event.type, ...event.payload };
    case "error":
      return { type: event.type, ...event.payload };
    case "compact":
      return { type: event.type, ...event.payload };
    case "retry":
      return { type: event.type, ...event.payload };
    case "permission_request":
      return { type: event.type, ...event.payload };
    default:
      return undefined;
  }
}

export async function runSessionTurn(
  session: AgentSession,
  input: string | PromptInput | null,
  consume: (event: AgentEvent) => Promise<void>,
  options: { signal?: AbortSignal; maxIterations?: number } = {},
) {
  options.signal?.throwIfAborted();
  let pending = Promise.resolve();
  let turns = 0;
  let limitReached = false;
  const unsubscribe = session.subscribe((event) => {
    if (event.source !== "agent") return;
    if (event.type === "turn_complete" && options.maxIterations) {
      turns++;
      const last = session.getMessages().at(-1);
      if (turns >= options.maxIterations && last?.toolResults?.length) {
        limitReached = true;
        void session.abort("foreground").catch(() => undefined);
      }
    }
    const agentEvent = toAgentEvent(event);
    if (!agentEvent) return;
    pending = pending
      .then(() => consume(agentEvent))
      .catch((error: unknown) => {
        void session.abort("foreground").catch(() => undefined);
        throw error;
      });
    void pending.catch(() => undefined);
  });
  try {
    const result =
      input === null
        ? await session.continueRun()
        : await session.prompt(input, options.signal ? { signal: options.signal } : {});
    await pending;
    if (limitReached)
      throw new Error(`Agent reached maximum iterations (${options.maxIterations})`);
    return result;
  } finally {
    unsubscribe();
    await pending;
  }
}
