/**
 * 語者調色盤（LAYOUT §5.5.1：「圓點顏色依 `speaker.seq` 取自固定調色盤」）。
 *
 * 這是唯一一處顏色字面值的例外，理由與 §8.8 的狀態色票相同 —
 * 顏色由資料（seq）決定，無法事先寫成 Tailwind class，
 * 因此集中在這個模組，其他地方一律只呼叫 `speakerColor()`。
 * 前三個值取自品牌與狀態色（accent-primary / state-success / 紫），其餘為同亮度延伸。
 */
export const SPEAKER_PALETTE = [
  "#4A6FC4",
  "#5AB77E",
  "#8866D3",
  "#D8944B",
  "#C4587A",
  "#3E9EA8",
  "#8A8F35",
  "#B4643A",
] as const;

/** seq → 色碼；超出調色盤長度就循環使用。 */
export function speakerColor(seq: number | null | undefined): string {
  if (seq === null || seq === undefined || !Number.isFinite(seq)) {
    return "#75787A";
  }
  const index = ((Math.trunc(seq) % SPEAKER_PALETTE.length) + SPEAKER_PALETTE.length) %
    SPEAKER_PALETTE.length;
  return SPEAKER_PALETTE[index];
}
