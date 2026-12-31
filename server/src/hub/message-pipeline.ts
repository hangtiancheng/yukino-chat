import { z } from "zod";
import type { AgentManager } from "../agent/agent-manager.js";
import { isYukino, newMessage, YUKINO_UUID } from "../common/ids.js";
import { fmtDateTime, nowDate } from "../common/time.js";
import type { PrismaDB } from "../database/prisma.js";
import type { SessionService } from "../services/session-service.js";
import { CallManager, type CallOrigin, callLabel } from "./call-manager.js";
import type { ChatHub } from "./chat-hub.js";
import {
  type ChatFrame,
  MessageAudioOrVideo,
  MessageCallRecord,
  MessageFile,
  MessageImage,
  type MessageListItem,
  MessageText,
  MessageVideo,
  overflowFrame,
} from "./frame-types.js";

const signalSchema = z.object({
  messageId: z.literal("PROXY"),
  type: z.enum([
    "start_call",
    "receive_call",
    "join_call",
    "reject_call",
    "leave_call",
    "sdp",
    "candidate",
  ]),
  media: z.enum(["audio", "video"]).optional(),
  room_id: z.string().max(80).optional(),
});
const CHANNEL_SIZE = 1024;

interface ResolvedSender {
  name: string;
  avatar: string;
}

export interface PipelineDeps {
  db: PrismaDB;
  hub: ChatHub;
  calls: CallManager;
  sessions: SessionService;
  agent: AgentManager | null;
}

export class MessagePipeline {
  private chain: Promise<void> = Promise.resolve();
  private depth = 0;

  constructor(private readonly deps: PipelineDeps) {
    // ChatHub also ends calls on disconnect and socket replacement.
    deps.calls.onFinished = (origin, detail) => {
      const endedAt = nowDate();
      this.chain = this.chain
        .then(() => this.recordCall(origin, detail, endedAt))
        .catch((err) => console.error("Saving call record failed:", err));
    };
  }

  private async recordCall(origin: CallOrigin, detail: string, createdAt = nowDate()) {
    const { media, ...sender } = origin;
    const label = callLabel(media, origin.receiveId.startsWith("G"));
    const msg = {
      ...sender,
      uuid: newMessage(),
      type: MessageCallRecord,
      content: `${label} · ${detail}`,
      avData: media,
      url: "",
      fileName: "",
      fileType: "",
      fileSize: "",
      createdAt,
    };
    await this.db.message.create({ data: msg });
    if (msg.receiveId.startsWith("U")) {
      await this.sessions.touchDirectSessions(msg.sendId, msg.receiveId);
    }
    await this.broadcast(msg, true);
  }

  private get db() {
    return this.deps.db;
  }
  private get hub() {
    return this.deps.hub;
  }
  private get calls() {
    return this.deps.calls;
  }
  private get sessions() {
    return this.deps.sessions;
  }
  private get agent() {
    return this.deps.agent;
  }

  handleFrame(senderId: string, raw: string) {
    if (Buffer.byteLength(raw) > 256 * 1024 || this.depth >= CHANNEL_SIZE) {
      this.hub.sendTextTo(senderId, overflowFrame);
      return;
    }
    this.depth++;
    const task = this.chain
      .then(() => this.handleMessage(senderId, raw))
      .catch((err) => {
        console.error(`handleMessage from ${senderId} failed:`, err);
      });
    this.chain = task.finally(() => {
      this.depth--;
    });
  }

