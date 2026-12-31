import { newGroup, newMessage, YUKINO_UUID } from "../common/ids.js";
import { fmtDateTime } from "../common/time.js";
import { insensitiveContains } from "../database/filters.js";
import type { PrismaDB } from "../database/prisma.js";
import type { GroupInfo } from "../generated/prisma/client.js";
import type { ChatHub } from "../hub/chat-hub.js";
import {
  ContactKicked,
  ContactNormal,
  ContactQuit,
  ContactTypeGroup,
  GroupAddModeDirect,
  GroupAddModeReview,
  GroupStatusDisable,
  GroupStatusDismiss,
  GroupStatusNormal,
  MessageSent,
  MessageText,
  NotifyGroup,
  NotifySession,
} from "../hub/frame-types.js";
import type { ContactService } from "./contact-service.js";
import { addGroupMembers } from "./contact-service.js";
import type { SessionService } from "./session-service.js";

export interface GroupInfoResponse {
  uuid: string;
  name: string;
  notice: string;
  members: string[];
  member_cnt: number;
  owner_id: string;
  add_mode: number;
  avatar: string;
  status: number;
}

export interface GroupListItem {
  note_name: string;
  group_id: string;
  name: string;
  member_cnt: number;
  owner_id: string;
  avatar: string;
}

export interface AdminGroupItem {
  group_id: string;
  name: string;
  member_cnt: number;
  owner_id: string;
  avatar: string;
  status: number;
  is_deleted: boolean;
}

export interface GroupMemberItem {
  user_id: string;
  uuid: string;
  nickname: string;
  avatar: string;
  is_owner: boolean;
  joined_at: string;
  last_message_at: string;
}

export interface SearchGroupItem {
  group_id: string;
  name: string;
  avatar: string;
  member_cnt: number;
  add_mode: number;
  is_joined: boolean;
}

const toGroupInfoResponse = (g: {
  uuid: string;
  name: string;
  notice: string;
  members: string[];
  memberCnt: number;
  ownerId: string;
  addMode: number;
  avatar: string;
  status: number;
}): GroupInfoResponse => ({
  uuid: g.uuid,
  name: g.name,
  notice: g.notice,
  members: g.members,
  member_cnt: g.memberCnt,
  owner_id: g.ownerId,
  add_mode: g.addMode,
  avatar: g.avatar,
  status: g.status,
});

export class GroupService {
  constructor(
    private readonly db: PrismaDB,
    private readonly sessions: SessionService,
    private readonly hub: ChatHub,
    private readonly memberships: ContactService,
  ) {}

  private async invitees(ownerId: string, ids: string[]) {
    const contacts = await this.db.userContact.findMany({
      where: {
        userId: ownerId,
        contactId: { in: ids, not: YUKINO_UUID },
        status: ContactNormal,
        deletedAt: null,
      },
      select: { contactId: true },
    });
    return this.db.userInfo.findMany({
      where: { uuid: { in: contacts.map((row) => row.contactId) }, deletedAt: null, status: 0 },
      select: { uuid: true },
    });
  }

  async createGroup(
    name: string,
    ownerId: string,
    avatar: string,
    notice: string,
    addMode: number,
    memberIds: string[],
  ): Promise<[string, GroupInfoResponse | null, number]> {
    if (addMode !== GroupAddModeDirect && addMode !== GroupAddModeReview) {
      return ["invalid add_mode", null, -2];
    }

    name = name.trim();
    if (!name || name.length > 128 || avatar.length > 512)
      return ["invalid group name or avatar", null, -2];
    const members = [ownerId];
    if (memberIds.length > 0) {
      const users = await this.invitees(ownerId, memberIds);
      if (users.length !== new Set(memberIds.filter((id) => id !== ownerId)).size)
        return ["only active friends can be invited", null, -2];
      for (const u of users) {
        if (u.uuid !== ownerId && !members.includes(u.uuid)) {
          members.push(u.uuid);
        }
      }
    }

    const groupAvatar = avatar;

    let group: GroupInfo;
    try {
      group = await this.db.$transaction(async (tx) => {
        const created = await tx.groupInfo.create({
          data: {
            uuid: newGroup(),
            name,
            notice,
            members,
            memberCnt: members.length,
            ownerId,
            addMode,
            avatar: groupAvatar,
            status: GroupStatusNormal,
          },
        });
        const now = new Date();
        for (const member of members) {
          await tx.userContact.create({
            data: {
              userId: member,
              contactId: created.uuid,
              contactType: ContactTypeGroup,
              status: ContactNormal,
              createdAt: now,
              updatedAt: now,
            },
          });
        }
        return created;
      });
    } catch {
      return ["Internal Server Error", null, -1];
    }

    let sendName = "";
    let sendAvatar = "";
    const owner = await this.db.userInfo.findFirst({
      where: { uuid: ownerId, deletedAt: null },
    });
    if (owner) {
      sendName = owner.nickname;
      sendAvatar = owner.avatar;
    }
    await this.db.message
      .create({
        data: {
          uuid: newMessage(),
          sessionId: "",
          type: MessageText,
          content: `Welcome to ${name}!`,
          sendId: ownerId,
          sendName,
          sendAvatar,
          receiveId: group.uuid,
          status: MessageSent,
        },
      })
      .catch(() => {});
    await this.sessions.touchGroupSessions(group);
    for (const member of members) {
      if (member !== ownerId) {
        this.hub.pushSystem(NotifyGroup, [member]);
      }
      this.hub.pushSystem(NotifySession, [member]);
    }

    return ["group created", toGroupInfoResponse(group), 0];
  }

