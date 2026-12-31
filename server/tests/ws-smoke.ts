import assert from "node:assert";
import WebSocket from "ws";

const BASE = process.env.SMOKE_BASE ?? "http://localhost:8000";
const WS_URL = BASE.replace(/^http/, "ws");

interface Envelope<T> {
  code: number;
  message: string;
  data: T;
}

interface RegisterData {
  token: string;
  user_info: { uuid: string };
}

interface SessionRow {
  user_id: string;
  last_message: string;
  unread_cnt: number;
}

interface ChatFrame {
  type: number;
  content: string;
  send_id: string;
  send_name: string;
  uuid: string;
  av_data: string;
  call_media?: "audio" | "video";
}

interface AgentConnectedFrame {
  method: string;
  params: { model: string; ready: boolean; permissionMode: string };
}

interface AgentCommandsFrame {
  method: string;
  params: { commands: { name: string; description: string }[] };
}

interface JsonRpcResultFrame {
  result: unknown;
}

interface JsonRpcErrorFrame {
  error: { code: number };
}

interface AgentRunStartFrame {
  params: { userMessageId: string };
}

async function post<T>(
  path: string,
  body: unknown,
  token?: string,
  expectCode = 200,
): Promise<Envelope<T>> {
  const res = await fetch(BASE + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body ?? {}),
  });
  assert.equal(res.status, 200, `${path}: HTTP ${res.status}`);
  const json = (await res.json()) as Envelope<T>;
  assert.equal(json.code, expectCode, `${path}: ${JSON.stringify(json).slice(0, 200)}`);
  return json;
}

const rand = (): string => String(Date.now()).slice(-8);
const A_PHONE = `138${rand()}`;
const B_PHONE = `139${rand()}`;

interface QueueItem {
  text: string;
  seen?: boolean;
}

class Sock {
  ws: WebSocket;
  queue: QueueItem[] = [];
  closed: Promise<number>;
  opened: Promise<void>;

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.closed = new Promise<number>((resolve) => {
      this.ws.on("close", resolve);
    });
    this.opened = new Promise<void>((resolve, reject) => {
      this.ws.on("open", () => resolve());
      this.ws.on("error", reject);
    });
    this.ws.on("message", (data) => {
      const item: QueueItem = { text: String(data) };
      this.queue.push(item);
    });
    this.ws.on("close", (code, reason) => {
      if (process.env.SMOKE_VERBOSE) {
        console.log(`CLIENT close code=${code} reason=${reason} at ${Date.now() % 100000}`);
      }
    });
    this.ws.on("pong", () => {});
  }

  async next(
    timeoutMs = 5000,
    predicate: ((item: QueueItem) => boolean) | null = null,
  ): Promise<QueueItem> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const idx = this.queue.findIndex((q) => !q.seen && (predicate ? predicate(q) : true));
      if (idx >= 0) {
        const item = this.queue[idx];
        assert.ok(item);
        item.seen = true;
        return item;
      }
      if (Date.now() > deadline) {
        throw new Error(
          `timeout waiting for frame (predicate: ${predicate ? "yes" : "no"}); queue: ${JSON.stringify(
            this.queue.filter((q) => !q.seen).slice(0, 5),
          )}`,
        );
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    }
  }

  send(obj: unknown): void {
    this.ws.send(typeof obj === "string" ? obj : JSON.stringify(obj));
  }
}

const parse = <T>(item: QueueItem): T => JSON.parse(item.text) as T;

const a = await post<RegisterData>("/register", {
  telephone: A_PHONE,
  password: "secret123",
  nickname: "Alice",
});
const b = await post<RegisterData>("/register", {
  telephone: B_PHONE,
  password: "secret123",
  nickname: "Bob",
});
const tokenA = a.data.token;
const tokenB = b.data.token;
const uuidA = a.data.user_info.uuid;
const uuidB = b.data.user_info.uuid;
await post("/contact/apply-contact", { contact_id: uuidB, contact_type: 0 }, tokenA);
const request = (await post<{ apply_id: string }[]>("/contact/get-new-contact-list", {}, tokenB))
  .data[0];
assert.ok(request);
await post("/contact/pass-contact-apply", { apply_id: request.apply_id }, tokenB);
const groupId = (
  await post<{ uuid: string }>(
    "/group/create-group",
    { name: `WS Group ${rand()}`, add_mode: 0, member_ids: [uuidB] },
    tokenA,
  )
).data.uuid;
console.log("users + group ready");

const sockA = new Sock(`${WS_URL}/wss?token=${tokenA}&client_id=${uuidA}`);
await sockA.opened;
const welcomeA = await sockA.next();
assert.equal(welcomeA.text, "welcome to yukino chat");

const sockB = new Sock(`${WS_URL}/wss?token=${tokenB}`);
await sockB.opened;
await sockB.next();

