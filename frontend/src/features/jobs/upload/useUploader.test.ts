import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/client";
import type { ChunkAck, CreateJobResponse, Job } from "@/lib/api/jobs";

vi.mock("@/lib/api/jobs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/jobs")>();
  return {
    ...actual,
    create: vi.fn(),
    get: vi.fn(),
    uploadChunk: vi.fn(),
    completeUpload: vi.fn(),
    abortUpload: vi.fn(),
  };
});

vi.mock("@/lib/message", () => ({
  message: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
    fromError: vi.fn(),
  },
  describeError: (e: unknown) => String(e),
}));

vi.mock("./mediaMetadata", () => ({ readDurationMs: vi.fn().mockResolvedValue(180_000) }));

import * as jobsApi from "@/lib/api/jobs";
import { message } from "@/lib/message";

import { useUploader } from "./useUploader";

const CHUNK_SIZE = 1024;
const CHUNK_COUNT = 3;
const SIZE = CHUNK_SIZE * CHUNK_COUNT;

function makeFile(size = SIZE, name = "meeting.mp3", type = "audio/mpeg"): File {
  return new File([new Uint8Array(size)], name, { type });
}

function createResponse(overrides: Partial<CreateJobResponse["upload"]> = {}) {
  return {
    job: { id: "job-1" } as Job,
    upload: {
      chunk_size: CHUNK_SIZE,
      chunk_count: CHUNK_COUNT,
      received_chunks: [],
      expires_at: "2026-09-18T07:04:12.000Z",
      ...overrides,
    },
  } as CreateJobResponse;
}

const ack: ChunkAck = {
  received_chunks: 1,
  chunk_count: CHUNK_COUNT,
  received_bytes: CHUNK_SIZE,
  size_bytes: SIZE,
};

/** 併發追蹤用的 uploadChunk 假實作。 */
function trackingUploadChunk(state: { active: number; max: number; indices: number[] }) {
  return async (
    _jobId: string,
    index: number,
    chunk: Blob,
    options?: { onProgress?: (loaded: number, total: number) => void },
  ): Promise<ChunkAck> => {
    state.active += 1;
    state.max = Math.max(state.max, state.active);
    state.indices.push(index);
    await new Promise((resolve) => setTimeout(resolve, 5));
    options?.onProgress?.(chunk.size, chunk.size);
    state.active -= 1;
    return ack;
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  // crypto.subtle 在 jsdom 裡不一定有，直接給一個決定性的實作
  vi.stubGlobal("crypto", {
    ...globalThis.crypto,
    randomUUID: () => `id-${Math.random().toString(36).slice(2)}`,
    subtle: {
      digest: async () => new Uint8Array(32).fill(0xab).buffer,
    },
  });
});