  private async handleMessage(senderId: string, raw: string) {
    let req: ChatFrame;
    try {
      const parsed: unknown = JSON.parse(raw);
      req = coerceFrame(parsed);
    } catch {
      return;
    }

    if (
      ![MessageText, MessageImage, MessageFile, MessageVideo, MessageAudioOrVideo].includes(
        req.type,
      ) ||
      req.session_id.length > 32 ||
      req.receive_id.length > 32 ||
      req.file_name.length > 255 ||
      req.file_type.length > 64 ||
      req.file_size.length > 32 ||
      req.url.length > 512 ||
      (req.type === MessageText && !req.content.trim()) ||
      ([MessageImage, MessageFile, MessageVideo].includes(req.type) &&
        !/^\/static\/files\/[\w.-]+$/.test(req.url))
    )
      return this.hub.sendTextTo(senderId, overflowFrame);
    if (req.type !== MessageAudioOrVideo) {
      req.av_data = "";
      const [, allowed] = await this.sessions.checkOpenSessionAllowed(senderId, req.receive_id);
      if (!allowed) return this.hub.sendTextTo(senderId, overflowFrame);
    }
    req.send_id = senderId;
    const sender = await this.resolveSender(senderId);
    if (!sender) return;
    req.send_name = sender.name;
    req.send_avatar = sender.avatar;

    const msg = {
      uuid: newMessage(),
      sessionId: req.session_id,
      type: req.type,
      content: req.content,
      url: req.url,
      sendId: req.send_id,
      sendName: req.send_name,
      sendAvatar: req.send_avatar,
      receiveId: req.receive_id,
      fileType: req.file_type,
      fileName: req.file_name,
      fileSize: req.file_size,
      avData: req.av_data,
      createdAt: nowDate(),
    };

    if (req.type === MessageAudioOrVideo) {
      await this.handleAVMessage(req, msg);
      return;
    }

    try {
      await this.db.message.create({
        data: {
          uuid: msg.uuid,
          sessionId: msg.sessionId,
          type: msg.type,
          content: msg.content,
          url: msg.url,
          sendId: msg.sendId,
          sendName: msg.sendName,
          sendAvatar: msg.sendAvatar,
          receiveId: msg.receiveId,
          fileType: msg.fileType,
          fileName: msg.fileName,
          fileSize: msg.fileSize,
          avData: msg.avData,
          createdAt: msg.createdAt,
        },
      });
    } catch {
      return this.hub.sendTextTo(senderId, overflowFrame);
    }

    if (msg.receiveId.startsWith("U")) {
      await this.sessions.touchDirectSessions(msg.sendId, msg.receiveId);
    }

    await this.broadcast(msg, true);
    this.dispatchToYukino(msg);
  }

  private async resolveSender(uuid: string): Promise<ResolvedSender | null> {
    const user = await this.db.userInfo.findUnique({
      where: { uuid, deletedAt: null, status: 0 },
      select: { nickname: true, avatar: true },
    });
    return user ? { name: user.nickname, avatar: user.avatar } : null;
  }

  private async broadcast(
    msg: {
      uuid: string;
      sendId: string;
      sendName: string;
      sendAvatar: string;
      receiveId: string;
      type: number;
      content: string;
      url: string;
      fileSize: string;
      fileName: string;
      fileType: string;
      avData: string;
      createdAt: Date;
    },
    echoToSender: boolean,
  ) {
    if (msg.receiveId === "") return;
    const item: MessageListItem = {
      uuid: msg.uuid,
      send_id: msg.sendId,
      send_name: msg.sendName,
      send_avatar: msg.sendAvatar,
      receive_id: msg.receiveId,
      type: msg.type,
      content: msg.content,
      url: msg.url,
      file_size: msg.fileSize,
      file_name: msg.fileName,
      file_type: msg.fileType,
      created_at: fmtDateTime(msg.createdAt),
    };
    if (msg.type === MessageAudioOrVideo) {
      item.av_data = msg.avData;
    }
    if (msg.type === MessageCallRecord && (msg.avData === "audio" || msg.avData === "video")) {
      item.call_media = msg.avData;
    }
    const payload = JSON.stringify(item);

    let targets: string[];
    if (msg.receiveId.startsWith("U")) {
      targets = [msg.receiveId];
      if (echoToSender && msg.sendId !== msg.receiveId) {
        targets.push(msg.sendId);
      }
    } else if (msg.receiveId.startsWith("G")) {
      const group = await this.db.groupInfo.findFirst({
        where: { uuid: msg.receiveId, deletedAt: null, status: 0 },
      });
      if (!group) return;
      if (msg.type !== MessageAudioOrVideo) {
        await this.sessions.touchGroupSessions(group);
      }
      targets = group.members.filter((m) => echoToSender || m !== msg.sendId);
    } else {
      return;
    }

    let delivered = 0;
    for (const id of targets) {
      const before = this.hub.isOnline(id);
      if (before) {
        this.hub.sendRaw(payload, [id]);
        delivered++;
      }
    }
    if (delivered > 0 && msg.type !== MessageAudioOrVideo) {
      await this.markSent(msg.uuid);
    }
  }

  private async markSent(uuid: string) {
    await this.db.message
      .update({ where: { uuid }, data: { status: 1, sendAt: nowDate() } })
      .catch(() => {});
  }

