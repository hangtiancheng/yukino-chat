import type { AgentSession, SessionEvent } from "@yukino.js/yukino";
import type { AgentEvent } from "@yukino.js/yukino/agent";

function toAgentEvent(event: SessionEvent): AgentEvent | undefined {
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
  input: string,
  consume: (event: AgentEvent) => Promise<void>,
) {
  let pending = Promise.resolve();
  const unsubscribe = session.subscribe((event) => {
    if (event.source !== "agent") return;
    const agentEvent = toAgentEvent(event);
    if (!agentEvent) return;
    pending = pending.then(async () => {
      try {
        await consume(agentEvent);
      } catch (error) {
        void session.abort("foreground").catch(() => undefined);
        throw error;
      }
    });
    void pending.catch(() => undefined);
  });
  try {
    return await session.prompt(input);
  } finally {
    unsubscribe();
    await pending;
  }
}
