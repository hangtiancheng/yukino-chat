import { isYukino } from "../common/ids.js";
import { fmtDateTime } from "../common/time.js";
import type { PrismaDB } from "../database/prisma.js";
import { callLabel } from "../hub/call-manager.js";
import {
  MessageAudioOrVideo,
  MessageCallRecord,
  type MessageListItem,
} from "../hub/frame-types.js";

const toMessageListItem = (m: {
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
  createdAt: Date;
  avData: string;
}): MessageListItem[] => {
  let media: MessageListItem["call_media"];
  let content = m.content;
  if (m.type === MessageCallRecord && (m.avData === "audio" || m.avData === "video")) {
    media = m.avData;
  } else if (m.type === MessageAudioOrVideo) {
    // Older servers saved starts and responses separately, without an end time.
    if (isYukino(m.receiveId)) return [];
    try {
      const signal = JSON.parse(m.avData);
      if (signal?.messageId !== "PROXY" || signal.type !== "start_call") return [];
      media = signal.media === "audio" ? "audio" : "video";
      content = callLabel(media, m.receiveId.startsWith("G"));
    } catch {
      return [];
    }
  }
  return [
    {
      uuid: m.uuid,
      send_id: m.sendId,
      send_name: m.sendName,
      send_avatar: m.sendAvatar,
      receive_id: m.receiveId,
      type: media ? MessageCallRecord : m.type,
      ...(media ? { call_media: media } : {}),
      content,
      url: m.url,
      file_size: m.fileSize,
      file_name: m.fileName,
      file_type: m.fileType,
      created_at: fmtDateTime(m.createdAt),
    },
  ];
};

export class MessageService {
  constructor(private readonly db: PrismaDB) {}

  async getMessageList(
    sendId: string,
    receiveId: string,
  ): Promise<[string, MessageListItem[] | null, number]> {
    const messages = await this.db.message.findMany({
      where: {
        OR: [
          { sendId, receiveId },
          { sendId: receiveId, receiveId: sendId },
        ],
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return ["success", messages.flatMap(toMessageListItem), 0];
  }

  async getGroupMessageList(
    userId: string,
    groupId: string,
  ): Promise<[string, MessageListItem[] | null, number]> {
    const group = await this.db.groupInfo.findFirst({
      where: { uuid: groupId, deletedAt: null, status: 0 },
    });
    if (!group) return ["group unavailable", null, -2];
    if (!group.members.includes(userId)) {
      return ["you are not a member of this group", null, -2];
    }
    const messages = await this.db.message.findMany({
      where: { receiveId: groupId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return ["success", messages.flatMap(toMessageListItem), 0];
  }
}