await sockA.next(5000, (q) => {
  try {
    const f = parse<ChatFrame>(q);
    return f.type === 5 && f.content === "online";
  } catch {
    return false;
  }
});
console.log("handshake + presence ok");
sockA.send({ type: 5, content: "invalid system message", receive_id: uuidB });
await sockA.next(5000, (q) => q.text.includes('"type":-1'));
await post("/contact/black-contact", { contact_id: uuidA }, tokenB);
sockA.send({ type: 0, content: "blocked message", receive_id: uuidB });
await sockA.next(5000, (q) => q.text.includes('"type":-1'));
await post("/contact/cancel-black-contact", { contact_id: uuidA }, tokenB);
assert.equal((await post("/message/get-message-list", { receive_id: uuidB }, tokenA)).data, null);

sockA.send({ session_id: "", type: 0, content: "hello bob", receive_id: uuidB });
const dmAtB = await sockB.next(5000, (q) => q.text.includes("hello bob"));
const dmFrame = parse<ChatFrame>(dmAtB);
assert.equal(dmFrame.send_id, uuidA);
assert.equal(dmFrame.send_name, "Alice");
assert.match(dmFrame.uuid, /^M[0-9A-Za-z]{11}$/);
await sockA.next(5000, (q) => q.text.includes("hello bob"));

sockA.send({ session_id: "", type: 0, content: "hello group", receive_id: groupId });
await sockB.next(5000, (q) => q.text.includes("hello group"));
await sockA.next(5000, (q) => q.text.includes("hello group"));
console.log("dm + group fan-out ok");

const sessList = await post<SessionRow[]>("/session/get-user-session-list", {}, tokenB);
const aliceSess = sessList.data.find((s) => s.user_id === uuidA);
assert.ok(aliceSess);
assert.equal(aliceSess.last_message, "hello bob");
assert.equal(aliceSess.unread_cnt, 1);
await post<unknown>("/session/mark-session-read", { receive_id: uuidA }, tokenB);
const afterRead = await post<SessionRow[]>("/session/get-user-session-list", {}, tokenB);
const readSess = afterRead.data.find((s) => s.user_id === uuidA);
assert.ok(readSess);
assert.equal(readSess.unread_cnt, 0);
console.log("unread + read cursor ok");

sockA.send({
  session_id: "",
  type: 3,
  content: "",
  receive_id: "UYUKINOAGENT",
  av_data: JSON.stringify({ messageId: "PROXY", type: "start_call", room_id: "" }),
});
const failed = await sockA.next(5000, (q) => q.text.includes("call_failed"));
const failedFrame = parse<ChatFrame>(failed);
assert.equal(failedFrame.send_id, "SYSTEM");
assert.equal(
  (JSON.parse(failedFrame.av_data) as { reason: string }).reason,
  "Yukino is a text-only assistant and cannot take calls",
);
console.log("call_failed ok");

const sockA2 = new Sock(`${WS_URL}/wss?token=${tokenA}&client_id=${uuidA}`);
await sockA2.opened;
const evicted = await Promise.race([
  sockA.closed,
  new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("first socket not evicted")), 5000),
  ),
]);
assert.equal(evicted, 4001);
sockA2.send({ session_id: "", type: 0, content: "after eviction", receive_id: uuidB });
await sockB.next(5000, (q) => q.text.includes("after eviction"));
console.log("eviction + re-presence ok");

function signal(socket: Sock, receiveId: string, type: string, media = "video") {
  socket.send({
    session_id: "",
    type: 3,
    content: "",
    receive_id: receiveId,
    av_data: JSON.stringify({ messageId: "PROXY", type, media }),
  });
}

async function nextRecord(socket: Sock) {
  const frame = await socket.next(5000, (q) => q.text.includes('"type":6'));
  return parse<ChatFrame>(frame);
}

const records: string[] = [];
for (const leaver of [sockA2, sockB, sockA2]) {
  signal(sockA2, uuidB, "start_call");
  await sockB.next(5000, (q) => q.text.includes("start_call"));
  signal(sockB, uuidA, "receive_call");
  await sockA2.next(5000, (q) => q.text.includes("receive_call"));
  signal(leaver, leaver === sockB ? uuidA : uuidB, "leave_call");
  const peer = leaver === sockB ? sockA2 : sockB;
  await peer.next(5000, (q) => q.text.includes("leave_call"));
  const record = await nextRecord(sockA2);
  assert.equal(record.uuid, (await nextRecord(sockB)).uuid);
  assert.equal(record.call_media, "video");
  assert.equal(record.send_id, uuidA);
  assert.match(record.content, /^Video call · \d+:\d{2}$/);
  records.push(record.uuid);
}
console.log("direct call redial ok");

signal(sockB, uuidA, "start_call", "audio");
await sockA2.next(5000, (q) => q.text.includes("start_call"));
signal(sockA2, uuidB, "reject_call");
const declined = await nextRecord(sockB);
assert.equal(declined.call_media, "audio");
assert.equal(declined.content, "Audio call · Declined");
assert.equal(declined.send_id, uuidB);
records.push(declined.uuid);

