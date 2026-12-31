import NumberFlow from "@number-flow/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { groupBy, sortBy, uniqBy } from "es-toolkit";
import { ChevronDown, Plus, Search } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import { AddContactDialog } from "@/components/add-contact-dialog";
import { ApplyListDialog } from "@/components/apply-list-dialog";
import { CreateGroupDialog } from "@/components/create-group-dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { cn } from "@/lib/utils";
import { contact } from "@/service/api";
import {
  contactAppliesQuery,
  friendsQuery,
  groupSearchQuery,
  joinedGroupsQuery,
  keys,
  myGroupsQuery,
  tagsQuery,
  userSearchQuery,
} from "@/service/queries";
import useAuthStore from "@/store/auth";

const BLOCKED_BY_ME = 1;
const UNGROUPED = "Ungrouped";

interface SectionProps {
  title: string;
  count: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
}

function Section({ title, count, open, onOpenChange, children }: SectionProps) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger className="flex min-h-11 w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
        <span>
          {title}
          <span className="ml-2 text-xs font-normal text-muted-foreground tabular-nums">
            <NumberFlow value={count} />
          </span>
        </span>
        <ChevronDown
          className={cn(
            "size-4 text-muted-foreground transition-transform duration-200",
            open && "rotate-180",
          )}
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="overflow-hidden">{children}</CollapsibleContent>
    </Collapsible>
  );
}

interface RowProps {
  id: string;
  name: string;
  avatar: string;
  online?: boolean;
  trailing?: React.ReactNode;
  onClick: () => void;
}

function Row({ id, name, avatar, online, trailing, onClick }: RowProps) {
  const { contactId } = useParams();
  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      className={cn(
        "flex items-center justify-between gap-2 rounded-xl px-3 py-1 transition-colors hover:bg-accent/60",
        contactId === id && "bg-accent font-medium",
      )}
    >
      <button
        type="button"
        aria-current={contactId === id ? "page" : undefined}
        onClick={onClick}
        className="flex min-h-14 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-11 md:gap-2"
      >
        <span className="relative shrink-0">
          <Avatar className="size-10 rounded-xl md:size-8">
            <AvatarImage src={avatar} alt={name} />
            <AvatarFallback className="text-[10px]">
              {name.charAt(0).toUpperCase() || "?"}
            </AvatarFallback>
          </Avatar>
          {online && (
            <span className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-emerald-500 ring-2 ring-card" />
          )}
        </span>
        <span className="truncate text-sm">{name}</span>
      </button>
      {trailing}
    </motion.div>
  );
}

