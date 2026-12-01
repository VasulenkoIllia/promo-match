import { useTranslation } from "react-i18next";
import { LoadingFallback } from "@/components/erp/page-state";
import { Button } from "@/components/ui/button";
import { SCREEN_SETTING } from "@/core/search-settings";
import { settingsText } from "@/core/settings-text";
import type { SearchSettingsChoice } from "@/core/useSearchSettings";
import { ErrorNote } from "@/app/ErrorNote";
import { SettingField } from "@/app/SettingField";

// The search screen's own setting, in «Додатково» (Filters.tsx): changed for this page's searches over the admin's default
export function SettingsBlock({ choice }: { choice: SearchSettingsChoice }) {
  const { t } = useTranslation();
  const { state, value, changed } = choice;
  if (state.kind === "loading") return <LoadingFallback className="py-2" />;
  if (state.kind === "error") {
    return (
      <ErrorNote error={{ ...state.error, message: `${settingsText.searchLoadFailed} ${state.error.message}` }}>
        <Button variant="outline" size="sm" className="relative touch-target" onClick={choice.retry}>{t("common.retry")}</Button>
      </ErrorNote>
    );
  }
  if (!value) return null;
  return (
    <SettingField
      settingKey={SCREEN_SETTING}
      value={value}
      mark={changed.includes(SCREEN_SETTING) ? settingsText.changed : null}
      onChange={choice.change}
    />
  );
}
