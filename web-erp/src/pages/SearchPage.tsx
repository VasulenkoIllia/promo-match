import { useTranslation } from "react-i18next";
import { PageHeader } from "@/components/erp/page-header";
import { PageState } from "@/components/erp/page-state";
import { buttonVariants } from "@/components/ui/button";
import { ACTION_ICONS } from "@/lib/icons";
import { usePageHeading } from "@/app/page-heading";

// The search and the product card come with the kit's photo components (docs/roadmap.md, stage 6, step 8); until then
// this page sends to the old screen, which keeps /
export function SearchPage() {
  const { t } = useTranslation();
  const heading = usePageHeading();
  return (
    <div className="space-y-6">
      <PageHeader title={t("search.title")} headingRef={heading} />
      <PageState
        kind="empty"
        icon={ACTION_ICONS.search}
        title={t("search.notYetTitle")}
        description={t("search.notYet")}
        action={<a href="/" className={buttonVariants()}>{t("search.openOld")}</a>}
      />
    </div>
  );
}
