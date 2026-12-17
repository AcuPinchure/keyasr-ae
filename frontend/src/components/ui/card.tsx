import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * DESIGN-SYSTEM §8.5。每個部件都吃 `as` prop — 列表卡片渲染成 `<article>`，
 * 讓列表語意正確。
 */

type AsProp = { as?: React.ElementType };

type CardPartProps = React.HTMLAttributes<HTMLElement> & AsProp;

const Card = React.forwardRef<HTMLElement, CardPartProps>(function Card(
  { className, as: Comp = "div", ...props },
  ref,
) {
  return (
    <Comp
      ref={ref}
      className={cn(
        "rounded-lg border-0.5 border-border-button shadow-sm bg-bg-input transition-shadow",
        className,
      )}
      {...props}
    />
  );
});

const CardHeader = React.forwardRef<HTMLElement, CardPartProps>(function CardHeader(
  { className, as: Comp = "div", ...props },
  ref,
) {
  return (
    <Comp
      ref={ref}
      className={cn("flex flex-col space-y-1.5 p-6", className)}
      {...props}
    />
  );
});

const CardTitle = React.forwardRef<HTMLElement, CardPartProps>(function CardTitle(
  { className, as: Comp = "h3", ...props },
  ref,
) {
  return (
    <Comp
      ref={ref}
      className={cn("text-2xl leading-normal font-medium", className)}
      {...props}
    />
  );
});

const CardDescription = React.forwardRef<HTMLElement, CardPartProps>(
  function CardDescription({ className, as: Comp = "p", ...props }, ref) {
    return (
      <Comp
        ref={ref}
        className={cn("text-sm text-text-secondary", className)}
        {...props}
      />
    );
  },
);

const CardContent = React.forwardRef<HTMLElement, CardPartProps>(
  function CardContent({ className, as: Comp = "div", ...props }, ref) {
    return (
      <Comp ref={ref} className={cn("p-6 pt-0 transition-shadow", className)} {...props} />
    );
  },
);

const CardFooter = React.forwardRef<HTMLElement, CardPartProps>(function CardFooter(
  { className, as: Comp = "div", ...props },
  ref,
) {
  return (
    <Comp ref={ref} className={cn("flex items-center p-6 pt-0", className)} {...props} />
  );
});

export { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter };
