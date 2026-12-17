import * as React from "react";

/**
 * jsdom 裡 Radix Popper 會卡住事件迴圈（見 DictionaryPage.test 對 DropdownMenu 的說明）。
 * 這個簡單的開關版本只用在測試：`vi.mock("@/components/ui/popover", () => import("@/test/mockPopover"))`。
 */
const Ctx = React.createContext<{ open: boolean; toggle: () => void }>({
  open: false,
  toggle: () => {},
});

export function Popover({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  return <Ctx.Provider value={{ open, toggle: () => setOpen((v) => !v) }}>{children}</Ctx.Provider>;
}

export function PopoverTrigger({ children }: { children: React.ReactElement }) {
  const { toggle } = React.useContext(Ctx);
  return React.cloneElement(children, { onClick: toggle });
}

export function PopoverContent({ children }: { children: React.ReactNode }) {
  const { open } = React.useContext(Ctx);
  return open ? <div>{children}</div> : null;
}
