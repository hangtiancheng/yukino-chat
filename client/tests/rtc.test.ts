import assert from "node:assert/strict";
import { resolve } from "node:path";
import test, { type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { z } from "zod";
import type { Message } from "../src/service/schemas";
import { runnerImport } from "vite";

const root = resolve(import.meta.dirname, "..");
const {
  module: { CallManager, ws, auth },
} = await runnerImport<typeof import("./rtc-fixture")>("./tests/rtc-fixture.ts", {
  root,
  configFile: false,
  resolve: { alias: { "@": resolve(root, "src") } },
});

const ice = () =>
  Response.json({
    code: 200,
    data: {
      ice_servers: [{ urls: ["turn:relay.example:3478"], username: "user", credential: "temp" }],
    },
  });
const options = { media: "audio", conversationId: "Ub", sessionId: "S1" } as const;

const frameSchema = z.object({
  type: z.string(),
  messageData: z.object({ sdp: z.object({ iceRestart: z.boolean() }) }).optional(),
});
function incoming(av: Record<string, unknown>): Message {
  return {
    uuid: "",
    type: 3,
    send_id: "Ub",
    send_name: "Bob",
    send_avatar: "",
    receive_id: auth.getState().userInfo.uuid,
    created_at: "",
    content: "",
    url: "",
    file_name: "",
    file_size: "",
    file_type: "",
    av_data: JSON.stringify({ messageId: "PROXY", ...av }),
  };
}
class Track {
  muted = true;
  onunmute: (() => void) | null = null;
}
class Stream {
  tracks: Track[] = [];
  addTrack(track: Track) {
    this.tracks.push(track);
  }
  getTracks() {
    return this.tracks;
  }
}
class Peer {
  connectionState: RTCPeerConnectionState = "new";
  signalingState: RTCSignalingState = "stable";
  remoteDescription?: RTCSessionDescriptionInit;
  config: RTCConfiguration;
  ontrack?: (event: { track: Track }) => void;
  onconnectionstatechange?: () => void;
  constructor(config: RTCConfiguration) {
    this.config = config;
  }
  setConfiguration(config: RTCConfiguration) {
    this.config = config;
  }
  async createOffer({ iceRestart }: RTCOfferOptions) {
    return { type: "offer", iceRestart } as const;
  }
  async setLocalDescription() {}
  async setRemoteDescription(sdp: RTCSessionDescriptionInit) {
    this.remoteDescription = sdp;
  }
  async addIceCandidate(candidate: RTCIceCandidateInit) {
    void candidate;
  }
  close() {
    this.signalingState = "closed";
  }
}
function replace(t: TestContext, object: object, name: string, value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(object, name);
  Object.defineProperty(object, name, { configurable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(object, name, previous);
    else Reflect.deleteProperty(object, name);
  });
}
function setup(t: TestContext) {
  const frames: z.infer<typeof frameSchema>[] = [];
  const peers: number[] = [];
  const connections: Peer[] = [];
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(globalThis, "fetch", async () => ice());
  const send = ws.getState().send;
  ws.setState({
    send: (frame) => {
      assert.ok(frame.av_data);
      frames.push(frameSchema.parse(JSON.parse(frame.av_data)));
    },
  });
  replace(t, globalThis, "MediaStream", Stream);
  replace(
    t,
    globalThis,
    "RTCPeerConnection",
    class extends Peer {
      constructor(config: RTCConfiguration) {
        super(config);
        connections.push(this);
      }
    },
  );
  replace(
    t,
    globalThis,
    "RTCSessionDescription",
    class {
      constructor(sdp: RTCSessionDescriptionInit) {
        Object.assign(this, sdp);
      }
    },
  );
  const getUserMedia = t.mock.fn(async () => new Stream());
  replace(t, navigator, "mediaDevices", { getUserMedia });
  const call = new CallManager();
  call.onPeers = (list) => peers.push(list.length);
  t.after(() => {
    call.hangUp();
    ws.setState({ send });
  });
  return {
    call,
    frames,
    peers,
    getUserMedia,
    async answer() {
      await call.dial(options);
      call.handleSignal(incoming({ type: "receive_call" }));
      await setImmediate();
      const pc = connections.at(-1);
      assert.ok(pc);
      return pc;
    },
  };
}
test("waits for transport and unmuted media before marking the peer active", async (t) => {
  const { answer, peers, frames } = setup(t);
  const pc = await answer();
  const track = new Track();
  assert.ok(pc.ontrack);
  pc.ontrack({ track });
  pc.connectionState = "connected";
  assert.ok(pc.onconnectionstatechange);
  pc.onconnectionstatechange();
  assert.ok(!peers.includes(1));
  track.muted = false;
  assert.ok(track.onunmute);
  track.onunmute();
  assert.equal(peers.at(-1), 1);
  t.mock.timers.tick(31000);
  assert.deepEqual(
    frames.map((f) => f.type),
    ["start_call", "sdp"],
  );
});

test("a rejected early ICE candidate does not discard the next relay candidate", async (t) => {
  const { answer, call } = setup(t);
  const pc = await answer();
  const candidates: string[] = [];
  t.mock.method(console, "warn", () => {});
  pc.addIceCandidate = async ({ candidate }) => {
    if (candidate === "stale") throw new Error("stale candidate");
    if (candidate) candidates.push(candidate);
  };
  const signal = (type: "candidate" | "sdp", messageData: Record<string, unknown>) =>
    call.handleSignal(incoming({ type, messageData }));
  signal("candidate", { candidate: { candidate: "stale" } });
  signal("candidate", { candidate: { candidate: "relay" } });
  assert.deepEqual(candidates, []);
  signal("sdp", { sdp: { type: "answer" } });
  await setImmediate();
  assert.deepEqual(candidates, ["relay"]);
  assert.equal(call.inCall, true);
});

test("retries a stalled call via TURN once and terminates if media never arrives", async (t) => {
  const { answer, frames, call } = setup(t);
  const pc = await answer();
  t.mock.timers.tick(10000);
  await setImmediate();
  assert.equal(pc.config.iceTransportPolicy, "relay");
  assert.equal(frames.at(-1)?.messageData?.sdp.iceRestart, true);
  t.mock.timers.tick(20000);
  assert.deepEqual(
    frames.map((f) => f.type),
    ["start_call", "sdp", "sdp", "leave_call"],
  );
  assert.equal(call.inCall, false);
});

test("hanging up during ICE configuration does not reopen the microphone", async (t) => {
  const { call, frames, getUserMedia } = setup(t);
  const dialing = call.dial(options);
  call.hangUp();
  await dialing;
  assert.equal(getUserMedia.mock.callCount(), 0);
  assert.deepEqual(
    frames.map((f) => f.type),
    ["leave_call"],
  );
});