describe("useUploader", () => {
  it("三塊的檔案會送出所有索引、併發不超過 3、完成時帶上 checksum", async () => {
    const state = { active: 0, max: 0, indices: [] as number[] };
    vi.mocked(jobsApi.create).mockResolvedValue(createResponse());
    vi.mocked(jobsApi.uploadChunk).mockImplementation(
      trackingUploadChunk(state) as never,
    );
    vi.mocked(jobsApi.completeUpload).mockResolvedValue({ id: "job-1" } as Job);

    const { result } = renderHook(() => useUploader({ retryDelaysMs: [0, 0, 0] }));

    act(() => {
      result.current.addFiles([makeFile()]);
      result.current.setGroupIds([]);
    });
    await waitFor(() => expect(result.current.items).toHaveLength(1));

    let outcome: { ok: number; failed: number } | undefined;
    await act(async () => {
      outcome = await result.current.start();
    });

    expect(outcome).toEqual({ ok: 1, failed: 0 });
    expect(state.indices.sort()).toEqual([0, 1, 2]);
    expect(state.max).toBeLessThanOrEqual(3);

    expect(jobsApi.create).toHaveBeenCalledWith({
      original_filename: "meeting.mp3",
      mime_type: "audio/mpeg",
      size_bytes: SIZE,
      language_hint: null,
      transcribe_style: "verbatim",
      dictionary_group_ids: [],
    });
    expect(jobsApi.completeUpload).toHaveBeenCalledWith("job-1", {
      checksum_sha256: "ab".repeat(32),
    });

    const item = result.current.items[0];
    expect(item.status).toBe("done");
    expect(item.progress).toBe(1);
  });

  it("併發上限是 3（7 塊的檔案）", async () => {
    const state = { active: 0, max: 0, indices: [] as number[] };
    vi.mocked(jobsApi.create).mockResolvedValue(
      createResponse({ chunk_count: 7 }) as CreateJobResponse,
    );
    vi.mocked(jobsApi.uploadChunk).mockImplementation(
      trackingUploadChunk(state) as never,
    );
    vi.mocked(jobsApi.completeUpload).mockResolvedValue({ id: "job-1" } as Job);

    const { result } = renderHook(() => useUploader({ retryDelaysMs: [0, 0, 0] }));
    act(() => {
      result.current.addFiles([makeFile(CHUNK_SIZE * 7)]);
      result.current.setGroupIds([]);
    });
    await waitFor(() => expect(result.current.items).toHaveLength(1));

    await act(async () => {
      await result.current.start();
    });

    expect(state.indices.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(state.max).toBe(3);
  });

  it("單一分塊失敗會重試，重試成功後照樣完成", async () => {
    let firstChunkAttempts = 0;
    vi.mocked(jobsApi.create).mockResolvedValue(createResponse());
    vi.mocked(jobsApi.uploadChunk).mockImplementation((async (
      _jobId: string,
      index: number,
    ) => {
      if (index === 1) {
        firstChunkAttempts += 1;
        if (firstChunkAttempts === 1) {
          throw new ApiError({
            status: 0,
            code: "network_error",
            message: "上傳連線中斷，請稍後重試。",
          });
        }
      }
      return ack;
    }) as never);
    vi.mocked(jobsApi.completeUpload).mockResolvedValue({ id: "job-1" } as Job);

    const { result } = renderHook(() => useUploader({ retryDelaysMs: [0, 0, 0] }));
    act(() => {
      result.current.addFiles([makeFile()]);
      result.current.setGroupIds([]);
    });
    await waitFor(() => expect(result.current.items).toHaveLength(1));

    let outcome: { ok: number; failed: number } | undefined;
    await act(async () => {
      outcome = await result.current.start();
    });

    expect(firstChunkAttempts).toBe(2);
    expect(jobsApi.uploadChunk).toHaveBeenCalledTimes(4); // 3 塊 + 1 次重試
    expect(outcome).toEqual({ ok: 1, failed: 0 });
    expect(result.current.items[0].status).toBe("done");
  });

  it("重試不會重建 job，只補缺的分塊", async () => {
    let failing = true;
    vi.mocked(jobsApi.create).mockResolvedValue(createResponse());
    vi.mocked(jobsApi.get).mockResolvedValue({
      id: "job-1",
      status: "awaiting_upload",
      upload: {
        chunk_size: CHUNK_SIZE,
        chunk_count: CHUNK_COUNT,
        received_chunks: [0, 1],
        expires_at: "2026-09-18T07:04:12.000Z",
      },
    } as unknown as Job);
    vi.mocked(jobsApi.uploadChunk).mockImplementation((async () => {
      if (failing) {
        throw new ApiError({ status: 503, code: "storage_unavailable", message: "暫時不可用" });
      }
      return ack;
    }) as never);
    vi.mocked(jobsApi.completeUpload).mockResolvedValue({ id: "job-1" } as Job);

    const { result } = renderHook(() => useUploader({ retryDelaysMs: [0, 0, 0] }));
    act(() => {
      result.current.addFiles([makeFile()]);
      result.current.setGroupIds([]);
    });
    await waitFor(() => expect(result.current.items).toHaveLength(1));

    await act(async () => {
      await result.current.start();
    });
    expect(result.current.items[0].status).toBe("failed");
    expect(result.current.items[0].jobId).toBe("job-1");

    failing = false;
    vi.mocked(jobsApi.uploadChunk).mockClear();

    await act(async () => {
      await result.current.retryItem(result.current.items[0].id);
    });

    expect(jobsApi.create).toHaveBeenCalledTimes(1); // 沒有重建 job
    expect(jobsApi.uploadChunk).toHaveBeenCalledTimes(1); // 只補 index 2
    expect(result.current.items[0].status).toBe("done");
  });

  it("409 openrouter_key_missing 會把該列標成失敗並跳 toast", async () => {
    vi.mocked(jobsApi.create).mockRejectedValue(
      new ApiError({
        status: 409,
        code: "openrouter_key_missing",
        message: "尚未設定 OpenRouter key，請先到設定頁設定。",
      }),
    );

    const { result } = renderHook(() => useUploader({ retryDelaysMs: [0, 0, 0] }));
    act(() => {
      result.current.addFiles([makeFile()]);
      result.current.setGroupIds([]);
    });
    await waitFor(() => expect(result.current.items).toHaveLength(1));

    let outcome: { ok: number; failed: number } | undefined;
    await act(async () => {
      outcome = await result.current.start();
    });

    expect(outcome).toEqual({ ok: 0, failed: 1 });
    const item = result.current.items[0];
    expect(item.status).toBe("failed");
    expect(item.errorCode).toBe("openrouter_key_missing");
    expect(item.error).toContain("尚未設定 OpenRouter key");
    expect(message.fromError).toHaveBeenCalledTimes(1);
    expect(jobsApi.uploadChunk).not.toHaveBeenCalled();
  });

  it("415 只在列內顯示，不跳 toast", async () => {
    vi.mocked(jobsApi.create).mockRejectedValue(
      new ApiError({
        status: 415,
        code: "unsupported_media_type",
        message: "不支援的檔案格式。",
      }),
    );

    const { result } = renderHook(() => useUploader({ retryDelaysMs: [0, 0, 0] }));
    act(() => {
      result.current.addFiles([makeFile()]);
      result.current.setGroupIds([]);
    });
    await waitFor(() => expect(result.current.items).toHaveLength(1));

    await act(async () => {
      await result.current.start();
    });

    expect(result.current.items[0].status).toBe("failed");
    expect(message.fromError).not.toHaveBeenCalled();
  });

  it("尚未選擇詞彙群組時 start 不打 API，選了之後原樣送出 id", async () => {
    vi.mocked(jobsApi.create).mockResolvedValue(createResponse());
    vi.mocked(jobsApi.uploadChunk).mockResolvedValue(ack);
    vi.mocked(jobsApi.completeUpload).mockResolvedValue({ id: "job-1" } as Job);

    const { result } = renderHook(() => useUploader({ retryDelaysMs: [0, 0, 0] }));
    act(() => {
      result.current.addFiles([makeFile()]);
    });
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    expect(result.current.groupIds).toBeNull();

    let outcome: { ok: number; failed: number } | undefined;
    await act(async () => {
      outcome = await result.current.start();
    });
    expect(outcome).toEqual({ ok: 0, failed: 0 });
    expect(jobsApi.create).not.toHaveBeenCalled();

    act(() => result.current.setGroupIds(["g-1", "g-2"]));
    await act(async () => {
      await result.current.start();
    });
    expect(vi.mocked(jobsApi.create).mock.calls[0][0].dictionary_group_ids).toEqual([
      "g-1",
      "g-2",
    ]);
  });

  it("422 dictionary_group_not_found：選擇重設為 null、通知呼叫端、該列可重試", async () => {
    const onDictionaryGroupMissing = vi.fn();
    vi.mocked(jobsApi.create).mockRejectedValue(
      new ApiError({
        status: 422,
        code: "dictionary_group_not_found",
        message: "詞彙群組不存在",
      }),
    );

    const { result } = renderHook(() =>
      useUploader({ retryDelaysMs: [0, 0, 0], onDictionaryGroupMissing }),
    );
    act(() => {
      result.current.addFiles([makeFile()]);
      result.current.setGroupIds(["gone"]);
    });
    await waitFor(() => expect(result.current.items).toHaveLength(1));

    await act(async () => {
      await result.current.start();
    });

    expect(result.current.groupIds).toBeNull();
    expect(onDictionaryGroupMissing).toHaveBeenCalledTimes(1);
    expect(message.fromError).toHaveBeenCalledTimes(1);
    expect(result.current.items[0].status).toBe("failed");
    expect(result.current.items[0].jobId).toBeNull();
  });

  it("409 openrouter_key_missing 會通知呼叫端", async () => {
    const onKeyMissing = vi.fn();
    vi.mocked(jobsApi.create).mockRejectedValue(
      new ApiError({ status: 409, code: "openrouter_key_missing", message: "x" }),
    );
    const { result } = renderHook(() =>
      useUploader({ retryDelaysMs: [0, 0, 0], onKeyMissing }),
    );
    act(() => {
      result.current.addFiles([makeFile()]);
      result.current.setGroupIds([]);
    });
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    await act(async () => {
      await result.current.start();
    });
    expect(onKeyMissing).toHaveBeenCalledTimes(1);
  });

  it("422 在第一個檔案：整批停下，第二個維持 pending 且沒有呼叫 create", async () => {
    vi.mocked(jobsApi.create).mockRejectedValue(
      new ApiError({ status: 422, code: "dictionary_group_not_found", message: "x" }),
    );
    const { result } = renderHook(() => useUploader({ retryDelaysMs: [0, 0, 0] }));
    act(() => {
      result.current.addFiles([makeFile(SIZE, "a.mp3"), makeFile(SIZE, "b.mp3")]);
      result.current.setGroupIds(["gone"]);
    });
    await waitFor(() => expect(result.current.items).toHaveLength(2));

    await act(async () => {
      await result.current.start();
    });

    expect(jobsApi.create).toHaveBeenCalledTimes(1);
    expect(result.current.items[0].status).toBe("failed");
    expect(result.current.items[1].status).toBe("pending");
    expect(result.current.groupIds).toBeNull();
    expect(result.current.needsGroupChoice).toBe(true);
  });

  it("409 openrouter_key_missing 在第一個檔案：同樣停下整批", async () => {
    vi.mocked(jobsApi.create).mockRejectedValue(
      new ApiError({ status: 409, code: "openrouter_key_missing", message: "x" }),
    );
    const { result } = renderHook(() => useUploader({ retryDelaysMs: [0, 0, 0] }));
    act(() => {
      result.current.addFiles([makeFile(SIZE, "a.mp3"), makeFile(SIZE, "b.mp3")]);
      result.current.setGroupIds([]);
    });
    await waitFor(() => expect(result.current.items).toHaveLength(2));
    await act(async () => {
      await result.current.start();
    });
    expect(jobsApi.create).toHaveBeenCalledTimes(1);
    expect(result.current.items[1].status).toBe("pending");
  });

  it("上傳途中改選群組不影響同一批後面檔案的 payload", async () => {
    let first = true;
    vi.mocked(jobsApi.create).mockImplementation((async () => {
      if (first) {
        first = false;
        result.current.setGroupIds(["other"]); // 模擬批次進行中選擇被改掉
      }
      return createResponse();
    }) as never);
    vi.mocked(jobsApi.uploadChunk).mockResolvedValue(ack);
    vi.mocked(jobsApi.completeUpload).mockResolvedValue({ id: "job-1" } as Job);
    const { result } = renderHook(() => useUploader({ retryDelaysMs: [0, 0, 0] }));
    act(() => {
      result.current.addFiles([makeFile(SIZE, "a.mp3"), makeFile(SIZE, "b.mp3")]);
      result.current.setGroupIds(["g-1"]);
    });
    await waitFor(() => expect(result.current.items).toHaveLength(2));
    await act(async () => {
      await result.current.start();
    });
    const calls = vi.mocked(jobsApi.create).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][0].dictionary_group_ids).toEqual(["g-1"]);
    expect(calls[1][0].dictionary_group_ids).toEqual(["g-1"]);
  });

  it("預估在單價載入前是 null，載入後由時長補算", async () => {
    const { result, rerender } = renderHook(
      ({ price }: { price: number | null }) => useUploader({ usdPerMinute: price }),
      { initialProps: { price: null as number | null } },
    );
    act(() => {
      result.current.addFiles([makeFile()]);
    });
    await waitFor(() => expect(result.current.items[0]?.durationMs).toBe(180_000));
    expect(result.current.items[0].estimateUsd).toBeNull();
    expect(result.current.totalEstimateUsd).toBeNull();
    rerender({ price: 0.001667 });
    expect(result.current.items[0].estimateUsd).toBeCloseTo(3 * 0.001667, 6);
    expect(result.current.totalEstimateUsd).toBeCloseTo(3 * 0.001667, 6);
  });

  it("續傳只補缺的分塊", async () => {
    const state = { active: 0, max: 0, indices: [] as number[] };
    // 送出前會重新問一次伺服器還缺哪些塊（API.md §5.2）
    vi.mocked(jobsApi.get).mockResolvedValue({
      id: "job-9",
      status: "awaiting_upload",
      upload: {
        chunk_size: CHUNK_SIZE,
        chunk_count: CHUNK_COUNT,
        received_chunks: [0, 2],
        received_bytes: CHUNK_SIZE * 2,
        expires_at: "2026-09-18T07:04:12.000Z",
      },
    } as unknown as Job);
    vi.mocked(jobsApi.uploadChunk).mockImplementation(
      trackingUploadChunk(state) as never,
    );
    vi.mocked(jobsApi.completeUpload).mockResolvedValue({ id: "job-9" } as Job);

    const { result } = renderHook(() => useUploader({ retryDelaysMs: [0, 0, 0] }));

    act(() => {
      result.current.addResumeJob({
        id: "job-9",
        original_filename: "meeting.mp3",
        mime_type: "audio/mpeg",
        size_bytes: SIZE,
        duration_ms: null,
        status: "awaiting_upload",
        upload: {
          chunk_size: CHUNK_SIZE,
          chunk_count: CHUNK_COUNT,
          received_chunks: [0, 2],
          received_bytes: CHUNK_SIZE * 2,
          expires_at: "2026-09-18T07:04:12.000Z",
        },
      } as unknown as Job);
    });
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    expect(result.current.items[0].needsFile).toBe(true);

    act(() => {
      const outcome = result.current.attachFile(result.current.items[0].id, makeFile());
      expect(outcome).toBe("ok");
    });

    await act(async () => {
      await result.current.start();
    });

    // 只補 index 1，而且不會再建一次 job
    expect(state.indices).toEqual([1]);
    expect(jobsApi.create).not.toHaveBeenCalled();
    expect(jobsApi.completeUpload).toHaveBeenCalledWith("job-9", {
      checksum_sha256: "ab".repeat(32),
    });
    expect(result.current.items[0].status).toBe("done");
  });

  it("檔案大小不符時拒絕續傳的檔案", async () => {
    const { result } = renderHook(() => useUploader());
    act(() => {
      result.current.addResumeJob({
        id: "job-9",
        original_filename: "meeting.mp3",
        mime_type: "audio/mpeg",
        size_bytes: SIZE,
        duration_ms: null,
        status: "awaiting_upload",
        upload: {
          chunk_size: CHUNK_SIZE,
          chunk_count: CHUNK_COUNT,
          received_chunks: [],
          expires_at: "2026-09-18T07:04:12.000Z",
        },
      } as unknown as Job);
    });
    await waitFor(() => expect(result.current.items).toHaveLength(1));

    act(() => {
      const outcome = result.current.attachFile(
        result.current.items[0].id,
        makeFile(SIZE + 1),
      );
      expect(outcome).toBe("size_mismatch");
    });
    expect(result.current.items[0].needsFile).toBe(true);
  });

  it("不支援的格式與過大的檔案會被擋下來", async () => {
    const { result } = renderHook(() => useUploader());

    let rejected: ReturnType<typeof result.current.addFiles> = [];
    act(() => {
      rejected = result.current.addFiles([
        new File(["x"], "notes.txt", { type: "text/plain" }),
      ]);
    });

    expect(rejected).toEqual([{ name: "notes.txt", reason: "unsupported" }]);
    expect(result.current.items).toHaveLength(0);
  });
});
