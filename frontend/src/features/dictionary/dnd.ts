import { KeyboardSensor, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";

/** 成員編輯器的兩側。 */
export type DragSide = "pool" | "members";

/** 拖的是已選取的列 → 整批；否則只有這一列。 */
export function resolveDragIds(activeTermId: string, selected: ReadonlySet<string>): string[] {
  return selected.has(activeTermId) ? [...selected] : [activeTermId];
}

export const termDragId = (id: string, side?: DragSide) =>
  side ? `term:${side}:${id}` : `term:${id}`;
export const groupDropId = (id: string) => `group:${id}`;
export const POOL_DROP_ID = "zone:pool";
export const MEMBERS_DROP_ID = "zone:members";

export type DropTarget = { kind: "group"; id: string } | { kind: "pool" } | { kind: "members" };

export function parseDropTarget(overId: string | number | null | undefined): DropTarget | null {
  if (typeof overId !== "string") return null;
  if (overId === POOL_DROP_ID) return { kind: "pool" };
  if (overId === MEMBERS_DROP_ID) return { kind: "members" };
  if (overId.startsWith("group:") && overId.length > "group:".length) {
    return { kind: "group", id: overId.slice("group:".length) };
  }
  return null;
}

/** 拖曳 6px 後才啟動，這樣核取方塊與就地編輯的點擊不受影響；鍵盤可拖。 */
export function useDictionarySensors() {
  return useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor),
  );
}
