import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";
import { useTranslation } from "react-i18next";

/**
 * 網路中斷時掛在 header 下方的細橫幅（LAYOUT §7），恢復後自動消失。
 */
export function OfflineBanner() {
  const { t } = useTranslation();
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );

  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  if (online) return null;

  return (
    <div
      role="status"
      data-testid="offline-banner"
      className="flex items-center justify-center gap-2 bg-state-warning/10 px-5 py-1.5 text-xs text-text-secondary"
    >
      <WifiOff className="size-3.5" aria-hidden />
      {t("header.offline")}
    </div>
  );
}
