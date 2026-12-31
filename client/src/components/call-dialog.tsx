import { useQuery } from "@tanstack/react-query";
import {
  Maximize,
  Minimize2,
  Minus,
  Plus,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { callersQuery } from "@/service/queries";
import useAuthStore from "@/store/auth";
import useCallStore, { toggleMicrophone } from "@/store/call";
import type { CallPeer } from "@/utils/rtc";

function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function useElapsedSeconds(since: number | null): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!since) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [since]);

  return since ? Math.max(0, Math.floor((now - since) / 1000)) : 0;
}

function useAttachedStream<T extends HTMLMediaElement>(stream: MediaStream | null) {
  const ref = useRef<T | null>(null);
  const [blocked, setBlocked] = useState(false);

  const play = () => {
    const element = ref.current;
    if (!element?.srcObject) return;
    void element.play().catch((error: DOMException) => {
      if (error.name === "NotAllowedError" && element === ref.current) setBlocked(true);
    });
  };

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.srcObject = stream;
    return () => {
      element.srcObject = null;
    };
  }, [stream]);

  return {
    props: { ref, autoPlay: true, onCanPlay: play, onPlaying: () => setBlocked(false) },
    resume: blocked && (
      <Button size="sm" onClick={play}>
        <Volume2 /> Play media
      </Button>
    ),
  };
}

function VideoTile({
  stream,
  label,
  muted,
  preview = false,
}: {
  stream: MediaStream | null;
  label: string;
  muted?: boolean;
  preview?: boolean;
}) {
  const { props, resume } = useAttachedStream<HTMLVideoElement>(stream);

  return (
    <div
      className={cn(
        "overflow-hidden bg-black",
        preview
          ? "absolute top-[max(4rem,calc(env(safe-area-inset-top)+3.5rem))] right-3 aspect-video max-h-[32%] w-[clamp(5rem,24%,20rem)] rounded-xl shadow-lg ring-1 ring-white/30"
          : "relative min-h-0 min-w-0",
      )}
    >
      <video
        {...props}
        playsInline
        muted={muted}
        className={cn("size-full", preview ? "object-cover" : "object-contain")}
      />
      {resume && <div className="absolute inset-0 z-10 grid place-items-center">{resume}</div>}
      {label && (
        <span className="absolute bottom-2 left-2 max-w-[90%] truncate rounded-md bg-black/50 px-2 py-1 text-xs text-white">
          {label}
        </span>
      )}
    </div>
  );
}

function AudioTile({ peer, muted }: { peer: CallPeer; muted: boolean }) {
  const { props, resume } = useAttachedStream<HTMLAudioElement>(peer.stream);

  return (
    <>
      <audio {...props} muted={muted} />
      {resume}
    </>
  );
}

export function CallDialog() {
  const open = useCallStore((state) => state.phase !== "idle");
  return open ? <CallSession /> : null;
}

