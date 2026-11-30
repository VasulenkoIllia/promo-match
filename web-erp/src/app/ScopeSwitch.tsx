import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { SOURCE_SCOPES, type SourceScope } from "@/core/api";

// Whose models, the catalogue's and the search's (decisions 2026-11-30): a press on the scope shown does nothing, and
// the caller says what another scope starts from
export function ScopeSwitch({ scope, onChange }: { scope: SourceScope; onChange: (scope: SourceScope) => void }) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t("catalog.scope")} className="flex flex-wrap gap-1">
      {SOURCE_SCOPES.map((each) => (
        <Button
          key={each}
          type="button"
          // A phone's finger gets 44 px around the kit's 36 px button
          className="relative touch-target"
          variant={scope === each ? "secondary" : "ghost"}
          aria-pressed={scope === each}
          onClick={() => {
            if (each !== scope) onChange(each);
          }}
        >
          {t(`catalog.scopes.${each}`)}
        </Button>
      ))}
    </div>
  );
}
