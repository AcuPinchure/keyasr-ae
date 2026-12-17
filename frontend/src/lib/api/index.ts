import * as auth from "./auth";
import * as dictionary from "./dictionary";
import * as exportApi from "./export";
import * as jobs from "./jobs";
import * as openrouterKey from "./openrouterKey";
import * as pricing from "./pricing";
import * as transcripts from "./transcripts";
import * as users from "./users";

/**
 * 單一入口：`import { api } from "@/lib/api"` → `api.jobs.list(...)`。
 * 也可以只 import 需要的模組：`import * as jobsApi from "@/lib/api/jobs"`。
 */
export const api = {
  auth,
  users,
  openrouterKey,
  pricing,
  dictionary,
  jobs,
  transcripts,
  export: exportApi,
} as const;

export { queryKeys } from "./queryKeys";
export {
  ApiError,
  isApiError,
  NETWORK_ERROR_CODE,
  setAccessToken,
  getAccessToken,
  setRefreshToken,
  getRefreshToken,
  clearTokens,
  setUnauthorizedHandler,
  saveBlob,
  REFRESH_TOKEN_STORAGE_KEY,
} from "./client";

export type { Page, Order, Role, UserRef } from "./schemas";
export type { Me, AuthUser, TokenResponse } from "./auth";
export type { User, ListUsersQuery, CreateUserRequest, UpdateUserRequest } from "./users";
export type { OpenRouterKey, KeyStatus } from "./openrouterKey";
export type { DictionaryTerm, DictionaryGroup, AddTermsResult } from "./dictionary";
export type {
  Job,
  JobStatus,
  JobStatusItem,
  JobError,
  UploadState,
  ListJobsQuery,
  CreateJobRequest,
  CreateJobResponse,
  ChunkAck,
} from "./jobs";
export type {
  Transcript,
  Segment,
  Speaker,
  SegmentUpdate,
  BulkSegmentsResponse,
} from "./transcripts";