function CallSession() {
  const [scale, setScale] = useState(100);
  const [confirming, setConfirming] = useState(false);
  const phase = useCallStore((state) => state.phase);
  const media = useCallStore((state) => state.media);
  const kind = useCallStore((state) => state.kind);
  const title = useCallStore((state) => state.title);
  const roomId = useCallStore((state) => state.roomId);
  const incoming = useCallStore((state) => state.incoming);
  const localStream = useCallStore((state) => state.localStream);
  const peers = useCallStore((state) => state.peers);
  const microphoneOn = useCallStore((state) => state.microphoneOn);
  const connectedAt = useCallStore((state) => state.connectedAt);
  const accept = useCallStore((state) => state.accept);
  const decline = useCallStore((state) => state.decline);
  const hangUp = useCallStore((state) => state.hangUp);

  const userId = useAuthStore((state) => state.userInfo.uuid);
  const [mutedPeers, setMutedPeers] = useState<ReadonlySet<string>>(new Set());
  const elapsed = useElapsedSeconds(connectedAt);

  const callers = useQuery({
    ...callersQuery(roomId, userId),
    enabled: Boolean(roomId && userId) && kind === "group",
  });

  const toggleMuted = (peerId: string) =>
    setMutedPeers((current) => {
      const next = new Set(current);
      if (!next.delete(peerId)) next.add(peerId);
      return next;
    });

  const video = media === "video" && phase !== "ringing";
  const floating = video && scale < 100;
  const preview = peers.length === 1;
  const mediaLabel = media === "audio" ? "Audio" : "Video";
  const heading =
    phase === "ringing"
      ? `Incoming ${mediaLabel.toLowerCase()} call`
      : phase === "active"
        ? formatDuration(elapsed)
        : phase === "connecting"
          ? "Connecting media…"
          : `Calling ${title || "…"}`;

  return (
    <Dialog
      open
      modal={!floating}
      disablePointerDismissal={floating}
      onOpenChange={(next) => {
        if (next) return;
        if (phase === "ringing") decline();
        else setConfirming(true);
      }}
    >
      <DialogContent
        showCloseButton={!video}
        showOverlay={!floating}
        style={
          floating
            ? {
                width: `clamp(min(18rem, 94vw), ${scale}vw, 94vw)`,
                height: `clamp(min(15rem, 94dvh), var(--app-height, 100dvh) * ${scale / 100}, 94dvh)`,
              }
            : undefined
        }
        className={
          video
            ? cn(
                "h-[var(--app-height,100dvh)] max-h-none grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden rounded-none bg-zinc-950 p-0 text-white sm:max-h-none sm:max-w-none sm:rounded-none sm:p-0",
                floating &&
                  "top-[max(0.75rem,env(safe-area-inset-top))] right-3 bottom-auto left-auto rounded-2xl shadow-2xl ring-white/15 sm:top-4 sm:right-4 sm:left-auto sm:translate-x-0 sm:translate-y-0 sm:rounded-2xl",
              )
            : "sm:max-w-xl"
        }
      >
        <DialogHeader
          className={
            video
              ? cn(
                  "z-10 flex-row items-center gap-2 bg-gradient-to-b from-black/80 to-transparent px-3 py-2",
                  !floating && "pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-5",
                )
              : undefined
          }
        >
          <DialogTitle
            className={video ? "flex min-w-0 flex-1 items-center gap-2 text-sm" : undefined}
          >
            {video ? (
              <>
                <span
                  className={cn(
                    "size-2 shrink-0 rounded-full",
                    phase === "active" ? "bg-emerald-400" : "animate-pulse bg-amber-400",
                  )}
                />
                <span className="truncate">{phase === "active" ? title : heading}</span>
                {phase === "active" && (
                  <span className="text-xs text-white/75 tabular-nums">{heading}</span>
                )}
              </>
            ) : (
              heading
            )}
          </DialogTitle>
          <DialogDescription className={video ? "sr-only" : undefined}>
            {kind === "group" ? "Group" : "One-to-one"} {mediaLabel.toLowerCase()} call
            {title ? ` with ${title}` : ""}
          </DialogDescription>
          {video && (
            <div className="flex shrink-0 items-center rounded-full border border-white/10 bg-zinc-900/70 p-0.5 backdrop-blur-md [&_button]:rounded-full [&_button:hover]:bg-white/15 [&_button:hover]:text-white">
              <Button
                size="icon"
                variant="ghost"
                aria-label="Shrink call"
                disabled={scale === 40}
                onClick={() => setScale(scale - 15)}
              >
                <Minus />
              </Button>
              <span className="w-10 text-center text-xs tabular-nums" aria-live="polite">
                {scale}%
              </span>
              <Button
                size="icon"
                variant="ghost"
                aria-label="Enlarge call"
                disabled={!floating}
                onClick={() => setScale(scale + 15)}
              >
                <Plus />
              </Button>
              <div className="mx-1 h-4 w-px bg-white/20" />
              <Button
                size="icon"
                variant="ghost"
                aria-label={floating ? "Full screen" : "Compact view"}
                onClick={() => setScale(floating ? 100 : 40)}
              >
                {floating ? <Maximize /> : <Minimize2 />}
              </Button>
            </div>
          )}
        </DialogHeader>

        {phase === "ringing" ? (
          <div className="flex flex-col items-center gap-3 py-4">
            <Avatar className="size-20">
              <AvatarImage src={incoming?.avatar} alt={title} />
              <AvatarFallback>{title.charAt(0) || "?"}</AvatarFallback>
            </Avatar>
            <p className="max-w-full text-center text-sm font-medium wrap-anywhere text-foreground">
              {title}
            </p>
            {kind === "group" && (
              <p className="text-xs text-muted-foreground">
                {callers.data?.length
                  ? `${callers.data.length} already in this call`
                  : "Nobody has joined yet"}
              </p>
            )}
          </div>
        ) : media === "video" ? (
          <div
            className={cn(
              "grid min-h-0 auto-rows-fr gap-1",
              peers.length < 2 ? "absolute inset-0" : "relative",
              peers.length < 2
                ? "grid-cols-1"
                : peers.length < 4
                  ? "grid-cols-2"
                  : "grid-cols-2 sm:grid-cols-3",
            )}
          >
            {peers.map((peer) => (
              <VideoTile
                key={peer.id}
                stream={peer.stream}
                label={kind === "direct" ? "" : peer.name}
                muted={mutedPeers.has(peer.id)}
              />
            ))}
            <VideoTile
              stream={localStream}
              label={peers.length ? "You" : ""}
              preview={preview}
              muted
            />
            {peers.length === 0 && (
              <p className="absolute inset-x-0 bottom-20 text-center text-sm text-white drop-shadow">
                {phase === "connecting" ? "Connecting media…" : "Waiting for someone to join…"}
              </p>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-center gap-4 py-4">
            {peers.map((peer) => (
              <div key={peer.id} className="flex flex-col items-center gap-1.5">
                <AudioTile peer={peer} muted={mutedPeers.has(peer.id)} />
                <Avatar className="size-14">
                  <AvatarFallback>{peer.name.charAt(0).toUpperCase() || "?"}</AvatarFallback>
                </Avatar>
                <span className="max-w-24 truncate text-xs text-muted-foreground">{peer.name}</span>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={mutedPeers.has(peer.id) ? "Unmute peer" : "Mute peer"}
                  onClick={() => toggleMuted(peer.id)}
                >
                  {mutedPeers.has(peer.id) ? (
                    <VolumeX className="size-4" />
                  ) : (
                    <Volume2 className="size-4" />
                  )}
                </Button>
              </div>
            ))}
            {peers.length === 0 && (
              <p className="text-xs text-muted-foreground">
                {phase === "connecting" ? "Connecting media…" : "Waiting for someone to join…"}
              </p>
            )}
          </div>
        )}

        <div
          className={cn(
            "flex flex-wrap justify-center gap-2",
            video &&
              "z-10 row-start-3 gap-3 bg-gradient-to-t from-black/80 to-transparent py-3 safe-px [&_button]:h-11 [&_button]:rounded-full [&_button]:px-5",
            video && !floating && "pb-[max(0.75rem,env(safe-area-inset-bottom))]",
          )}
        >
          {phase === "ringing" ? (
            <>
              <Button size="sm" onClick={accept}>
                <Phone className="size-3.5" />
                Accept
              </Button>
              <Button size="sm" variant="destructive" onClick={decline}>
                <PhoneOff className="size-3.5" />
                Decline
              </Button>
            </>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                className={
                  video
                    ? "border-white/20 bg-zinc-800/80 text-white backdrop-blur-md hover:bg-zinc-700 dark:bg-zinc-800/80"
                    : undefined
                }
                onClick={toggleMicrophone}
                aria-label={microphoneOn ? "Mute microphone" : "Unmute microphone"}
              >
                {microphoneOn ? <Mic className="size-3.5" /> : <MicOff className="size-3.5" />}
                {microphoneOn ? "Mute" : "Unmute"}
              </Button>
              <Button
                size="sm"
                variant="destructive"
                className={
                  video ? "bg-red-600 text-white hover:bg-red-700 dark:bg-red-600" : undefined
                }
                onClick={() => setConfirming(true)}
              >
                <PhoneOff className="size-3.5" />
                Hang Up
              </Button>
            </>
          )}
        </div>
        <Dialog open={confirming} onOpenChange={setConfirming}>
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>Hang up?</DialogTitle>
              <DialogDescription>Are you sure you want to leave this call?</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={hangUp}>
                Hang Up
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}