const history = await post<ChatFrame[]>("/message/get-message-list", { receive_id: uuidB }, tokenA);
assert.deepEqual(
  history.data.filter((m) => m.type === 6).map((m) => m.uuid),
  records,
);
assert.equal(history.data.at(-1)?.call_media, "audio");
assert.ok(!history.data.some((m) => m.type === 3));

signal(sockA2, groupId, "start_call", "audio");
await sockB.next(5000, (q) => q.text.includes("start_call"));
signal(sockB, groupId, "join_call");
await sockA2.next(5000, (q) => q.text.includes("join_call"));
signal(sockA2, groupId, "leave_call");
await sockB.next(5000, (q) => q.text.includes("leave_call"));
signal(sockB, groupId, "leave_call");
const groupRecord = await nextRecord(sockB);
assert.equal(groupRecord.call_media, "audio");
assert.equal(groupRecord.send_id, uuidA);
const groupHistory = await post<ChatFrame[]>(
  "/message/get-group-message-list",
  { group_id: groupId },
  tokenB,
);
assert.deepEqual(
  groupHistory.data.filter((m) => m.type === 6).map((m) => m.uuid),
  [groupRecord.uuid],
);
console.log("direct + group call history ok");

const secondLogin = await post<RegisterData>("/login", {
  telephone: B_PHONE,
  password: "secret123",
});
const replacement = secondLogin.data.token;
assert.notEqual(replacement, tokenB);
assert.equal(await sockB.closed, 4001);
await post("/user/get-user-info", {}, tokenB, 401);
const stale = new Sock(`${WS_URL}/wss?token=${tokenB}`);
await stale.opened;
assert.equal(await stale.closed, 4001);
await post("/user/get-user-info", {}, replacement);
await post("/user/ws-logout", {}, replacement);
await post("/user/get-user-info", {}, replacement, 401);
console.log("single login and logout ok");

const agentSock = new Sock(`${WS_URL}/agent/ws?token=${tokenA}`);
await agentSock.opened;
const connected = parse<AgentConnectedFrame>(await agentSock.next(60000));
assert.equal(connected.method, "session/connected");
assert.equal(typeof connected.params.model, "string");
assert.equal(connected.params.ready, true);
const commands = parse<AgentCommandsFrame>(await agentSock.next(60000));
assert.equal(commands.method, "session/commands");
assert.ok(
  Array.isArray(commands.params.commands),
  "session/commands params.commands must be an array",
);
assert.ok(
  commands.params.commands.every(
    (c) => typeof c.name === "string" && typeof c.description === "string",
  ),
  "each command needs name + description",
);

agentSock.send("null");
await agentSock.next(5000, (q) => q.text.includes("-32600"));
agentSock.send({ jsonrpc: "2.0", id: 1, method: "ping" });
const pong = parse<JsonRpcResultFrame>(
  await agentSock.next(5000, (q) => q.text.includes('"id":1')),
);
assert.deepEqual(pong.result, {});

agentSock.send({ jsonrpc: "2.0", id: 2, method: "bogus/method" });
const errResp = parse<JsonRpcErrorFrame>(
  await agentSock.next(5000, (q) => q.text.includes('"id":2')),
);
assert.equal(errResp.error.code, -32601);
console.log(
  "agent ws handshake ok (model:",
  connected.params.model,
  "mode:",
  connected.params.permissionMode,
  ")",
);

agentSock.send({ jsonrpc: "2.0", id: 10, method: "ping" });
await agentSock.next(5000, (q) => q.text.includes('"id":10'));
console.log("sockA2 readyState before DM:", sockA2.ws.readyState);
sockA2.send({
  session_id: "",
  type: 0,
  content: process.env.SMOKE_REPLY ? "smoke test prompt" : "/help",
  receive_id: "UYUKINOAGENT",
});
const runStart = await agentSock.next(15000, (q) => q.text.includes("agent/run_start"));
const runStartFrame = parse<AgentRunStartFrame>(runStart);
assert.match(runStartFrame.params.userMessageId, /^M[0-9A-Za-z]{11}$/);
console.log("agent dispatch ok (userMessageId:", runStartFrame.params.userMessageId, ")");
if (process.env.SMOKE_REPLY) {
  const response = await sockA2.next(30000, (q) => q.text.includes('"send_id":"UYUKINOAGENT"'));
  assert.equal(parse<ChatFrame>(response).content, process.env.SMOKE_REPLY);
} else {
  await agentSock.next(10000, (q) => q.text.includes("Available commands"));
}
await agentSock.next(10000, (q) => q.text.includes("session/command_done"));

const nonAdmin = await fetch(`${BASE}/dashboard/ws?token=${tokenA}`);
assert.equal(nonAdmin.status, 200);
assert.equal(((await nonAdmin.json()) as Envelope<unknown>).code, 403);
console.log("dashboard guard ok");

sockA2.ws.close();
agentSock.ws.close();
console.log("\nALL WS SMOKE TESTS PASSED");
process.exit(0);
