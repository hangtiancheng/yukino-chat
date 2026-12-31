import assert from "node:assert";

const BASE = process.env.SMOKE_BASE ?? "http://localhost:8000";

interface Envelope<T> {
  code: number;
  message: string;
  data: T;
}

interface RegisterData {
  token: string;
  user_info: { uuid: string; created_at: string };
}

interface UserSearchRow {
  telephone: string;
  uuid: string;
  is_friend: boolean;
}

interface ContactApplyRow {
  user_id: string;
  apply_id: string;
}

interface ContactRow {
  user_id: string;
}

interface SessionRow {
  user_id: string;
  last_message_at: string;
}

interface GroupRow {
  group_id: string;
}

interface GroupMemberRow {
  user_id: string;
  is_owner: boolean;
}

async function post<T>(
  path: string,
  body: unknown,
  token?: string,
  expectCode: number | null = 200,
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
  if (expectCode !== null) {
    assert.equal(json.code, expectCode, `${path}: envelope ${JSON.stringify(json).slice(0, 200)}`);
  }
  return json;
}

const rand = (): string => String(Date.now()).slice(-8);
const A_PHONE = `138${rand()}`;
const B_PHONE = `139${rand()}`;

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
assert.match(uuidA, /^U[0-9A-Za-z]{11}$/);
assert.match(a.data.user_info.created_at, /^\d{4}\.\d{1,2}\.\d{1,2}$/);
console.log("register ok", uuidA, uuidB);

const bad = await post<unknown>(
  "/login",
  { telephone: A_PHONE, password: "wrong" },
  undefined,
  400,
);
assert.equal(bad.message, "incorrect password");
await post<unknown>("/user/get-user-info", {}, undefined, 401);
const info = await post<{ uuid: string }>("/user/get-user-info", {}, tokenA);
assert.equal(info.data.uuid, uuidA);
await post("/user/update-password", { telephone: A_PHONE, password: "changed123" }, undefined, 401);
await post(
  "/user/update-password",
  { current_password: "incorrect", password: "changed123" },
  tokenA,
  400,
);
await post("/session/open-session", { receive_id: uuidB }, tokenA, 400);
await post("/group/create-group", { name: "test", add_mode: 0, member_ids: [uuidB] }, tokenA, 400);
console.log("auth matrix ok");

const found = await post<UserSearchRow[]>("/user/search-user", { keyword: B_PHONE }, tokenA);
assert.ok(found.data[0]);
assert.equal(found.data[0].uuid, uuidB);
assert.match(found.data[0].telephone, /\*/);
await post("/user/update-user-info", { signature: "a".repeat(513) }, tokenA, 400);
assert.equal(found.data[0].is_friend, false);
await post<unknown>(
  "/contact/apply-contact",
  { contact_id: uuidB, contact_type: 0, message: "hi" },
  tokenA,
);
const applies = await post<ContactApplyRow[]>("/contact/get-new-contact-list", {}, tokenB);
assert.ok(applies.data[0]);
assert.equal(applies.data[0].user_id, uuidA);
await post<unknown>("/contact/pass-contact-apply", { apply_id: applies.data[0].apply_id }, tokenB);
const contactsA = await post<ContactRow[]>("/contact/get-user-list", {}, tokenA);
assert.ok(contactsA.data.some((c) => c.user_id === uuidB));
const contactsB = await post<ContactRow[]>("/contact/get-user-list", {}, tokenB);
assert.ok(contactsB.data.some((c) => c.user_id === uuidA));
const foundAgain = await post<UserSearchRow[]>("/user/search-user", { keyword: B_PHONE }, tokenA);
assert.ok(foundAgain.data[0]);
assert.equal(foundAgain.data[0].is_friend, true);
console.log("contact apply flow ok");

const infoB = await post<{ contact_phone: string }>(
  "/contact/get-contact-info",
  { contact_id: uuidB },
  tokenA,
);
assert.ok(infoB.data.contact_phone.includes("*"));
const infoSelf = await post<{ contact_phone: string }>(
  "/contact/get-contact-info",
  { contact_id: uuidA },
  tokenA,
);
assert.equal(infoSelf.data.contact_phone, A_PHONE);
console.log("contact info masking ok");

