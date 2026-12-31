import { Download, FileText, MessageCircle, Phone, Video, RotateCw } from "lucide-react";
import { motion } from "motion/react";
import { lazy, Suspense, type ReactNode } from "react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { staticUrl } from "@/env";
import { cn } from "@/lib/utils";
import { MessageType, type Message } from "@/service/schemas";
import { formatMessageDay, formatMessageTime, messageDayKey } from "@/utils/format";
import type { CallMedia } from "@/utils/rtc";

const MessageContent = lazy(() =>
  import("@/components/message-content").then((module) => ({
    default: module.MessageContent,
  })),
);

interface MessageBubbleProps {
  messageList: Message[];
  onRedial?: (media: CallMedia) => void;
  currentUserId: string;
  currentUserAvatar: string;
  currentUserName: string;
  renderAfter?: (messageUuid: string) => ReactNode;
}

async function downloadFile(url: string, name: string) {
  const fileUrl = url ? staticUrl(url) : staticUrl(`/static/files/${name}`);
  try {
    const response = await fetch(fileUrl);
    if (!response.ok) return;
    const objectUrl = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = name || "download";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);
  } catch {
    return;
  }
}

function initialOf(name: string): string {
  return name.trim().charAt(0).toUpperCase() || "?";
}

function FileAttachment({ message, isSelf }: { message: Message; isSelf: boolean }) {
  const fileName = message.file_name || "file";

  return (
    <div className="flex max-w-full min-w-0 items-center gap-3">
      <span
        className={cn(
          "flex size-10 shrink-0 items-center justify-center rounded-xl",
          isSelf ? "bg-primary-foreground/15 text-primary-foreground" : "bg-muted text-primary-ink",
        )}
      >
        <FileText className="size-5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
        <div className="flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span
            className={cn(
              "max-w-full min-w-0 truncate text-sm font-medium",
              isSelf ? "text-primary-foreground" : "text-foreground",
            )}
          >
            {fileName}
          </span>
          {message.file_size && (
            <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
              {message.file_size}
            </Badge>
          )}
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void downloadFile(message.url, fileName)}
        >
          <Download />
          Download
        </Button>
      </div>
    </div>
  );
}

function Attachment({ message, isSelf }: { message: Message; isSelf: boolean }) {
  if (message.type === MessageType.Image) {
    return (
      <a href={staticUrl(message.url)} target="_blank" rel="noreferrer">
        <img
          src={staticUrl(message.url)}
          alt={message.file_name || "image"}
          loading="lazy"
          className="max-h-60 max-w-full rounded-lg object-cover"
        />
      </a>
    );
  }
  if (message.type === MessageType.Video) {
    return (
      <video
        controls
        preload="metadata"
        src={staticUrl(message.url)}
        className="max-h-60 max-w-full rounded-lg"
      />
    );
  }
  return <FileAttachment message={message} isSelf={isSelf} />;
}

function CallRecord({
  message,
  onRedial,
}: {
  message: Message;
  onRedial: MessageBubbleProps["onRedial"];
}) {
  const media = message.call_media;
  const CallIcon = media === "video" ? Video : Phone;
  const [label, detail] = message.content.split(" · ", 2);
  return (
    <button
      type="button"
      disabled={!onRedial || !media}
      onClick={() => media && onRedial?.(media)}
      aria-label={`${message.content}. Call again`}
      title="Call again"
      className="flex min-h-12 w-full cursor-pointer items-center gap-2 rounded-2xl px-3 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-default disabled:opacity-60 sm:gap-3 sm:px-3.5"
    >
      <CallIcon aria-hidden className="size-5 shrink-0" />
      <span className="flex min-w-0 flex-col">
        <span className="font-medium">{label}</span>
        {detail && <span className="text-xs tabular-nums opacity-80">{detail}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-1 border-l border-current/25 pl-2 text-xs sm:pl-3">
        <RotateCw aria-hidden className="size-3.5" />
        <span className="max-[359px]:sr-only">Call again</span>
      </span>
    </button>
  );
}

export function MessageBubble({
  messageList,
  currentUserId,
  currentUserAvatar,
  currentUserName,
  onRedial,
  renderAfter,
}: MessageBubbleProps) {
  const conversation = messageList.filter((message) => message.type !== MessageType.AvSignal);

  if (conversation.length === 0) {
    return (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.4 }}
        className="flex flex-1 flex-col items-center justify-center gap-3 py-20"
      >
        <span className="flex size-12 items-center justify-center rounded-full bg-muted/70">
          <MessageCircle className="size-5 text-muted-foreground/60" />
        </span>
        <p className="text-sm text-muted-foreground/60">No messages yet</p>
      </motion.div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {conversation.map((message, index) => {
        const isSelf = message.send_id === currentUserId;
        const name = isSelf ? currentUserName : message.send_name;
        const avatar = isSelf ? currentUserAvatar : message.send_avatar;
        const isText = message.type === MessageType.Text;
        const isCall = message.type === MessageType.CallRecord;
        const dayKey = messageDayKey(message.created_at);
        const showDay =
          index === 0 || messageDayKey(conversation[index - 1]?.created_at ?? "") !== dayKey;

        return (
          <div key={message.uuid || `${message.send_id}-${index}`}>
            {showDay && (
              <div className="mb-4 text-center text-[11px] text-muted-foreground/70">
                {formatMessageDay(message.created_at)}
              </div>
            )}
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className={cn("flex items-start gap-2.5", isSelf && "flex-row-reverse")}
            >
              <Avatar
                className={cn(
                  "size-8 shrink-0 transition-transform duration-300 hover:scale-105 sm:size-9",
                  isSelf && "ring-2 ring-primary/30",
                )}
              >
                <AvatarImage src={avatar} alt={name} />
                <AvatarFallback>{initialOf(name)}</AvatarFallback>
              </Avatar>

              <div
                className={cn(
                  "flex max-w-[calc(100%-2.625rem)] min-w-0 flex-col gap-1 sm:max-w-[75%] lg:max-w-[70%]",
                  isSelf ? "items-end" : "items-start",
                )}
              >
                <span className="flex max-w-full min-w-0 items-baseline gap-2 px-1 text-[11px] text-muted-foreground sm:text-xs">
                  <span className="truncate font-medium">{name}</span>
                  <span className="shrink-0 tabular-nums opacity-70">
                    {formatMessageTime(message.created_at)}
                  </span>
                </span>

                <div
                  className={cn(
                    "max-w-full min-w-0 rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed wrap-anywhere transition-shadow duration-300",
                    isCall && "p-0",
                    isSelf
                      ? "rounded-br-md bg-primary text-primary-foreground [--message-link-color:var(--primary-foreground)] hover:shadow-md hover:shadow-primary/20"
                      : "rounded-bl-md border border-border bg-card text-foreground shadow-sm hover:shadow-md",
                  )}
                >
                  {isCall ? (
                    <CallRecord message={message} onRedial={onRedial} />
                  ) : isText ? (
                    <Suspense fallback={<p className="whitespace-pre-wrap">{message.content}</p>}>
                      <MessageContent content={message.content} />
                    </Suspense>
                  ) : (
                    <Attachment message={message} isSelf={isSelf} />
                  )}
                </div>
              </div>
            </motion.div>
            {renderAfter?.(message.uuid)}
          </div>
        );
      })}
    </div>
  );
}