  async getGroupInfo(
    userId: string,
    uuid: string,
  ): Promise<[string, GroupInfoResponse | null, number]> {
    const group = await this.db.groupInfo.findFirst({
      where: { uuid, deletedAt: null },
    });
    if (!group?.members.includes(userId) || group.status !== 0)
      return ["group unavailable", null, -2];
    return ["group info retrieved", toGroupInfoResponse(group), 0];
  }

  async loadMyGroup(ownerId: string): Promise<[string, GroupListItem[] | null, number]> {
    const groups = await this.db.groupInfo.findMany({
      where: { ownerId, deletedAt: null },
    });
    const contacts = await this.db.userContact.findMany({
      where: { userId: ownerId, contactId: { in: groups.map((g) => g.uuid) }, deletedAt: null },
      select: { contactId: true, noteName: true },
    });
    const notes = new Map(contacts.map((c) => [c.contactId, c.noteName]));
    return [
      "success",
      groups.map((g) => ({
        group_id: g.uuid,
        note_name: notes.get(g.uuid) ?? "",
        name: g.name,
        member_cnt: g.memberCnt,
        owner_id: g.ownerId,
        avatar: g.avatar,
      })),
      0,
    ];
  }

  async checkGroupAddMode(groupId: string): Promise<[string, number, number]> {
    const group = await this.db.groupInfo.findFirst({
      where: { uuid: groupId, deletedAt: null },
    });
    if (!group) return ["Internal Server Error", 0, -1];
    return ["success", group.addMode, 0];
  }

  async enterGroupDirectly(userId: string, groupId: string): Promise<[string, number]> {
    const group = await this.db.groupInfo.findFirst({
      where: { uuid: groupId, deletedAt: null },
    });
    if (!group) return ["Internal Server Error", -1];
    if (group.status === GroupStatusDisable) return ["group is disabled", -2];
    if (group.addMode !== GroupAddModeDirect) {
      return ["group requires owner approval", -2];
    }
    if (group.members.includes(userId)) {
      return ["already a group member", -2];
    }

    const added = await this.db.$transaction((tx) => addGroupMembers(tx, groupId, [userId], true));
    if (!added.length) return ["cannot join group", -2];
    await this.sessions.ensurePeerSession(userId, groupId);
    this.hub.pushSystem(NotifyGroup, added);
    this.hub.pushSystem(NotifySession, added);
    return ["joined group", 0];
  }

  async inviteGroupMembers(
    userId: string,
    groupId: string,
    memberIds: string[],
  ): Promise<[string, number]> {
    const group = await this.db.groupInfo.findFirst({
      where: { uuid: groupId, deletedAt: null },
    });
    if (!group) return ["Internal Server Error", -1];
    if (group.status === GroupStatusDisable) return ["group is disabled", -2];

    if (group.ownerId !== userId) return ["only the owner can invite members", -2];
    const candidates: string[] = [];
    for (const id of memberIds) {
      if (!group.members.includes(id) && !candidates.includes(id)) {
        candidates.push(id);
      }
    }
    if (candidates.length === 0) {
      return ["all selected users are already group members", -2];
    }
    const users = await this.invitees(userId, candidates);
    if (users.length !== candidates.length) return ["only active friends can be invited", -2];
    const newcomers = users.map((u) => u.uuid);
    if (newcomers.length === 0) return ["no valid users to invite", -2];

    await this.db.$transaction((tx) => addGroupMembers(tx, groupId, newcomers));
    const updated = await this.db.groupInfo.findFirst({
      where: { uuid: groupId, deletedAt: null },
    });
    if (updated) {
      await this.sessions.touchGroupSessions(updated);
    }
    this.hub.pushSystem(NotifyGroup, newcomers);
    this.hub.pushSystem(NotifySession, newcomers);
    return ["members invited", 0];
  }

