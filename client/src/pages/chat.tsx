import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowLeft, Moon, MoreVertical, Phone, Sun, Video } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useStickToBottom } from "use-stick-to-bottom";

import { AgentItemList } from "@/components/agent/agent-item";
import { AgentStatus } from "@/components/agent/agent-status";
import { ContactDetailDialog } from "@/components/contact-detail-dialog";
import { GroupMembersDialog } from "@/components/group-members-dialog";
import { GroupRequestsDialog } from "@/components/group-requests-dialog";
import { GroupSettingsDialog } from "@/components/group-settings-dialog";
import { MessageBubble } from "@/components/message-bubble";
import { MessageComposer, type ComposerPayload } from "@/components/message-composer";
import { SessionSidebar } from "@/components/session-sidebar";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { contact, group, session } from "@/service/api";
import { errorMessage } from "@/service/http";
import { contactInfoQuery, keys, messagesQuery, openSessionQuery } from "@/service/queries";
import type { AgentItem } from "@/service/agent-schemas";
import { isGroupId, isYukino } from "@/service/schemas";
import useAgentStore from "@/store/agent";
import useAuthStore from "@/store/auth";
import useCallStore from "@/store/call";
import useWsStore from "@/store/ws";
import { useTheme } from "@/store/theme";
import type { CallMedia } from "@/utils/rtc";
import { showToast } from "@/utils/toast";

type OpenDialog = "user" | "group" | "settings" | "members" | "requests";

interface ConversationExit {
  run: () => Promise<void>;
  message: string;
  staleKey: readonly unknown[];
}

