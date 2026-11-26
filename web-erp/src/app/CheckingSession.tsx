import { useTranslation } from "react-i18next";
import { Spinner } from "@/components/ui/spinner";

// While the session is checked: in main, said to a screen reader (the old screen's «До старту» list, stage 7)
export function CheckingSession() {
  const { t } = useTranslation();
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <p role="status" className="flex items-center gap-2 text-muted-foreground">
        <Spinner aria-hidden />
        {t("session.checking")}
      </p>
    </main>
  );
}
