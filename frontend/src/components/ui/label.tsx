import * as React from "react";
import * as LabelPrimitive from "@radix-ui/react-label";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

/**
 * DESIGN-SYSTEM §8.10 — label 是**淡的**，深的是值本身。
 * `required` 是前導的紅色星號 pseudo-element，不是後綴。
 */
const labelVariants = cva(
  cn(
    "text-sm font-normal leading-none text-text-secondary",
    "peer-disabled:cursor-not-allowed peer-disabled:opacity-70",
  ),
  {
    variants: {
      required: {
        true: 'before:content-["*"] before:text-state-error before:me-1',
        false: "",
      },
    },
    defaultVariants: { required: false },
  },
);

export interface LabelProps
  extends React.ComponentPropsWithoutRef<typeof LabelPrimitive.Root>,
    VariantProps<typeof labelVariants> {}

const Label = React.forwardRef<
  React.ElementRef<typeof LabelPrimitive.Root>,
  LabelProps
>(function Label({ className, required, ...props }, ref) {
  return (
    <LabelPrimitive.Root
      ref={ref}
      className={cn(labelVariants({ required }), className)}
      {...props}
    />
  );
});

export { Label, labelVariants };