  private async handleAVMessage(
    req: ChatFrame,
    msg: {
      uuid: string;
      sendId: string;
      sendName: string;
      sendAvatar: string;
      receiveId: string;
      type: number;
      content: string;
      url: string;
      fileSize: string;
      fileName: string;
      fileType: string;
      avData: string;
      createdAt: Date;
    },
  ) {
    let data: unknown;
    try {
      data = JSON.parse(req.av_data);
    } catch {
      return;
    }
    const parsed = signalSchema.safeParse(data);
    if (!parsed.success) return;
    const av = parsed.data;
    const roomId = CallManager.roomId(msg.sendId, msg.receiveId);
    if (av.type === "sdp" || av.type === "candidate") {
      const room = av.room_id || roomId;
      if (
        !msg.receiveId.startsWith("U") ||
        msg.sendId === msg.receiveId ||
        !this.calls.inRoom(room, msg.sendId) ||
        !this.calls.inRoom(room, msg.receiveId)
      )
        return;
      if (room.startsWith("G")) {
        const group = await this.db.groupInfo.findFirst({
          where: { uuid: room, status: 0, deletedAt: null },
        });
        if (!group?.members.includes(msg.sendId) || !group.members.includes(msg.receiveId)) return;
      } else if (
        room !== roomId ||
        !(await this.sessions.checkOpenSessionAllowed(msg.sendId, msg.receiveId))[1]
      )
        return;
      return this.broadcast(msg, false);
    }
    if (av.room_id && av.room_id !== roomId) return;
    if (av.type !== "leave_call" && av.type !== "reject_call") {
      const [reason, allowed] = await this.sessions.checkOpenSessionAllowed(
        msg.sendId,
        msg.receiveId,
      );
      if (!allowed) return this.sendCallFailed(msg.sendId, roomId, reason);
    }
    if (av.type === "start_call") {
      await this.handleStartCall(req, msg, roomId, av.media === "audio" ? "audio" : "video");
      return;
    }
    if (av.type === "receive_call") {
      // The caller may have hung up while the callee was granting media access.
      if (!this.calls.inRoom(roomId, msg.receiveId) || !this.calls.join(roomId, msg.sendId)) {
        this.sendCallFailed(msg.sendId, roomId, "The call is no longer available");
        return;
      }
      await this.broadcast(msg, false);
      return;
    }
    if (av.type === "join_call") {
      if (!roomId.startsWith("G")) return;
      const group = await this.db.groupInfo.findFirst({ where: { uuid: roomId, deletedAt: null } });
      const others = this.calls.members(roomId).filter((m) => m !== msg.sendId);
      if (
        !group?.members.includes(msg.sendId) ||
        !others.length ||
        !this.calls.join(roomId, msg.sendId)
      ) {
        this.sendCallFailed(msg.sendId, roomId, "The call is no longer available");
        return;
      }
      this.sendAVToUsers(req, msg, others);
      return;
    }
    if (av.type === "reject_call") {
      if (msg.receiveId.startsWith("U") && this.calls.reject(roomId, msg.sendId)) {
        await this.broadcast(msg, false);
      }
      return;
    }
    if (av.type === "leave_call") {
      if (!this.calls.inRoom(roomId, msg.sendId)) return;
      const [leftRoom, remaining] = this.calls.leave(msg.sendId);
      const notified = new Set<string>();
      if (leftRoom !== "") {
        this.sendAVToUsers(req, msg, remaining);
        for (const m of remaining) notified.add(m);
      }
      if (msg.receiveId.startsWith("U") && !notified.has(msg.receiveId)) {
        await this.broadcast(msg, false);
      }
      return;
    }
  }

