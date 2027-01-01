import { Alert, AlertDescription } from "@/components/ui/alert";
import { STATUS_ICONS } from "@/lib/icons";
import { useWords } from "@/core/words";

// An invoice should name the client's address, and the offer has none
export function AddressNote() {
  const { t } = useWords();
  const Icon = STATUS_ICONS.warning;
  return <Alert variant="warning" role="note"><Icon aria-hidden /><AlertDescription>{t("invoices.addressMissing")}</AlertDescription></Alert>;
}