  async searchGroups(
    ownerId: string,
    keyword: string,
  ): Promise<[string, SearchGroupItem[] | null, number]> {
    keyword = keyword.trim();
    if (keyword === "") return ["keyword is required", null, -2];
    const groups = await this.db.groupInfo.findMany({
      where: {
        status: GroupStatusNormal,
        deletedAt: null,
        name: insensitiveContains(keyword),
      },
      take: 20,
    });
    return [
      "success",
      groups.map((g) => ({
        group_id: g.uuid,
        name: g.name,
        avatar: g.avatar,
        member_cnt: g.memberCnt,
        add_mode: g.addMode,
        is_joined: g.members.includes(ownerId),
      })),
      0,
    ];
  }

  async leaveGroup(userId: string, groupId: string): Promise<[string, number]> {
    const group = await this.db.groupInfo.findFirst({
      where: { uuid: groupId, deletedAt: null },
    });
    if (!group) return ["Internal Server Error", -1];
    if (group.ownerId === userId) {
      return ["owner cannot leave the group, dismiss it instead", -2];
    }
    if (group.status !== 0) return ["group unavailable", -2];
    const removed = await this.memberships.removeMembers(groupId, [userId], ContactQuit);
    if (!removed) return ["not a member", -2];
    return ["left group", 0];
  }

  private endCall(groupId: string) {
    for (const id of this.hub.calls.members(groupId)) this.hub.leaveCall(id);
  }

  async dismissGroup(userId: string, groupId: string): Promise<[string, number]> {
    const group = await this.db.groupInfo.findFirst({
      where: { uuid: groupId, deletedAt: null },
    });
    if (!group) return ["Internal Server Error", -1];
    if (group.ownerId !== userId) {
      return ["only the group owner can dismiss the group", -2];
    }
    await this.db.$transaction(async (tx) => {
      await tx.groupInfo.update({
        where: { uuid: groupId },
        data: { status: GroupStatusDismiss, deletedAt: new Date() },
      });
      const now = new Date();
      await tx.session.updateMany({
        where: { receiveId: groupId, deletedAt: null },
        data: { deletedAt: now },
      });
      await tx.userContact.updateMany({
        where: { contactId: groupId, deletedAt: null },
        data: { deletedAt: now },
      });
      await tx.contactApply.updateMany({
        where: { contactId: groupId, deletedAt: null },
        data: { deletedAt: now },
      });
    });
    this.endCall(groupId);
    await this.sessions.invalidateSessionCacheByReceiver(groupId);
    this.hub.pushSystem(NotifyGroup, group.members);
    this.hub.pushSystem(NotifySession, group.members);
    return ["group dismissed", 0];
  }

  async updateGroupInfo(
    userId: string,
    uuid: string,
    fields: { name?: string; notice?: string; avatar?: string; addMode?: number },
  ): Promise<[string, number]> {
    if (Object.keys(fields).length === 0) return ["group info updated", 0];
    const group = await this.db.groupInfo.findFirst({
      where: { uuid, deletedAt: null },
    });
    if (!group) return ["Internal Server Error", -1];
    if (group.ownerId !== userId) {
      return ["only the group owner can update the group info", -2];
    }
    if (fields.addMode !== undefined && ![0, 1].includes(fields.addMode))
      return ["invalid add mode", -2];
    if (
      (fields.name !== undefined && (!fields.name.trim() || fields.name.length > 128)) ||
      (fields.avatar?.length ?? 0) > 512
    )
      return ["invalid group profile", -2];
    const data = { ...fields };
    await this.db.groupInfo.update({ where: { uuid }, data });

    const sessionFields: { receiveName?: string; avatar?: string } = {};
    if (fields.name !== undefined) sessionFields.receiveName = fields.name;
    if (fields.avatar !== undefined) sessionFields.avatar = fields.avatar;
    if (Object.keys(sessionFields).length > 0) {
      await this.db.session.updateMany({
        where: { receiveId: uuid, deletedAt: null },
        data: sessionFields,
      });
      await this.sessions.invalidateSessionCacheByReceiver(uuid);
    }
    return ["group info updated", 0];
  }

