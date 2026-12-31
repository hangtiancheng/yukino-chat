import { expect, it, vi } from "vitest";
import { CacheService } from "../src/cache/cache-service.js";
import { createPrismaClient } from "../src/database/prisma.js";
import { SessionService } from "../src/services/session-service.js";

function setup() {
  const session = { findFirst: vi.fn(), update: vi.fn(), create: vi.fn(), updateMany: vi.fn() };
  const db = Object.assign(createPrismaClient(), {
    session,
    userContact: { findFirst: vi.fn().mockResolvedValue({ status: 0 }) },
    userInfo: { findFirst: vi.fn().mockResolvedValue({ nickname: "rico", avatar: "new" }) },
    message: { findFirst: vi.fn(), count: vi.fn().mockResolvedValue(0) },
  });
  const cache = Object.assign(new CacheService(), {
    getSessionList: vi.fn(),
    deleteSessionList: vi.fn(),
  });
  const service = new SessionService(db, cache);
  return { service, session, cache, db };
}

it("prefers an active conversation over a deleted one when messages arrive", async () => {
  const { service, session } = setup();
  session.findFirst.mockResolvedValue({ uuid: "active", deletedAt: null });
  await service.ensurePeerSession("U1", "U2");
  expect(session.findFirst).toHaveBeenCalledWith({
    where: { sendId: "U1", receiveId: "U2" },
    orderBy: [
      { deletedAt: { sort: "desc", nulls: "first" } },
      { createdAt: "desc" },
      { id: "desc" },
    ],
  });
  expect(session.update).not.toHaveBeenCalled();
  expect(session.create).not.toHaveBeenCalled();
});

it("reopens the deleted conversation with the current profile", async () => {
  const { service, session, cache } = setup();
  session.findFirst.mockResolvedValue({ uuid: "S1", deletedAt: new Date(), avatar: "old" });
  session.update.mockResolvedValue({ uuid: "S1" });
  expect(await service.openSession("U1", "U2")).toEqual(["session created", "S1", 0]);
  expect(session.update).toHaveBeenCalledWith({
    where: { uuid: "S1" },
    data: { deletedAt: null, receiveName: "rico", avatar: "new" },
  });
  expect(cache.deleteSessionList).toHaveBeenCalledWith("U1");
});

it("merges cached duplicates by peer and preserves the latest read time", async () => {
  const { service, cache, db } = setup();
  const current = {
    uuid: "S2",
    receiveId: "U2",
    receiveName: "rico",
    avatar: "new",
    createdAtMs: 20,
    lastReadAtMs: null,
  };
  cache.getSessionList.mockResolvedValue([
    current,
    { ...current, uuid: "S1", avatar: "old", createdAtMs: 10, lastReadAtMs: 30 },
    { ...current, uuid: "S3", receiveId: "U3" },
  ]);
  const [, rows] = await service.getUserSessionList("U1");
  expect(rows).toMatchObject([{ user_id: "U2", avatar: "new" }, { user_id: "U3" }]);
  expect(db.message.count).toHaveBeenCalledWith({
    where: expect.objectContaining({ sendId: "U2", createdAt: { gt: new Date(30) } }),
  });
});

it("hides all active duplicates when the owner deletes the conversation", async () => {
  const { service, session } = setup();
  session.findFirst.mockResolvedValue({ sendId: "U1", receiveId: "U2" });
  await service.deleteSession("U1", "S1");
  expect(session.updateMany).toHaveBeenCalledWith({
    where: { sendId: "U1", receiveId: "U2", deletedAt: null },
    data: { deletedAt: expect.any(Date) },
  });
});

it("coalesces concurrent opens and rechecks access on later opens", async () => {
  const { service, session, db } = setup();
  session.findFirst.mockResolvedValue(null);
  session.create.mockResolvedValue({ uuid: "S1" });
  const results = await Promise.all(
    Array.from({ length: 8 }, () => service.openSession("U1", "U2")),
  );
  expect(results.every(([, id, code]) => id === "S1" && code === 0)).toBe(true);
  expect(session.create).toHaveBeenCalledTimes(1);
  db.userContact.findFirst.mockResolvedValue(null);
  expect((await service.openSession("U1", "U2"))[2]).toBe(-2);
});
