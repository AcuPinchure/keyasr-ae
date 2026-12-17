import { Skeleton } from "@/components/ui/skeleton";

/** 結果頁首次載入：標頭 + 8 個句子區塊 + 側欄骨架（LAYOUT §7）。 */
export function JobDetailSkeleton() {
  return (
    <article
      className="flex size-full min-h-0 flex-col"
      aria-busy="true"
      data-testid="job-detail"
    >
      <header className="flex items-center gap-3 border-b-0.5 border-border-button px-5 py-4">
        <Skeleton className="h-8 w-16" />
        <Skeleton className="h-6 w-56" />
        <Skeleton className="h-6 w-[75px] rounded-full" />
        <span className="flex-1" />
        <Skeleton className="h-8 w-8" />
        <Skeleton className="h-8 w-36" />
      </header>

      <div className="flex min-h-0 flex-1 lg:items-stretch">
        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-3 border-b-0.5 border-border-button px-5 py-3">
            <Skeleton className="h-8 w-[320px]" />
            <span className="flex-1" />
            <Skeleton className="h-4 w-16" />
          </div>
          <div className="min-h-0 flex-1 overflow-hidden px-5 pt-2">
            {Array.from({ length: 8 }).map((_, index) => (
              <div key={index} className="px-3 py-3.5">
                <div className="flex items-center gap-2.5">
                  <Skeleton className="h-3 w-14" />
                  <Skeleton className="h-5 w-24 rounded-full" />
                </div>
                <Skeleton className="mt-2.5 h-4 w-[70%]" />
              </div>
            ))}
          </div>
        </section>

        <aside className="hidden w-[240px] shrink-0 border-l-0.5 border-border-button px-5 pt-4 lg:block 2xl:w-[280px]">
          <Skeleton className="h-4 w-16" />
          <div className="mt-4 space-y-3">
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={index} className="h-4 w-full" />
            ))}
          </div>
          <Skeleton className="mt-6 h-4 w-20" />
          <div className="mt-4 space-y-2">
            {Array.from({ length: 3 }).map((_, index) => (
              <Skeleton key={index} className="h-6 w-full" />
            ))}
          </div>
        </aside>
      </div>
    </article>
  );
}
