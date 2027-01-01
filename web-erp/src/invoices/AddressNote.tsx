import { Alert, AlertDescription } from "@/components/ui/alert";
import { STATUS_ICONS } from "@/lib/icons";

// The document should name the client's address, and the offer has none. text: what to do about it
export function AddressNote({ text }: { text: string }) {
  const Icon = STATUS_ICONS.warning;
  return <Alert variant="warning" role="note"><Icon aria-hidden /><AlertDescription>{text}</AlertDescription></Alert>;
}
