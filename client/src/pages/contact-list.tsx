import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, BookUser, MessageCircle, Pencil, Settings2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import { ContactSettingsDialog } from "@/components/contact-settings-dialog";
import { ContactSidebar } from "@/components/contact-sidebar";
import { GroupSettingsDialog } from "@/components/group-settings-dialog";
import { InfoLine, ProfileCard } from "@/components/profile-card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { session } from "@/service/api";
import {
  contactInfoQuery,
  friendsQuery,
  joinedGroupsQuery,
  myGroupsQuery,
  tagsQuery,
} from "@/service/queries";
import { isGroupId, isYukino } from "@/service/schemas";
import useAuthStore from "@/store/auth";

function Profile({ id }: { id: string }) {
  const userId = useAuthStore((state) => state.userInfo.uuid);
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [settings, setSettings] = useState(false);
  const info = useQuery(contactInfoQuery(userId, id));
  const isGroup = isGroupId(id);
  const friends = useQuery(friendsQuery(userId));
  const tags = useQuery(tagsQuery(userId));
  const mine = useQuery(myGroupsQuery(userId));
  const joined = useQuery(joinedGroupsQuery(userId));
  const friend = friends.data?.find((row) => row.user_id === id);
  const group =
    mine.data?.find((row) => row.group_id === id) ??
    joined.data?.find((row) => row.group_id === id);
  const remark = (friend ?? group)?.note_name;
  const chat = useMutation({
    mutationFn: async () => {
      if (!(await session.isOpenAllowed(userId, id)))
        throw new Error("This conversation cannot be opened");
    },
  });
  const profile = info.data;
  if (!profile)
    return (
      <div className="m-auto p-8 text-center text-sm text-muted-foreground" role="status">
        {info.isPending ? (
          "Loading details…"
        ) : (
          <>
            Couldn’t load details.{" "}
            <Button variant="link" onClick={() => void info.refetch()}>
              Try again
            </Button>
          </>
        )}
      </div>
    );
  const name = profile.contact_name || id;
  const owner = profile.contact_owner_id === userId;
  const tag = tags.data?.find((row) => row.tag_id === friend?.tag_id);
  return (
    <>
      <ProfileCard
        avatar={profile.contact_avatar}
        name={remark || name}
        caption={
          isGroup ? (
            `${profile.contact_member_cnt} members`
          ) : isYukino(id) ? (
            "AI assistant"
          ) : friend ? (
            <>
              <span
                className={cn(
                  "size-2 rounded-full",
                  friend.online ? "bg-emerald-500" : "bg-muted-foreground/50",
                )}
              />
              {friend.online ? "Online" : "Offline"}
            </>
          ) : (
            "Contact"
          )
        }
        actions={
          <>
            <Button
              size="sm"
              className="h-11 flex-1 sm:h-9"
              disabled={chat.isPending}
              onClick={() =>
                chat.mutate(undefined, {
                  onSuccess: () => navigate(`/chat/${id}`),
                })
              }
            >
              <MessageCircle />
              {chat.isPending ? "Opening…" : "Chat"}
            </Button>
            {(friend || group) && (
              <Button
                variant="outline"
                size="sm"
                className="h-11 flex-1 sm:h-9"
                onClick={() => setEditing(true)}
              >
                <Pencil />
                Edit contact
              </Button>
            )}
            {isGroup && owner && (
              <Button
                variant="outline"
                aria-label="Group settings"
                title="Group settings"
                className="size-11 sm:size-9"
                onClick={() => setSettings(true)}
              >
                <Settings2 />
              </Button>
            )}
            {chat.isError && (
              <p role="alert" className="w-full text-sm text-destructive">
                {chat.error.message}
              </p>
            )}
          </>
        }
      >
        {remark && <InfoLine label={isGroup ? "Group name" : "Nickname"} value={name} />}
        <InfoLine label={isGroup ? "Group ID" : "User ID"} value={id} />
        {isGroup ? (
          <>
            <InfoLine
              label="Owner"
              value={
                owner
                  ? "You"
                  : friends.data?.find((row) => row.user_id === profile.contact_owner_id)
                      ?.nickname || profile.contact_owner_id
              }
            />
            <InfoLine
              label="Joining"
              value={profile.contact_add_mode === 0 ? "Anyone can join" : "Owner approval"}
            />
            <InfoLine label="Notice" value={profile.contact_notice || "No notice yet"} />
          </>
        ) : (
          <>
            {tag && <InfoLine label="Tag" value={tag.name} />}
            {!isYukino(id) && (
              <>
                <InfoLine label="Phone" value={profile.contact_phone} />
                <InfoLine label="Email" value={profile.contact_email} />
                <InfoLine label="Birthday" value={profile.contact_birthday} />
              </>
            )}
            <InfoLine label="Signature" value={profile.contact_signature} />
          </>
        )}
      </ProfileCard>
      {editing && (friend || group) && (
        <ContactSettingsDialog
          contactId={id}
          name={name}
          remark={remark ?? ""}
          initialTag={friend?.tag_id}
          onOpenChange={setEditing}
        />
      )}
      {settings && isGroup && owner && (
        <GroupSettingsDialog groupId={id} open onOpenChange={setSettings} />
      )}
    </>
  );
}

export default function ContactList() {
  const { contactId } = useParams();
  return (
    <>
      <div
        className={cn(
          "min-h-0 w-full min-w-0 flex-1 overflow-hidden border-border bg-card md:block md:w-64 md:flex-none md:border-r lg:w-80",
          contactId && "hidden",
        )}
      >
        <ContactSidebar />
      </div>
      {contactId ? (
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain bg-muted/20 p-4 sm:p-6">
          <Link
            to="/chat/contacts"
            replace
            className="mb-2 inline-flex min-h-11 shrink-0 items-center gap-2 text-sm text-primary-ink md:hidden"
          >
            <ArrowLeft className="size-4" />
            Contacts
          </Link>
          <Profile key={contactId} id={contactId} />
        </main>
      ) : (
        <div className="hidden flex-1 flex-col items-center justify-center gap-4 bg-background text-muted-foreground md:flex">
          <BookUser className="size-14 text-primary-ink/60" strokeWidth={1.25} />
          <p className="text-sm">Select a friend or group to view details</p>
        </div>
      )}
    </>
  );
}