const [s1, concurrent] = await Promise.all([
  post<string>("/session/open-session", { receive_id: uuidB }, tokenA),
  post<string>("/session/open-session", { receive_id: uuidB }, tokenA),
]);
assert.equal(s1.data, concurrent.data);
const s2 = await post<string>("/session/open-session", { receive_id: uuidB }, tokenA);
assert.equal(s1.data, s2.data, "open-session idempotent");
const sessList = await post<SessionRow[]>("/session/get-user-session-list", {}, tokenA);
const bobSess = sessList.data.find((s) => s.user_id === uuidB);
assert.ok(bobSess);
assert.equal(bobSess.last_message_at, "");
const allowed = await post<boolean>(
  "/session/check-open-session-allowed",
  { receive_id: uuidB },
  tokenA,
);
assert.equal(allowed.data, true);
await post<unknown>("/session/mark-session-read", { receive_id: uuidB }, tokenA);
console.log("session flow ok");

const groupName = `Test Group ${rand()}`;
const g = await post<{ uuid: string; member_cnt: number; avatar: string }>(
  "/group/create-group",
  { name: groupName, avatar: "", notice: "n", add_mode: 0, member_ids: [uuidB] },
  tokenA,
);
const groupId = g.data.uuid;
assert.match(groupId, /^G[0-9A-Za-z]{11}$/);
assert.equal(g.data.member_cnt, 2);
assert.equal(g.data.avatar, "");
const myGroups = await post<GroupRow[]>("/group/load-my-group", {}, tokenA);
assert.ok(myGroups.data.some((x) => x.group_id === groupId));
const joinedB = await post<GroupRow[]>("/contact/load-my-joined-group", {}, tokenB);
assert.ok(joinedB.data.some((x) => x.group_id === groupId));
const gSess = await post<GroupRow[]>("/session/get-group-session-list", {}, tokenB);
assert.ok(gSess.data.some((s) => s.group_id === groupId));
const gMsgs = await post<{ content: string }[]>(
  "/message/get-group-message-list",
  { group_id: groupId },
  tokenB,
);
assert.ok(gMsgs.data[0]);
assert.equal(gMsgs.data[0].content, `Welcome to ${groupName}!`);
const members = await post<GroupMemberRow[]>(
  "/group/get-group-member-list",
  { group_id: groupId },
  tokenA,
);
assert.equal(members.data.length, 2);
assert.ok(members.data.every((m) => m.is_owner === (m.user_id === uuidA)));
const searchG = await post<{ is_joined: boolean }[]>(
  "/group/search-group",
  { keyword: groupName },
  tokenB,
);
assert.ok(searchG.data[0]);
assert.equal(searchG.data[0].is_joined, true);
const addMode = await post<number>("/group/check-group-add-mode", { group_id: groupId }, tokenB);
assert.equal(addMode.data, 0);
await post("/group/invite-group-members", { group_id: groupId, member_ids: [uuidA] }, tokenB, 400);
await post("/group/leave-group", { group_id: groupId }, tokenB);
await post("/group/get-group-info", { group_id: groupId }, tokenB, 400);
await post("/group/get-group-member-list", { group_id: groupId }, tokenB, 400);
await post("/contact/get-contact-info", { contact_id: groupId }, tokenB, 400);
await post("/session/open-session", { receive_id: groupId }, tokenB, 400);
await post("/message/get-group-message-list", { group_id: groupId }, tokenB, 400);
await post("/group/enter-group-directly", { group_id: groupId }, tokenB);
await post("/group/dismiss-group", { group_id: groupId }, tokenA);
assert.equal((await post("/session/get-group-session-list", {}, tokenB)).data, null);
await post("/contact/black-contact", { contact_id: uuidB }, tokenA);
await post("/contact/cancel-black-contact", { contact_id: uuidA }, tokenB, 400);
await post("/session/open-session", { receive_id: uuidA }, tokenB, 400);
await post("/contact/cancel-black-contact", { contact_id: uuidB }, tokenA);
await post("/session/open-session", { receive_id: uuidA }, tokenB);
await post(
  "/user/update-password",
  { current_password: "secret123", password: "changed123" },
  tokenB,
);
await post("/user/get-user-info", {}, tokenB, 401);
await post("/login", { telephone: B_PHONE, password: "changed123" });
console.log("group membership, block ownership and password change ok");

const empty = await post<null>("/message/get-message-list", { receive_id: uuidB }, tokenA);
assert.equal(empty.data, null);
console.log("message list ok");

await post<unknown>("/user/get-user-info-list", { owner_id: uuidA }, tokenA, 403);
console.log("admin guard ok");

let saw429 = false;
for (let i = 0; i < 12; i++) {
  const r = await post<unknown>(
    "/login",
    { telephone: A_PHONE, password: "secret123" },
    undefined,
    null,
  );
  if (r.code === 429) {
    saw429 = true;
    break;
  }
}
assert.ok(saw429, "expected 429 after 10 logins/min");
console.log("rate limit ok");

console.log("\nALL HTTP SMOKE TESTS PASSED");
