import { cn } from "@/lib/utils";

export function FilterChip({
  active,
  onClick,
  testId,
  children,
}: {
  active: boolean;
  onClick: () => void;
  testId?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "h-7 rounded-full border-0.5 px-3 text-xs transition-colors",
        active
          ? "border-accent-primary bg-accent-primary/10 text-accent-primary"
          : "border-border-button text-text-secondary hover:bg-border-button hover:text-text-primary",
      )}
    >
      {children}
    </button>
  );
}
