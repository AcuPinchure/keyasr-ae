import { useTranslation } from "react-i18next";
import { Navigate, useSearchParams } from "react-router";

import { PageContainer } from "@/components/shared/PageContainer";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { OpenRouterKeyTab } from "./OpenRouterKeyTab";
import { PasswordTab } from "./PasswordTab";
import { ProfileTab } from "./ProfileTab";

/**
 * 個人設定（LAYOUT §5.7）。
 *
 * **用 Tabs 而不是把兩個表單並排**，是為了守住「每個畫面只有一顆 gradient primary」
 * （DESIGN-SYSTEM §15）— 兩個表單各有一顆送出鍵，並排就違規了。
 *
 * 目前分頁記在 `?tab=`，讓別頁可以直接連到某個分頁（例如上傳頁 → OpenRouter key）。
 */
const TABS = ["profile", "password", "openrouter"] as const;
type Tab = (typeof TABS)[number];

export function SettingsPage() {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get("tab");
  // v2 的舊連結：詞彙表已搬到 /dictionary
  if (requested === "dictionary") return <Navigate to="/dictionary" replace />;
  const tab: Tab = TABS.includes(requested as Tab) ? (requested as Tab) : "profile";

  return (
    <PageContainer data-testid="settings-page">
      <div className="mx-auto max-w-2xl pb-10">
        <h1 className="mb-4 mt-5">{t("settings.title")}</h1>

        <Tabs
          value={tab}
          onValueChange={(value) => setSearchParams({ tab: value }, { replace: true })}
        >
          <TabsList>
            <TabsTrigger value="profile" data-testid="settings-profile-tab">
              {t("settings.profileTab")}
            </TabsTrigger>
            <TabsTrigger value="password" data-testid="settings-password-tab">
              {t("settings.passwordTab")}
            </TabsTrigger>
            <TabsTrigger value="openrouter" data-testid="settings-openrouter-tab">
              {t("settings.openrouterTab")}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="profile" className="mt-5">
            <ProfileTab />
          </TabsContent>

          <TabsContent value="password" className="mt-5">
            <PasswordTab />
          </TabsContent>

          <TabsContent value="openrouter" className="mt-5">
            <OpenRouterKeyTab />
          </TabsContent>
        </Tabs>
      </div>
    </PageContainer>
  );
}

export default SettingsPage;
