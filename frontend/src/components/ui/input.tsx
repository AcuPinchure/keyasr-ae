import * as React from "react";
import { Eye, EyeOff, Search } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

/** DESIGN-SYSTEM §8.2 — 32px 高，hairline 邊框，focus-visible 才出 ring。 */
const inputBase = cn(
  "flex h-8 w-full rounded-md border-0.5 border-border-button bg-bg-input px-3 py-2",
  "outline-none text-sm text-text-primary placeholder:text-text-disabled",
  "file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground",
  "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-primary",
  "disabled:cursor-not-allowed disabled:opacity-50 transition-colors",
);

/** 平台一律關掉原生的數字微調鈕。 */
const numberInputExtras =
  "[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none";

/** `prefix` 在 HTML 上是 string 屬性，這裡覆寫成 slot。 */
export interface InputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "prefix"> {
  /** 輸入框前方的固定內容（單位、圖示）。 */
  prefix?: React.ReactNode;
  /** 輸入框後方的固定內容。 */
  suffix?: React.ReactNode;
  /** `type="password"` 時顯示眼睛切換鈕，預設開啟。 */
  revealable?: boolean;
  /** 包在外層容器上的 class（prefix/suffix 存在時才有外層）。 */
  wrapperClassName?: string;
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    className,
    wrapperClassName,
    type = "text",
    prefix,
    suffix,
    revealable = true,
    ...props
  },
  ref,
) {
  const { t } = useTranslation();
  const [revealed, setRevealed] = React.useState(false);

  const isPassword = type === "password";
  const showReveal = isPassword && revealable && !props.disabled;
  const resolvedType = isPassword && revealed ? "text" : type;

  const control = (
    <input
      type={resolvedType}
      className={cn(
        inputBase,
        type === "number" && numberInputExtras,
        prefix && "ps-0",
        (suffix || showReveal) && "pe-0",
        className,
      )}
      ref={ref}
      {...props}
    />
  );

  if (!prefix && !suffix && !showReveal) return control;

  return (
    <div
      className={cn(
        "relative flex h-8 w-full items-center rounded-md border-0.5 border-border-button bg-bg-input",
        "text-sm text-text-primary transition-colors",
        "focus-within:ring-1 focus-within:ring-accent-primary",
        props.disabled && "cursor-not-allowed opacity-50",
        wrapperClassName,
      )}
    >
      {prefix ? (
        <span className="pointer-events-none flex shrink-0 items-center ps-3 text-text-secondary">
          {prefix}
        </span>
      ) : null}

      <input
        type={resolvedType}
        className={cn(
          "h-full w-full min-w-0 rounded-md border-0 bg-transparent px-3 py-2 outline-none",
          "text-sm text-text-primary placeholder:text-text-disabled",
          "focus-visible:outline-none focus-visible:ring-0",
          "disabled:cursor-not-allowed",
          type === "number" && numberInputExtras,
          className,
        )}
        ref={ref}
        {...props}
      />

      {showReveal ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={t(revealed ? "auth.hidePassword" : "auth.showPassword")}
          onClick={() => setRevealed((v) => !v)}
          className={cn(
            "end-1 flex size-7 shrink-0 items-center justify-center rounded-sm text-text-secondary",
            "transition-colors hover:text-text-primary focus-visible:text-text-primary",
          )}
        >
          {revealed ? (
            <EyeOff className="size-[1em]" />
          ) : (
            <Eye className="size-[1em]" />
          )}
        </button>
      ) : null}

      {suffix ? (
        <span className="flex shrink-0 items-center pe-3 text-text-secondary">
          {suffix}
        </span>
      ) : null}
    </div>
  );
});

export { Input, inputBase };

export interface SearchInputProps extends Omit<InputProps, "prefix" | "type"> {}

/** 前置 Search 圖示的搜尋框（DESIGN-SYSTEM §8.2 的 derivative）。 */
export const SearchInput = React.forwardRef<HTMLInputElement, SearchInputProps>(
  function SearchInput({ className, wrapperClassName, ...props }, ref) {
    return (
      <Input
        ref={ref}
        type="search"
        className={cn("ps-1", className)}
        wrapperClassName={wrapperClassName}
        prefix={<Search className="me-1 size-[1em]" aria-hidden />}
        {...props}
      />
    );
  },
);
