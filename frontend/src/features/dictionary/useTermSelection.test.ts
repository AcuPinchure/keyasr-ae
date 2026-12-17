import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useTermSelection } from "./useTermSelection";

describe("useTermSelection", () => {
  it("toggles single ids", () => {
    const { result } = renderHook(() => useTermSelection(["a", "b"]));
    act(() => result.current.toggle("a"));
    expect(result.current.isSelected("a")).toBe(true);
    act(() => result.current.toggle("a"));
    expect(result.current.selected.size).toBe(0);
  });

  it("selects a shift range from the last toggled id", () => {
    const ids = ["a", "b", "c", "d"];
    const { result } = renderHook(() => useTermSelection(ids));
    act(() => result.current.toggle("a"));
    act(() => result.current.toggle("d", { shift: true }));
    expect([...result.current.selected].sort()).toEqual(["a", "b", "c", "d"]);
  });

  it("selectAll selects only the visible ids; clear empties", () => {
    const { result, rerender } = renderHook(({ ids }) => useTermSelection(ids), {
      initialProps: { ids: ["a", "b", "c"] },
    });
    rerender({ ids: ["b", "c"] });
    act(() => result.current.selectAll());
    expect([...result.current.selected].sort()).toEqual(["b", "c"]);
    act(() => result.current.clear());
    expect(result.current.selected.size).toBe(0);
  });

  it("prunes ids that drop out of the visible list", () => {
    const { result, rerender } = renderHook(({ ids }) => useTermSelection(ids), {
      initialProps: { ids: ["a", "b", "c"] },
    });
    act(() => result.current.selectAll());
    rerender({ ids: ["b"] });
    expect([...result.current.selected]).toEqual(["b"]);
    rerender({ ids: ["a", "b", "c"] });
    expect([...result.current.selected]).toEqual(["b"]);
  });
});