export function ContactSidebar() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const userId = useAuthStore((state) => state.userInfo.uuid);

  const [keyword, setKeyword] = useState("");
  const search = useDebouncedValue(keyword.trim(), 300);

  const [friendsOpen, setFriendsOpen] = useState(true);
  const [myGroupsOpen, setMyGroupsOpen] = useState(false);
  const [joinedGroupsOpen, setJoinedGroupsOpen] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [requestsOpen, setRequestsOpen] = useState(false);

  const friends = useQuery(friendsQuery(userId));
  const tags = useQuery(tagsQuery(userId));
  const myGroups = useQuery(myGroupsQuery(userId));
  const joinedGroups = useQuery(joinedGroupsQuery(userId));
  const applies = useQuery({
    ...contactAppliesQuery(userId),
    enabled: requestsOpen && Boolean(userId),
  });

  const searching = search.length > 0;
  const userResults = useQuery({
    ...userSearchQuery(userId, search),
    enabled: searching && Boolean(userId),
  });
  const groupResults = useQuery({
    ...groupSearchQuery(userId, search),
    enabled: searching && Boolean(userId),
  });

  const matches = (name: string) => name.toLowerCase().includes(search.toLowerCase());
  const users = searching
    ? uniqBy(
        [
          ...(friends.data ?? [])
            .filter((f) => matches(f.note_name) || matches(f.nickname) || matches(f.user_id))
            .map((f) => ({
              uuid: f.user_id,
              nickname: f.note_name || f.nickname,
              avatar: f.avatar,
              is_friend: true,
            })),
          ...(userResults.data ?? []),
        ],
        (row) => row.uuid,
      )
    : [];
  const groups = searching
    ? uniqBy(
        [
          ...[...(myGroups.data ?? []), ...(joinedGroups.data ?? [])]
            .filter((g) => matches(g.note_name) || matches(g.name) || matches(g.group_id))
            .map((g) => ({
              ...g,
              name: g.note_name || g.name,
              is_joined: true,
            })),
          ...(groupResults.data ?? []),
        ],
        (row) => row.group_id,
      )
    : [];

  const selectContact = (id: string) => navigate(`/chat/contacts/${id}`);

  const unblock = useMutation({
    mutationFn: (contactId: string) => contact.unblock(userId, contactId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.contacts.all }),
  });

  const tagNames = new Map((tags.data ?? []).map((tag) => [tag.tag_id, tag.name]));
  const friendSections = sortBy(
    Object.entries(groupBy(friends.data ?? [], (friend) => friend.tag_id || "")).map(
      ([tagId, rows]) => ({
        label: tagId ? (tagNames.get(tagId) ?? "Tagged") : UNGROUPED,
        rows,
      }),
    ),
    [(section) => (section.label === UNGROUPED ? 1 : 0), (section) => section.label],
  );

  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <div className="shrink-0 px-4 pt-5 pb-3 md:pt-4">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Contacts</h1>
            <p className="mt-1 text-xs text-muted-foreground">
              Friends, groups, and new connections.
            </p>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="secondary"
                  size="icon"
                  className="size-11 rounded-xl md:size-9"
                  aria-label="Add contact or group"
                />
              }
            >
              <Plus className="size-5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={() => setAddOpen(true)}>
                Add Contact / Group
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setCreateOpen(true)}>Create Group</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setRequestsOpen(true)}>
                Friend Requests
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            className="rounded-xl border-transparent bg-muted/50 pl-9 md:pl-9"
            placeholder="Search users and groups"
            aria-label="Search users and groups"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3">
        {searching ? (
          <div className="flex flex-col">
            <p className="border-b border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              {userResults.isPending || groupResults.isPending
                ? "Searching…"
                : `${users.length} users · ${groups.length} groups`}
            </p>
            <AnimatePresence initial={false}>
              {users.map((result) => (
                <Row
                  key={result.uuid}
                  id={result.uuid}
                  name={result.nickname || result.uuid}
                  avatar={result.avatar}
                  onClick={() => (result.is_friend ? selectContact(result.uuid) : setAddOpen(true))}
                  trailing={
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      {result.is_friend ? "friend" : "add"}
                    </span>
                  }
                />
              ))}
              {groups.map((result) => (
                <Row
                  key={result.group_id}
                  id={result.group_id}
                  name={result.name || result.group_id}
                  avatar={result.avatar}
                  onClick={() =>
                    result.is_joined ? selectContact(result.group_id) : setAddOpen(true)
                  }
                  trailing={
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      {result.is_joined ? "joined" : `${result.member_cnt}`}
                    </span>
                  }
                />
              ))}
            </AnimatePresence>
          </div>
        ) : (
          <>
            <Section
              title="Friends"
              count={friends.data?.length ?? 0}
              open={friendsOpen}
              onOpenChange={setFriendsOpen}
            >
              {friends.isPending ? (
                <p className="animate-pulse px-3 py-3 text-xs text-muted-foreground">
                  Loading contacts…
                </p>
              ) : friendSections.length === 0 ? (
                <p className="px-3 py-3 text-xs text-muted-foreground">No contacts yet</p>
              ) : (
                friendSections.map((group) => (
                  <div key={group.label}>
                    {friendSections.length > 1 && (
                      <p className="px-3 pt-2 text-[10px] text-muted-foreground/70 uppercase">
                        {group.label}
                      </p>
                    )}
                    <AnimatePresence initial={false}>
                      {group.rows.map((friend) => (
                        <Row
                          key={friend.user_id}
                          id={friend.user_id}
                          name={friend.note_name || friend.nickname}
                          avatar={friend.avatar}
                          online={friend.online}
                          onClick={() => selectContact(friend.user_id)}
                          trailing={
                            friend.status === BLOCKED_BY_ME && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-6 px-2 text-xs text-muted-foreground"
                                onClick={() => unblock.mutate(friend.user_id)}
                              >
                                Unblock
                              </Button>
                            )
                          }
                        />
                      ))}
                    </AnimatePresence>
                  </div>
                ))
              )}
            </Section>

            <Section
              title="My Groups"
              count={myGroups.data?.length ?? 0}
              open={myGroupsOpen}
              onOpenChange={setMyGroupsOpen}
            >
              {(myGroups.data ?? []).map((group) => (
                <Row
                  key={group.group_id}
                  id={group.group_id}
                  name={group.note_name || group.name}
                  avatar={group.avatar}
                  onClick={() => selectContact(group.group_id)}
                  trailing={
                    <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">
                      {group.member_cnt}
                    </span>
                  }
                />
              ))}
            </Section>

            <Section
              title="Joined Groups"
              count={joinedGroups.data?.length ?? 0}
              open={joinedGroupsOpen}
              onOpenChange={setJoinedGroupsOpen}
            >
              {(joinedGroups.data ?? []).map((group) => (
                <Row
                  key={group.group_id}
                  id={group.group_id}
                  name={group.note_name || group.name}
                  avatar={group.avatar}
                  onClick={() => selectContact(group.group_id)}
                  trailing={
                    <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">
                      {group.member_cnt}
                    </span>
                  }
                />
              ))}
            </Section>
          </>
        )}
      </div>

      <AddContactDialog open={addOpen} onOpenChange={setAddOpen} />
      <CreateGroupDialog open={createOpen} onOpenChange={setCreateOpen} />
      <ApplyListDialog
        open={requestsOpen}
        onOpenChange={setRequestsOpen}
        title="Friend Requests"
        emptyLabel="No pending friend requests"
        applies={applies.data ?? []}
        isPending={applies.isPending}
        allowBlock
      />
    </div>
  );
}