export default function Chat() {
  const { id = "" } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const userInfo = useAuthStore((state) => state.userInfo);
  const userId = userInfo.uuid;
  const { resolvedTheme, setTheme } = useTheme();
  const isDark = resolvedTheme === "dark";

  const [dialog, setDialog] = useState<OpenDialog | null>(null);

  const contactInfo = useQuery(contactInfoQuery(userId, id));
  const openSession = useQuery(openSessionQuery(userId, id));
  const messages = useQuery(messagesQuery(userId, id));

  const isGroup = isGroupId(id);
  const isAssistant = isYukino(id);
  const isOwner = Boolean(contactInfo.data && contactInfo.data.contact_owner_id === userId);

  const connected = useWsStore((state) => state.status === "connected");
  const agentStatus = useAgentStore((state) => state.status);
  const agentItems = useAgentStore((state) => state.items);
  const agentCommands = useAgentStore((state) => state.commands);
  const agentStreaming = useAgentStore((state) => state.streaming);

  useEffect(() => {
    if (!isAssistant) return;
    const { connect, disconnect } = useAgentStore.getState();
    connect();
    return disconnect;
  }, [isAssistant]);

  const storedUuids = new Set((messages.data ?? []).map((item) => item.uuid));
  const overlayByAnchor = new Map<string, AgentItem[]>();
  const trailingOverlay: AgentItem[] = [];
  if (isAssistant) {
    for (const item of agentItems) {
      if (item.kind === "stream" && item.messageId && storedUuids.has(item.messageId)) {
        continue;
      }
      const bucket = storedUuids.has(item.anchorId)
        ? (overlayByAnchor.get(item.anchorId) ?? [])
        : trailingOverlay;
      bucket.push(item);
      if (storedUuids.has(item.anchorId)) {
        overlayByAnchor.set(item.anchorId, bucket);
      }
    }
  }

  const { scrollRef, contentRef, isAtBottom, scrollToBottom } = useStickToBottom({
    initial: "instant",
    resize: "smooth",
  });

  const { mutate: markAsRead } = useMutation({
    mutationFn: () => session.markRead(userId, id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.sessions.all }),
  });

  const latestId = messages.data?.at(-1)?.uuid;
  useEffect(() => {
    if (!id || !userId || !messages.isSuccess || !openSession.data) return;
    const markVisible = () => {
      if (document.visibilityState === "visible" && isAtBottom) markAsRead();
    };
    markVisible();
    document.addEventListener("visibilitychange", markVisible);
    return () => document.removeEventListener("visibilitychange", markVisible);
  }, [id, userId, messages.isSuccess, latestId, openSession.data, isAtBottom, markAsRead]);

  const leaveConversation = useMutation({
    mutationFn: (exit: ConversationExit) => exit.run(),
    onSuccess: (_result, exit) => {
      showToast(exit.message, "success");
      void queryClient.invalidateQueries({ queryKey: exit.staleKey });
      navigate("/chat/sessions");
    },
  });

  const sendMessage = (payload: ComposerPayload) => {
    if (!contactInfo.data) return;
    useWsStore.getState().send({
      ...payload,
      session_id: openSession.data ?? "",
      send_id: userInfo.uuid,
      send_name: userInfo.nickname,
      send_avatar: userInfo.avatar,
      receive_id: contactInfo.data.contact_id,
    });
  };

  const name = contactInfo.data?.contact_name ?? "";
  const avatar = contactInfo.data?.contact_avatar ?? "";

  const startCall = (media: CallMedia) => {
    if (!contactInfo.data) return;
    useCallStore.getState().dial({
      conversationId: contactInfo.data.contact_id,
      sessionId: openSession.data ?? "",
      title: name,
      media,
    });
  };

  return (
    <>
      {/* On mobile the conversation owns the screen; the session list is a
          separate route reached through the back button below. */}
      <div className="hidden min-h-0 w-64 shrink-0 overflow-hidden border-r border-border bg-card md:block lg:w-80">
        <SessionSidebar />
      </div>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex min-h-16 shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-2 py-2 sm:px-5">
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-3">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Back to sessions"
              className="size-11 shrink-0 text-muted-foreground md:hidden"
              onClick={() => navigate("/chat/sessions")}
            >
              <ArrowLeft className="size-5" />
            </Button>
            {avatar && (
              <Avatar className="size-9 shrink-0 ring-2 ring-border ring-offset-2 ring-offset-card sm:size-10">
                <AvatarImage src={avatar} alt={name} />
                <AvatarFallback>{name.charAt(0) || "?"}</AvatarFallback>
              </Avatar>
            )}
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold text-foreground sm:text-base">
                {name || (contactInfo.isPending ? "Loading…" : "Unknown")}
              </h1>
              <p className="mt-0.5 truncate text-[11px] text-muted-foreground sm:text-xs">
                {isAssistant
                  ? "Yukino assistant"
                  : isGroup
                    ? "Group conversation"
                    : "Direct message"}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
            {isAssistant ? (
              <AgentStatus />
            ) : (
              <>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-11 text-muted-foreground md:size-9"
                        aria-label="Audio call"
                        disabled={!connected || !contactInfo.data || !openSession.data}
                        onClick={() => startCall("audio")}
                      />
                    }
                  >
                    <Phone className="size-4" />
                  </TooltipTrigger>
                  <TooltipContent side="bottom">Audio Call</TooltipContent>
                </Tooltip>

                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon"
                        className="hidden size-11 text-muted-foreground sm:inline-flex md:size-9"
                        aria-label="Video call"
                        disabled={!connected || !contactInfo.data || !openSession.data}
                        onClick={() => startCall("video")}
                      />
                    }
                  >
                    <Video className="size-4" />
                  </TooltipTrigger>
                  <TooltipContent side="bottom">Video Call</TooltipContent>
                </Tooltip>
              </>
            )}

            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-11 text-muted-foreground md:size-9"
                    aria-label="Chat options"
                  />
                }
              >
                <MoreVertical className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem onClick={() => setTheme(isDark ? "light" : "dark")}>
                  {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
                  {isDark ? "Light mode" : "Dark mode"}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {!isAssistant && (
                  <DropdownMenuItem
                    className="sm:hidden"
                    disabled={!connected || !contactInfo.data || !openSession.data}
                    onClick={() => startCall("video")}
                  >
                    <Video className="size-4" /> Video Call
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  className="text-sm"
                  onClick={() => setDialog(isGroup ? "group" : "user")}
                >
                  {isGroup ? "Group Info" : "User Info"}
                </DropdownMenuItem>

                {isGroup && (
                  <DropdownMenuItem className="text-sm" onClick={() => setDialog("members")}>
                    Members
                  </DropdownMenuItem>
                )}
                {isGroup && isOwner && (
                  <>
                    <DropdownMenuItem className="text-sm" onClick={() => setDialog("settings")}>
                      Edit Group
                    </DropdownMenuItem>
                    <DropdownMenuItem className="text-sm" onClick={() => setDialog("requests")}>
                      Join Requests
                    </DropdownMenuItem>
                  </>
                )}

                {!isAssistant && (
                  <DropdownMenuItem
                    className="text-sm"
                    onClick={() =>
                      leaveConversation.mutate({
                        run: () => session.remove(userId, openSession.data ?? ""),
                        message: "Session deleted",
                        staleKey: keys.sessions.all,
                      })
                    }
                  >
                    Delete Session
                  </DropdownMenuItem>
                )}

                {!isGroup && !isAssistant && (
                  <>
                    <DropdownMenuItem
                      className="text-sm"
                      onClick={() =>
                        leaveConversation.mutate({
                          run: () => contact.remove(userId, id),
                          message: "Contact removed",
                          staleKey: keys.contacts.all,
                        })
                      }
                    >
                      Remove Contact
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className="text-sm text-destructive focus:text-destructive"
                      onClick={() =>
                        leaveConversation.mutate({
                          run: () => contact.block(userId, id),
                          message: "Contact blocked",
                          staleKey: keys.contacts.all,
                        })
                      }
                    >
                      Block Contact
                    </DropdownMenuItem>
                  </>
                )}

                {isGroup &&
                  (isOwner ? (
                    <DropdownMenuItem
                      className="text-sm text-destructive focus:text-destructive"
                      onClick={() =>
                        leaveConversation.mutate({
                          run: () => group.dismiss(id),
                          message: "Group disbanded",
                          staleKey: keys.groups.all,
                        })
                      }
                    >
                      Disband Group
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem
                      className="text-sm"
                      onClick={() =>
                        leaveConversation.mutate({
                          run: () => group.leave(userId, id),
                          message: "Left group",
                          staleKey: keys.groups.all,
                        })
                      }
                    >
                      Leave Group
                    </DropdownMenuItem>
                  ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={scrollRef}
            className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain bg-muted/20 p-3 sm:p-5"
          >
            <div ref={contentRef} className="mx-auto w-full max-w-4xl">
              {messages.isError ? (
                <p className="py-10 text-center text-sm text-destructive">
                  {errorMessage(messages.error)}
                </p>
              ) : messages.isPending ? (
                <p className="animate-pulse py-10 text-center text-sm text-muted-foreground">
                  Loading messages…
                </p>
              ) : (
                <MessageBubble
                  messageList={messages.data}
                  onRedial={contactInfo.data && !isAssistant ? startCall : undefined}
                  currentUserId={userInfo.uuid}
                  currentUserAvatar={userInfo.avatar}
                  currentUserName={userInfo.nickname}
                  renderAfter={
                    isAssistant
                      ? (uuid) => {
                          const items = overlayByAnchor.get(uuid);
                          return items ? <AgentItemList items={items} /> : null;
                        }
                      : undefined
                  }
                />
              )}
              {isAssistant && <AgentItemList items={trailingOverlay} />}
            </div>
          </div>
          {!isAtBottom && (
            <Button
              variant="outline"
              size="icon"
              aria-label="Scroll to latest messages"
              className="absolute right-4 bottom-4 size-11 rounded-full bg-card shadow-md"
              onClick={() => void scrollToBottom()}
            >
              <ArrowDown className="size-5" />
            </Button>
          )}
        </div>

        {isAssistant ? (
          <MessageComposer
            key={id}
            disabled={
              !connected || !openSession.data || !contactInfo.data || agentStatus !== "connected"
            }
            onSend={sendMessage}
            commands={agentCommands}
            streaming={agentStreaming}
            onStop={useAgentStore.getState().stop}
            allowAttachments={false}
            placeholder="Ask Yukino — markdown supported, / for commands"
          />
        ) : (
          <MessageComposer
            key={id}
            disabled={!connected || !contactInfo.data || !openSession.data}
            onSend={sendMessage}
          />
        )}
      </div>

      <ContactDetailDialog
        open={dialog === "user" || dialog === "group"}
        onOpenChange={(next) => setDialog(next ? dialog : null)}
        contact={contactInfo.data}
        isGroup={isGroup}
      />
      <GroupSettingsDialog
        open={dialog === "settings"}
        onOpenChange={(next) => setDialog(next ? "settings" : null)}
        groupId={id}
      />
      <GroupMembersDialog
        open={dialog === "members"}
        onOpenChange={(next) => setDialog(next ? "members" : null)}
        groupId={id}
        canManage={isOwner}
      />
      <GroupRequestsDialog
        open={dialog === "requests"}
        onOpenChange={(next) => setDialog(next ? "requests" : null)}
      />
    </>
  );
}
