import { useCallback, useEffect, useMemo, useRef, useState } from "react";

/**
 * 詞彙表格的多選。`visibleIds` 是目前篩選後的順序：
 * Shift+點選從上次點的列選到這一列；全選只作用於可見列；
 * 離開可見範圍的 id 會被剔除。
 */
export function useTermSelection(visibleIds: string[]) {
  const [raw, setRaw] = useState<ReadonlySet<string>>(new Set());
  const lastToggled = useRef<string | null>(null);

  const selected = useMemo(() => {
    const visible = new Set(visibleIds);
    return new Set([...raw].filter((id) => visible.has(id)));
  }, [raw, visibleIds]);

  // 真的把離開可見範圍的 id 從 state 拿掉，避免回到篩選範圍時又自動被選取
  useEffect(() => {
    if (selected.size !== raw.size) setRaw(selected);
  }, [selected, raw]);

  const toggle = useCallback(
    (id: string, opts: { shift?: boolean } = {}) => {
      const anchor = lastToggled.current;
      const from = anchor ? visibleIds.indexOf(anchor) : -1;
      const to = visibleIds.indexOf(id);
      lastToggled.current = id;

      setRaw(() => {
        const next = new Set(selected);
        if (opts.shift && from >= 0 && to >= 0) {
          const [lo, hi] = from < to ? [from, to] : [to, from];
          for (const rangeId of visibleIds.slice(lo, hi + 1)) next.add(rangeId);
        } else if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
        return next;
      });
    },
    [selected, visibleIds],
  );

  const selectAll = useCallback(() => setRaw(new Set(visibleIds)), [visibleIds]);
  const clear = useCallback(() => {
    lastToggled.current = null;
    setRaw(new Set());
  }, []);
  /** 直接指定選取（例如批次刪除失敗後還原）。 */
  const select = useCallback((ids: string[]) => setRaw(new Set(ids)), []);
  const isSelected = useCallback((id: string) => selected.has(id), [selected]);

  return { selected, toggle, selectAll, clear, select, isSelected };
}
