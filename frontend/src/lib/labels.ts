import i18n from "./i18n";
import { isApiError } from "./api/client";

/**
 * 三張對照表的單一入口，都以「查不到就退回原樣」為原則。
 *
 * 這些 helper 在 React 之外也可用（例如 mutation 的 onError）；
 * 在元件內用 `const { t } = useTranslation()` 也能拿到同樣的 key。
 */

/** API `status` → 顯示文字。未知字串原樣回傳（LAYOUT §6）。 */
export function jobStatusLabel(status: string | null | undefined): string {
  if (!status) return "—";
  const key = `status.${status}`;
  return i18n.exists(key) ? i18n.t(key) : status;
}

/**
 * `progress_stage` → 顯示文字。
 *
 * **pipeline 由後端自行實作，隨時可能新增階段**，所以查不到就原樣顯示英文，
 * 絕不因為未知 stage 而崩潰或卡住（LAYOUT §5.5.2）。
 */
export function stageLabel(stage: string | null | undefined): string | null {
  if (!stage) return null;
  const key = `stage.${stage}`;
  return i18n.exists(key) ? i18n.t(key) : stage;
}

/**
 * 錯誤訊息。
 *
 * 預設直接用後端回的 `error.message`（已是繁體中文，API.md §3）；
 * 只有在 `errors.codes.<code>` 有覆寫時才改寫語氣或加上行動指引。
 */
export function errorMessage(error: unknown, fallbackKey = "errors.generic"): string {
  if (isApiError(error)) {
    const key = `errors.codes.${error.code}`;
    if (i18n.exists(key)) return i18n.t(key);
    if (error.message) return error.message;
  }
  if (error instanceof Error && error.message) return error.message;
  return i18n.t(fallbackKey);
}

/** 角色 → 顯示文字（管理者 / 使用者，LAYOUT §10 的術語表）。 */
export function roleLabel(role: string | null | undefined): string {
  if (role === "admin") return i18n.t("users.roleAdmin");
  if (role === "user") return i18n.t("users.roleUser");
  return role ?? "—";
}