  private async handleStartCall(
    req: ChatFrame,
    msg: {
      uuid: string;
      sendId: string;
      sendName: string;
      sendAvatar: string;
      receiveId: string;
      type: number;
      content: string;
      url: string;
      fileSize: string;
      fileName: string;
      fileType: string;
      avData: string;
      createdAt: Date;
    },
    roomId: string,
    media: CallOrigin["media"],
  ) {
    const caller = msg.sendId;
    const origin: CallOrigin = {
      sessionId: req.session_id,
      sendId: caller,
      sendName: msg.sendName,
      sendAvatar: msg.sendAvatar,
      receiveId: msg.receiveId,
      media,
    };
    if (isYukino(msg.receiveId)) {
      this.sendCallFailed(caller, roomId, "Yukino is a text-only assistant and cannot take calls");
      return;
    }
    if (this.calls.isBusy(caller) && !this.calls.inRoom(roomId, caller)) {
      this.sendCallFailed(caller, roomId, "you are already in a call");
      return;
    }

    if (msg.receiveId.startsWith("U")) {
      const callee = msg.receiveId;
      if (this.calls.inRoom(roomId, caller)) return;
      if (!this.hub.isOnline(callee)) {
        this.sendCallFailed(caller, roomId, "the other user is offline");
        await this.recordCall(origin, "Offline");
        return;
      }
      if (this.calls.isBusy(callee)) {
        this.sendCallFailed(caller, roomId, "the other user is in a call");
        await this.recordCall(origin, "Busy");
        return;
      }
      if (!this.calls.start(roomId, origin)) return;
      await this.broadcast(msg, false);
      return;
    }

    if (msg.receiveId.startsWith("G")) {
      const group = await this.db.groupInfo.findFirst({
        where: { uuid: msg.receiveId, deletedAt: null, status: 0 },
      });
      if (!group) {
        this.sendCallFailed(caller, roomId, "group not found");
        return;
      }
      const alreadyActive = this.calls.members(roomId).length > 0;
      const candidates: string[] = [];
      let isMember = false;
      for (const member of group.members) {
        if (member === caller) {
          isMember = true;
          continue;
        }
        if (!this.hub.isOnline(member)) continue;
        if (this.calls.isBusy(member)) continue;
        candidates.push(member);
      }
      if (!isMember) {
        this.sendCallFailed(caller, roomId, "you are not a member of this group");
        return;
      }
      if (candidates.length === 0 && !alreadyActive) {
        this.sendCallFailed(caller, roomId, "no one is available for the call");
        await this.recordCall(origin, "No answer");
        return;
      }
      if (!this.calls.start(roomId, origin)) return;
      this.sendAVToUsers(req, msg, candidates);
    }
  }

  private sendAVToUsers(
    req: ChatFrame,
    msg: {
      uuid: string;
      sendId: string;
      sendName: string;
      receiveId: string;
      type: number;
      content: string;
      url: string;
      fileSize: string;
      fileName: string;
      fileType: string;
      avData: string;
      createdAt: Date;
    },
    targets: string[],
  ) {
    if (targets.length === 0) return;
    const item: MessageListItem = {
      uuid: msg.uuid,
      send_id: msg.sendId,
      send_name: msg.sendName,
      send_avatar: req.send_avatar,
      receive_id: msg.receiveId,
      type: msg.type,
      content: msg.content,
      url: msg.url,
      file_size: msg.fileSize,
      file_name: msg.fileName,
      file_type: msg.fileType,
      created_at: fmtDateTime(msg.createdAt),
      av_data: msg.avData,
    };
    this.hub.sendRaw(JSON.stringify(item), targets);
  }

  private sendCallFailed(uuid: string, roomId: string, reason: string) {
    const item: MessageListItem = {
      uuid: "",
      send_id: "SYSTEM",
      send_name: "",
      send_avatar: "",
      receive_id: uuid,
      type: MessageAudioOrVideo,
      content: "",
      url: "",
      file_size: "",
      file_name: "",
      file_type: "",
      created_at: fmtDateTime(nowDate()),
      av_data: JSON.stringify({
        messageId: "PROXY",
        type: "call_failed",
        room_id: roomId,
        reason,
      }),
    };
    this.hub.sendRaw(JSON.stringify(item), [uuid]);
  }

  private dispatchToYukino(msg: {
    uuid: string;
    sessionId: string;
    sendId: string;
    receiveId: string;
    type: number;
    content: string;
  }) {
    if (!isYukino(msg.receiveId) || msg.sendId === YUKINO_UUID) return;
    if (!this.agent) return;
    if (msg.type !== MessageText) {
      void this.agent
        .saveAssistantText(
          msg.sendId,
          msg.sessionId,
          "I can only read text messages — please describe what you need in writing.",
        )
        .catch((error) => console.error("Assistant notification failed", error));
      return;
    }
    this.agent.dispatch(msg.sendId, msg.sessionId, msg.uuid, msg.content);
  }
}

function coerceFrame(parsed: unknown): ChatFrame {
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("not an object");
  }
  const o = parsed as Record<string, unknown>;
  const typeVal = o.type;
  if (typeof typeVal !== "number" || !Number.isInteger(typeVal)) {
    throw new Error("invalid type");
  }
  const frame: ChatFrame = {
    session_id: "",
    type: typeVal,
    content: "",
    url: "",
    send_id: "",
    send_name: "",
    send_avatar: "",
    receive_id: "",
    file_type: "",
    file_name: "",
    file_size: "",
    av_data: "",
  };
  for (const key of Object.keys(frame) as (keyof ChatFrame)[]) {
    if (key === "type") continue;
    const v = o[key];
    if (v === undefined) continue;
    if (typeof v !== "string") throw new Error(`invalid ${key}`);
    frame[key] = v;
  }
  return frame;
}
