import type { ListJobsQuery } from "./jobs";
import type { ListUsersQuery } from "./users";
import type { TranscriptQuery } from "./transcripts";

/**
 * react-query 的 key 工廠。所有 key 集中在這裡，讓 invalidate 有單一來源。
 *
 * 用法：
 *   useQuery({ queryKey: queryKeys.jobs.list(filters), queryFn: ... })
 *   queryClient.invalidateQueries({ queryKey: queryKeys.jobs.all })
 */
export const queryKeys = {
  auth: {
    all: ["auth"] as const,
    me: () => ["auth", "me"] as const,
  },
  openrouterKey: {
    all: ["openrouterKey"] as const,
    mine: () => ["openrouterKey", "mine"] as const,
    status: () => ["openrouterKey", "status"] as const,
  },
  pricing: {
    current: () => ["pricing"] as const,
  },
  dictionary: {
    all: ["dictionary"] as const,
    terms: () => ["dictionary", "terms"] as const,
    groups: () => ["dictionary", "groups"] as const,
  },
  users: {
    all: ["users"] as const,
    list: (query: ListUsersQuery = {}) => ["users", "list", query] as const,
    detail: (id: string) => ["users", "detail", id] as const,
  },
  jobs: {
    all: ["jobs"] as const,
    list: (query: ListJobsQuery = {}) => ["jobs", "list", query] as const,
    detail: (id: string) => ["jobs", "detail", id] as const,
    /** 批次輪詢；ids 已排序以確保 key 穩定。 */
    status: (ids: string[]) => ["jobs", "status", [...ids].sort()] as const,
  },
  transcripts: {
    all: ["transcripts"] as const,
    detail: (jobId: string, query: TranscriptQuery = {}) =>
      ["transcripts", jobId, query] as const,
  },
} as const;
