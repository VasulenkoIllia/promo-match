import { useTranslation } from "react-i18next";
import { LoadingFallback } from "@/components/erp/page-state";
import { Button } from "@/components/ui/button";
import { FieldDescription, FieldGroup } from "@/components/ui/field";
import { SETTING_KEYS } from "@web/search-settings";
import { settingsText } from "@web/settings-text";
import type { SearchSettingsChoice } from "@web/useSearchSettings";
import { ErrorNote } from "@/app/ErrorNote";
import { SettingField } from "@/pages/SearchSettingsPage";

// The search screen's settings, folded: whoever searches may change them for their own searches on this page, the
// admin's defaults hold for the rest (web/src/SearchSettingsBlock.tsx)
export function SettingsBlock({ choice }: { choice: SearchSettingsChoice }) {
  const { t } = useTranslation();
  const { state, value, changed } = choice;
  return (
    <details className="group/settings rounded-md border" data-slot="search-settings">
      <summary className="min-h-touch cursor-pointer rounded-md px-3 py-2 text-sm font-medium outline-none select-none focus-visible:ring-2 focus-visible:ring-ring">
        {state.kind === "error" ? settingsText.summaryFailed : settingsText.summary(changed.length)}
      </summary>
      <div className="space-y-4 border-t p-3">
        {state.kind === "loading" ? <LoadingFallback className="py-6" /> : null}
        {state.kind === "error" ? (
          <ErrorNote error={{ ...state.error, message: `${settingsText.searchLoadFailed} ${state.error.message}` }}>
            <Button variant="outline" size="sm" className="relative touch-target" onClick={choice.retry}>{t("common.retry")}</Button>
          </ErrorNote>
        ) : null}
        {state.kind === "ok" && value ? (
          <>
            <FieldDescription>{settingsText.blockHint}</FieldDescription>
            <FieldGroup>
              {SETTING_KEYS.map((key) => (
                <SettingField
                  key={key}
                  settingKey={key}
                  value={value}
                  mark={changed.includes(key) ? settingsText.changed : null}
                  onChange={choice.change}
                />
              ))}
            </FieldGroup>
            {/* Focusable while off: a reset keeps the focus on its button */}
            <Button type="button" variant="outline" disabled={!changed.length} focusableWhenDisabled onClick={choice.reset}>
              {settingsText.reset}
            </Button>
          </>
        ) : null}
      </div>
    </details>
  );
}
