/**
 * 上傳頁的常數（API.md §5 / §12）。
 *
 * 這些值在後端也有一份（`ALLOWED_MIME_TYPES` / `MAX_UPLOAD_BYTES`）。前端這份只是「先擋一手」的體貼，
 * 真正的把關一律在後端。
 */

/** API.md §12 的 `ALLOWED_MIME_TYPES` 預設值。 */
export const ALLOWED_MIME_TYPES = [
  "audio/mpeg",
  "audio/mp4",
  "audio/aac",
  "audio/wav",
  "audio/x-wav",
  "audio/flac",
  "audio/ogg",
  "audio/webm",
  "video/mp4",
  "video/quicktime",
  "video/x-matroska",
  "video/webm",
] as const;

/**
 * 副檔名 → mime。
 * 瀏覽器對 `.m4a` / `.mkv` / `.flac` 常常給空字串或自創型態（`audio/x-m4a`），
 * 那會讓後端直接回 `415`，所以這裡按副檔名補正。
 */
export const EXTENSION_MIME_TYPES: Record<string, string> = {
  mp3: "audio/mpeg",
  mpga: "audio/mpeg",
  m4a: "audio/mp4",
  m4b: "audio/mp4",
  aac: "audio/aac",
  wav: "audio/wav",
  wave: "audio/wav",
  flac: "audio/flac",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  weba: "audio/webm",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  qt: "video/quicktime",
  mkv: "video/x-matroska",
  webm: "video/webm",
};

/** `<input accept>` 用；副檔名比 mime 可靠。 */
export const ACCEPT_ATTRIBUTE = [
  ...ALLOWED_MIME_TYPES,
  ...Object.keys(EXTENSION_MIME_TYPES).map((ext) => `.${ext}`),
].join(",");

/** API.md §12 `MAX_UPLOAD_BYTES` 預設 5 GB。 */
export const MAX_UPLOAD_BYTES = 5_368_709_120;

/** LAYOUT §5.4：同時最多 3 條連線。 */
export const MAX_CONCURRENT_CHUNKS = 3;

/** 單一分塊失敗時的重試間隔（指數退避）。 */
export const CHUNK_RETRY_DELAYS_MS = [500, 1000, 2000];

/** 超過這個大小就不算 checksum — 整檔讀進記憶體不划算。 */
export const CHECKSUM_MAX_BYTES = 512 * 1024 * 1024;

/**
 * `ceil(分鐘) × 單價`（DB.md §5.2 的前端近似）。
 * 單價來自 `GET /pricing`；尚未載入（null）或時長未知則回 null。
 */
export function estimateUsd(
  durationMs: number | null | undefined,
  usdPerMinute: number | null,
): number | null {
  if (usdPerMinute === null || !Number.isFinite(usdPerMinute)) return null;
  if (durationMs === null || durationMs === undefined || !Number.isFinite(durationMs)) {
    return null;
  }
  if (durationMs <= 0) return 0;
  return Math.ceil(durationMs / 60_000) * usdPerMinute;
}

export function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot < 0 || dot === filename.length - 1) return "";
  return filename.slice(dot + 1).toLowerCase();
}

/**
 * 決定要送給後端的 `mime_type`。
 * 檔案自報的型態不在允許清單內時改看副檔名；都對不上就回 null（不支援）。
 */
export function resolveMimeType(file: File): string | null {
  const reported = (file.type || "").toLowerCase();
  if ((ALLOWED_MIME_TYPES as readonly string[]).includes(reported)) return reported;
  return EXTENSION_MIME_TYPES[extensionOf(file.name)] ?? null;
}

export function isVideoMime(mimeType: string): boolean {
  return mimeType.startsWith("video/");
}

/** 語言選項（LAYOUT §5.4）。標籤是各語言的自稱，兩個語系下都一樣。 */
export const LANGUAGE_OPTIONS: Array<{ value: string | null; label: string | null }> = [
  { value: null, label: null }, // 自動偵測 — 標籤由 i18n 提供
  { value: "zh-TW", label: "中文（繁體）" },
  { value: "en", label: "English" },
  { value: "ja", label: "日本語" },
];
