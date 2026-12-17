import { CHECKSUM_MAX_BYTES } from "./uploadConstants";

/**
 * 整檔 SHA-256（API.md §5.3 的 `checksum_sha256`，選填但強烈建議）。
 *
 * `crypto.subtle.digest` 只有一次性的介面，沒有串流版本，所以大檔一律跳過 —
 * 把 5 GB 讀進記憶體只為了算一個雜湊並不划算。演算失敗也回 null，
 * 讓上傳照樣完成（伺服器端仍會檢查分塊是否齊全）。
 */
export async function sha256Hex(blob: Blob): Promise<string | null> {
  if (blob.size > CHECKSUM_MAX_BYTES) return null;

  const subtle = globalThis.crypto?.subtle;
  if (!subtle?.digest) return null;

  try {
    const buffer = await readArrayBuffer(blob);
    const digest = await subtle.digest("SHA-256", buffer);
    return toHex(new Uint8Array(digest));
  } catch {
    return null;
  }
}

/** `Blob.arrayBuffer()` 在舊 Safari（與 jsdom）沒有，退回 FileReader。 */
export function readArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") return blob.arrayBuffer();

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsArrayBuffer(blob);
  });
}

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}
