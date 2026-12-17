import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * DESIGN-SYSTEM §8.3。
 * `text-base md:text-sm` 是 iOS 的防自動縮放技巧（16px 以下的輸入框會觸發縮放），保留。
 */
const textareaBase = cn(
  "flex min-h-[80px] w-full bg-bg-input rounded-md border border-border-button px-3 py-2",
  "text-base ring-offset-background placeholder:text-text-disabled",
  "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-primary focus-visible:ring-offset-2",
  "disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
);

export interface AutoSizeConfig {
  minRows?: number;
  maxRows?: number;
}

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** 傳 true 用預設 { minRows: 1 }，或自行指定行數範圍。 */
  autoSize?: boolean | AutoSizeConfig;
}

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  function Textarea({ className, autoSize, onChange, style, ...props }, ref) {
    const innerRef = React.useRef<HTMLTextAreaElement | null>(null);

    const setRefs = React.useCallback(
      (node: HTMLTextAreaElement | null) => {
        innerRef.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      },
      [ref],
    );

    const config: AutoSizeConfig | null = autoSize
      ? typeof autoSize === "object"
        ? autoSize
        : {}
      : null;

    const resize = React.useCallback(() => {
      const el = innerRef.current;
      if (!el || !config) return;

      // rAF 而不是 setTimeout(0)：DESIGN-SYSTEM §11
      requestAnimationFrame(() => {
        const computed = window.getComputedStyle(el);
        const lineHeight = parseFloat(computed.lineHeight) || 20;
        const paddingY =
          parseFloat(computed.paddingTop) + parseFloat(computed.paddingBottom);
        const borderY =
          parseFloat(computed.borderTopWidth) + parseFloat(computed.borderBottomWidth);

        el.style.height = "auto";
        let next = el.scrollHeight + borderY;

        if (config.minRows) {
          next = Math.max(next, config.minRows * lineHeight + paddingY + borderY);
        }
        if (config.maxRows) {
          const max = config.maxRows * lineHeight + paddingY + borderY;
          if (next > max) {
            next = max;
            el.style.overflowY = "auto";
          } else {
            el.style.overflowY = "hidden";
          }
        }
        el.style.height = `${next}px`;
      });
    }, [config]);

    React.useLayoutEffect(() => {
      if (config) resize();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [props.value, config?.minRows, config?.maxRows]);

    return (
      <textarea
        className={cn(textareaBase, config && "resize-none", className)}
        ref={setRefs}
        style={style}
        onChange={(event) => {
          onChange?.(event);
          if (config) resize();
        }}
        {...props}
      />
    );
  },
);

export { Textarea, textareaBase };
