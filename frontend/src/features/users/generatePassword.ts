/**
 * 重設密碼用的隨機密碼（LAYOUT §5.6）。
 *
 * 由前端產生，只顯示一次；對方下次登入會被強制改密碼（API.md §4.4），
 * 所以這組密碼只需要「難猜到足以撐過一次登入」。
 * 字元集刻意避開 O/0、l/1 這類難以口述與抄寫的字。
 */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789@#%+=";

export const GENERATED_PASSWORD_LENGTH = 16;

export function generatePassword(
  length: number = GENERATED_PASSWORD_LENGTH,
): string {
  const cryptoApi = globalThis.crypto;
  const out: string[] = [];

  if (cryptoApi?.getRandomValues) {
    const bytes = new Uint32Array(length);
    cryptoApi.getRandomValues(bytes);
    for (let i = 0; i < length; i += 1) {
      out.push(ALPHABET[bytes[i] % ALPHABET.length]);
    }
    return out.join("");
  }

  // crypto 不可用（極舊的瀏覽器）時的退路；仍會被後端的密碼規則檢查
  for (let i = 0; i < length; i += 1) {
    out.push(ALPHABET[Math.floor(Math.random() * ALPHABET.length)]);
  }
  return out.join("");
}
