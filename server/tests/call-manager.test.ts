import { describe, expect, it } from "vitest";
import { CallManager } from "../src/hub/call-manager.js";

describe("call manager", () => {
  it("derives room ids", () => {
    expect(CallManager.roomId("Uaaa", "Ubbb")).toBe("P:Uaaa:Ubbb");
    expect(CallManager.roomId("Ubbb", "Uaaa")).toBe("P:Uaaa:Ubbb");
    expect(CallManager.roomId("Uaaa", "G123")).toBe("G123");
  });

  it("tracks busy state across rooms", () => {
    const cm = new CallManager();
    expect(cm.join("P:a:b", "Ua")).toBe(true);
    expect(cm.isBusy("Ua")).toBe(true);
    expect(cm.join("P:a:c", "Ua")).toBe(false);
    expect(cm.join("P:a:b", "Ua")).toBe(true);
  });

  it.each(["Ua", "Ub"])("allows immediate redial after %s ends a direct call", (leaver) => {
    const cm = new CallManager();
    const room = CallManager.roomId("Ua", "Ub");
    cm.join(room, "Ua");
    cm.join(room, "Ub");
    expect(cm.leave(leaver)).toEqual([room, [leaver === "Ua" ? "Ub" : "Ua"]]);
    expect(cm.members(room)).toEqual([]);
    expect(cm.isBusy("Ua")).toBe(false);
    expect(cm.isBusy("Ub")).toBe(false);
    expect(cm.join(room, "Ua")).toBe(true);
    expect(cm.join(room, "Ub")).toBe(true);
  });

  it("returns remaining members on leave and dissolves empty rooms", () => {
    const cm = new CallManager();
    cm.join("room", "Ub");
    cm.join("room", "Ua");
    expect(cm.members("room")).toEqual(["Ua", "Ub"]);
    const [room, remaining] = cm.leave("Ua");
    expect(room).toBe("room");
    expect(remaining).toEqual(["Ub"]);
    expect(cm.isBusy("Ub")).toBe(true);
    cm.leave("Ub");
    expect(cm.members("room")).toEqual([]);
    expect(cm.inRoom("room", "Ub")).toBe(false);
  });

  it("leaving a user in no room is a no-op", () => {
    const cm = new CallManager();
    const [room, remaining] = cm.leave("ghost");
    expect(room).toBe("");
    expect(remaining).toEqual([]);
  });
});
