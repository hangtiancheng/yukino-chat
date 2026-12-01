import assert from "node:assert/strict";
import WebSocket from "ws";

const base = process.env.SMOKE_BASE ?? "http://localhost:8000";
const response = await fetch(`${base}/register`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ telephone: `137${String(Date.now()).slice(-8)}`, password: "SdkSmoke123!", nickname: "SDK smoke" }),
});
const registered = await response.json();
assert.equal(registered.code, 200, registered.message);
const { token, user_info: user } = registered.data;
const origin = new URL(base);
origin.protocol = origin.protocol === "https:" ? "wss:" : "ws:";
const messages = [];
const sockets = [];
function connect(path) {
  const socket = new WebSocket(new URL(path, origin));
  sockets.push(socket);
  socket.on("message", (data) => {
    const text = String(data);
    if (text.startsWith("{")) messages.push(JSON.parse(text));
  });
  return socket;
}
const waitFor = async (predicate, timeout = 60_000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const failure = messages.find((message) => message.method === "agent/error");
    assert.equal(failure, undefined, failure?.params?.message);
    const match = messages.find(predicate);
    if (match) return match;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Timed out waiting for agent event");
};
try {
  connect(`/agent/ws?token=${encodeURIComponent(token)}`);
  await waitFor((message) => message.method === "session/connected");
  const chat = connect(`/wss?token=${encodeURIComponent(token)}&client_id=${user.uuid}`);
  await new Promise((resolve, reject) => { chat.once("open", resolve); chat.once("error", reject); });
  chat.send(JSON.stringify({ session_id: "", type: 0, receive_id: "UYUKINOAGENT", content: 'Use the CodeMode tool exactly once. Execute this JavaScript: return {value: "SDK_CODEMODE_OK", bash: typeof tools.Bash, write: typeof tools.WriteFile}; Then reply with only SDK_CODEMODE_OK. Do not use any other tool.' }));
  await waitFor((message) => message.method === "agent/loop_complete");
  const use = messages.find((message) => message.method === "agent/tool_use" && message.params.toolName === "CodeMode");
  assert.ok(use, "Expected a real CodeMode invocation");
  const result = messages.find((message) => message.method === "agent/tool_result" && message.params.toolId === use.params.toolId);
  assert.ok(result);
  assert.equal(result.params.isError, false, result.params.output);
  assert.ok(result.params.output.includes('"bash":"undefined"'), result.params.output);
  assert.ok(result.params.output.includes('"write":"undefined"'), result.params.output);
  const reply = await waitFor((message) => message.method === "agent/stream_end" && message.params.text.includes("SDK_CODEMODE_OK"));
  assert.ok(reply.params.messageId, "Assistant reply must be persisted");
  console.log("Live HTTP auth, chat WebSocket, ds-openai and read-only CodeMode passed");
} finally {
  for (const socket of sockets) socket.close();
}
