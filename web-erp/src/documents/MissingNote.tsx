import { Link } from "react-router";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { STATUS_ICONS } from "@/lib/icons";
import type { Missing } from "@/core/offers-api";
import { useWords } from "@/core/words";
import { useSignedInUser } from "@/app/session";
import { orderPath, PATHS } from "@/app/Shell";

// What an administrator fills in
const SETTINGS: Missing[] = ["no-seller", "no-address", "no-tax-number", "no-iban"];

interface MissingNoteProps {
  orderId: number;
  title: string;
  missing: Missing[];
}

// What there is no document without, and where each of it is filled in
export function MissingNote({ orderId, title, missing }: MissingNoteProps) {
  const { t } = useWords();
  const { role } = useSignedInUser();
  if (!missing.length) return null;
  const Icon = STATUS_ICONS.warning;
  const isOrders = missing.includes("no-items") || missing.includes("no-price");
  return (
    <Alert variant="warning">
      <Icon aria-hidden />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <ul className="list-disc pl-4">{missing.map((each) => <li key={each}>{t(`offers.missing.${each}`)}</li>)}</ul>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2 font-medium">
          {isOrders ? <Link to={orderPath(orderId)}>{t("offers.missing.toOrder")}</Link> : null}
          {missing.some((each) => SETTINGS.includes(each)) && role === "admin" ? <Link to={PATHS.documentSettings}>{t("offers.missing.toSettings")}</Link> : null}
          {missing.includes("no-manager") ? <Link to={PATHS.account}>{t("offers.missing.toAccount")}</Link> : null}
        </div>
      </AlertDescription>
    </Alert>
  );
}
