import { afterEach, describe, expect, it, vi } from "vitest";
import { createPrismaClient } from "../src/database/prisma.js";
import { CallManager, type CallOrigin } from "../src/hub/call-manager.js";
import { MessageAudioOrVideo, MessageCallRecord } from "../src/hub/frame-types.js";
import { MessageService } from "../src/services/message-service.js";

const origin: CallOrigin = {
  sendId: "Ua",
  sendName: "Alice",
  sendAvatar: "",
  sessionId: "S1",
  receiveId: "Ub",
  media: "audio",
};

function setup(target = origin.receiveId) {
  const calls = new CallManager();
  const finished = vi.fn();
  calls.onFinished = finished;
  const room = CallManager.roomId(origin.sendId, target);
  calls.start(room, { ...origin, receiveId: target });
  return { calls, finished, room };
}

describe("call records", () => {
  afterEach(() => vi.useRealTimers());

  it("counts from acceptance, ignores duplicate hangups and resets on redial", () => {
    vi.useFakeTimers();
    const { calls, finished, room } = setup();
    vi.advanceTimersByTime(9000);
    calls.join(room, "Ub");
    vi.advanceTimersByTime(65000);
    calls.leave("Ub");
    calls.leave("Ua");
    expect(finished).toHaveBeenCalledExactlyOnceWith(origin, "1:05");
    calls.start(room, origin);
    expect(calls.leave("Ua")).toEqual([room, ["Ub"]]);
    expect(finished).toHaveBeenLastCalledWith(origin, "Missed");
  });

  it("only accepts a rejection from the ringing peer", () => {
    const { calls, finished, room } = setup();
    expect(calls.reject(room, "Uc")).toBe(false);
    expect(calls.reject(room, "Ub")).toBe(true);
    expect(calls.reject(room, "Ub")).toBe(false);
    expect(finished).toHaveBeenCalledExactlyOnceWith(origin, "Declined");
  });

  it("writes one group record after the last participant leaves", () => {
    vi.useFakeTimers();
    const { calls, finished, room } = setup("G1");
    calls.join(room, "Ub");
    vi.advanceTimersByTime(5000);
    calls.join(room, "Uc");
    calls.leave("Ua");
    calls.leave("Ub");
    expect(finished).not.toHaveBeenCalled();
    calls.leave("Uc");
    expect(finished).toHaveBeenCalledExactlyOnceWith({ ...origin, receiveId: "G1" }, "0:05");
  });

  it("shows only historical invitations and never replays signaling data", async () => {
    const messages = ["start_call", "receive_call", "reject_call"].map((type) => ({
      type: MessageAudioOrVideo,
      avData: JSON.stringify({ messageId: "PROXY", type, media: "audio" }),
      receiveId: "Ub",
      createdAt: new Date(),
    }));
    const db = { message: { findMany: vi.fn().mockResolvedValue(messages) } };
    const [, history] = await new MessageService(
      Object.assign(createPrismaClient(), db),
    ).getMessageList("Ua", "Ub");
    expect(history).toHaveLength(1);
    expect(history?.[0]).toMatchObject({
      type: MessageCallRecord,
      content: "Audio call",
      call_media: "audio",
    });
    expect(history?.[0]).not.toHaveProperty("av_data");
  });
});