  async getGroupMemberList(
    userId: string,
    groupId: string,
  ): Promise<[string, GroupMemberItem[] | null, number]> {
    const group = await this.db.groupInfo.findFirst({
      where: { uuid: groupId, deletedAt: null },
    });
    if (!group?.members.includes(userId) || group.status !== 0)
      return ["group unavailable", null, -2];
    const users = await this.db.userInfo.findMany({
      where: { uuid: { in: group.members }, deletedAt: null },
    });

    const joinedAt = new Map<string, Date>();
    const contacts = await this.db.userContact.findMany({
      where: { contactId: groupId, userId: { in: group.members }, deletedAt: null },
    });
    for (const c of contacts) {
      joinedAt.set(c.userId, c.createdAt);
    }
    joinedAt.set(group.ownerId, group.createdAt);

    const lastSpoke = new Map<string, Date>();
    const rows = await this.db.message.groupBy({
      by: ["sendId"],
      where: {
        receiveId: groupId,
        type: { not: 3 },
        sendId: { in: group.members },
      },
      _max: { createdAt: true },
    });
    for (const r of rows) {
      if (r._max.createdAt) lastSpoke.set(r.sendId, r._max.createdAt);
    }

    const list: GroupMemberItem[] = users.map((u) => ({
      user_id: u.uuid,
      uuid: u.uuid,
      nickname: u.nickname,
      avatar: u.avatar,
      is_owner: u.uuid === group.ownerId,
      joined_at: joinedAt.has(u.uuid) ? fmtDateTime(joinedAt.get(u.uuid) as Date) : "",
      last_message_at: lastSpoke.has(u.uuid) ? fmtDateTime(lastSpoke.get(u.uuid) as Date) : "",
    }));
    return ["success", list, 0];
  }

  async removeGroupMembers(
    userId: string,
    groupId: string,
    memberIds: string[],
  ): Promise<[string, number]> {
    const group = await this.db.groupInfo.findFirst({
      where: { uuid: groupId, deletedAt: null },
    });
    if (!group) return ["Internal Server Error", -1];
    if (group.ownerId !== userId) {
      return ["only the group owner can remove members", -2];
    }
    if (memberIds.includes(group.ownerId)) {
      return ["cannot remove the group owner", -2];
    }

    if (group.status !== 0) return ["group unavailable", -2];
    await this.memberships.removeMembers(groupId, memberIds, ContactKicked);
    return ["members removed", 0];
  }

  async getGroupInfoList(): Promise<[string, AdminGroupItem[] | null, number]> {
    const groups = await this.db.groupInfo.findMany();
    return [
      "success",
      groups.map((g) => ({
        group_id: g.uuid,
        name: g.name,
        member_cnt: g.memberCnt,
        owner_id: g.ownerId,
        avatar: g.avatar,
        status: g.status,
        is_deleted: g.deletedAt !== null,
      })),
      0,
    ];
  }

  async deleteGroups(uuidList: string[]): Promise<[string, number]> {
    const ids = [...new Set(uuidList)];
    if (!ids.length || !ids.every((id) => id.startsWith("G"))) return ["invalid groups", -2];
    const deletedAt = new Date();
    await this.db.$transaction(async (tx) => {
      const filter = { in: ids };
      await tx.groupInfo.updateMany({
        where: { uuid: filter, deletedAt: null },
        data: { deletedAt },
      });
      await tx.session.updateMany({
        where: { receiveId: filter, deletedAt: null },
        data: { deletedAt },
      });
      const where = { contactId: filter, deletedAt: null };
      await tx.userContact.updateMany({ where, data: { deletedAt } });
      await tx.contactApply.updateMany({ where, data: { deletedAt } });
    });
    for (const id of ids) {
      this.endCall(id);
      await this.sessions.invalidateSessionCacheByReceiver(id);
    }
    return ["groups deleted", 0];
  }

  async setGroupsStatus(uuidList: string[], status: number): Promise<[string, number]> {
    if (![0, 1].includes(status)) return ["invalid status", -2];
    if (!uuidList.length || !uuidList.every((id) => id.startsWith("G")))
      return ["invalid groups", -2];
    await this.db.groupInfo.updateMany({
      where: { uuid: { in: uuidList }, deletedAt: null },
      data: { status, updatedAt: new Date() },
    });
    // Visibility is filtered against current group state. Preserve read cursors
    // and session rows across a temporary suspension.
    for (const id of new Set(uuidList)) {
      if (status === GroupStatusDisable) this.endCall(id);
      await this.sessions.invalidateSessionCacheByReceiver(id);
    }
    return ["group status updated", 0];
  }
}
