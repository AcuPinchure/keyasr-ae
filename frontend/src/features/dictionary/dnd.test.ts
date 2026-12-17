import { describe, expect, it } from "vitest";

import {
  groupDropId,
  MEMBERS_DROP_ID,
  parseDropTarget,
  POOL_DROP_ID,
  resolveDragIds,
  termDragId,
} from "./dnd";

describe("resolveDragIds", () => {
  it("drags the whole selection when the dragged row is selected", () => {
    expect(resolveDragIds("a", new Set(["a", "b", "c"])).sort()).toEqual(["a", "b", "c"]);
  });

  it("drags only the row when it is not selected", () => {
    expect(resolveDragIds("z", new Set(["a", "b"]))).toEqual(["z"]);
    expect(resolveDragIds("z", new Set())).toEqual(["z"]);
  });
});

describe("drag and drop ids", () => {
  it("builds distinct draggable ids per side", () => {
    expect(termDragId("1")).toBe("term:1");
    expect(termDragId("1", "pool")).not.toBe(termDragId("1", "members"));
  });

  it("parses each drop target kind", () => {
    expect(parseDropTarget(groupDropId("g1"))).toEqual({ kind: "group", id: "g1" });
    expect(parseDropTarget(POOL_DROP_ID)).toEqual({ kind: "pool" });
    expect(parseDropTarget(MEMBERS_DROP_ID)).toEqual({ kind: "members" });
  });

  it("returns null for anything else", () => {
    expect(parseDropTarget(null)).toBeNull();
    expect(parseDropTarget(undefined)).toBeNull();
    expect(parseDropTarget("term:1")).toBeNull();
    expect(parseDropTarget("group:")).toBeNull();
    expect(parseDropTarget(5)).toBeNull();
  });
});
