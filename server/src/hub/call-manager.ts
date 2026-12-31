export interface CallOrigin {
  sessionId: string;
  sendId: string;
  sendName: string;
  sendAvatar: string;
  receiveId: string;
  media: "audio" | "video";
}

export function callLabel(media: CallOrigin["media"], group: boolean) {
  if (group) return media === "audio" ? "Group audio call" : "Group video call";
  return media === "audio" ? "Audio call" : "Video call";
}

export class CallManager {
  private rooms = new Map<string, Set<string>>();
  private users = new Map<string, string>();

  private active = new Map<string, { origin: CallOrigin; answeredAt?: number }>();
  onFinished?: (origin: CallOrigin, detail: string) => void;

  start(roomId: string, origin: CallOrigin) {
    if (!this.join(roomId, origin.sendId)) return false;
    if (!this.active.has(roomId)) this.active.set(roomId, { origin });
    return true;
  }

  reject(roomId: string, callee: string): boolean {
    const call = this.active.get(roomId);
    if (!call || call.origin.receiveId !== callee || call.answeredAt !== undefined) return false;
    this.leave(call.origin.sendId, "Declined");
    return true;
  }

  static roomId(sendId: string, receiveId: string): string {
    if (receiveId.startsWith("G")) return receiveId;
    if (sendId.startsWith("G")) return sendId;
    const [a, b] = sendId < receiveId ? [sendId, receiveId] : [receiveId, sendId];
    return `P:${a}:${b}`;
  }

  isBusy(uuid: string): boolean {
    return this.users.get(uuid) !== undefined;
  }

  inRoom(roomId: string, uuid: string): boolean {
    return this.rooms.get(roomId)?.has(uuid) ?? false;
  }

  join(roomId: string, uuid: string): boolean {
    const cur = this.users.get(uuid);
    if (cur !== undefined && cur !== roomId) return false;
    let room = this.rooms.get(roomId);
    if (!room) {
      room = new Set();
      this.rooms.set(roomId, room);
    }
    room.add(uuid);
    const call = this.active.get(roomId);
    if (call && room.size >= 2) call.answeredAt ??= Date.now();
    this.users.set(uuid, roomId);
    return true;
  }

  leave(uuid: string, reason = "Missed"): [string, string[]] {
    const roomId = this.users.get(uuid);
    if (roomId === undefined) return ["", []];
    this.users.delete(uuid);
    const members = this.rooms.get(roomId);
    members?.delete(uuid);
    const remaining = members ? [...members].sort() : [];
    // Keep the recipients for leave notifications even when the direct call ends.
    if (roomId.startsWith("P:")) {
      for (const peer of remaining) this.users.delete(peer);
      this.rooms.delete(roomId);
    } else if (!members || members.size === 0) {
      this.rooms.delete(roomId);
    }
    const call = this.active.get(roomId);
    if (call && !this.rooms.has(roomId)) {
      this.active.delete(roomId);
      let detail = reason;
      if (call.answeredAt !== undefined) {
        const seconds = Math.max(0, Math.floor((Date.now() - call.answeredAt) / 1000));
        detail = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
      } else if (roomId.startsWith("P:")) {
        // A ringing callee has not joined yet but must receive a cancellation on disconnect.
        remaining.push(call.origin.receiveId);
      }
      this.onFinished?.(call.origin, detail);
    }
    return [roomId, remaining];
  }

  members(roomId: string): string[] {
    const members = this.rooms.get(roomId);
    return members ? [...members].sort() : [];
  }
}
