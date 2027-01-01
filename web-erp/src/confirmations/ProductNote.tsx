import type { ProductDetails } from "@/core/confirmations-api";
import { useWords } from "@/core/words";

const inOneLine = (text: string): string => text.replaceAll(/\s*\n\s*/g, "; ");

// Under the title of a product, as the PDF has it: two sizes or colours of one product have the same title
export function ProductNote({ id, features, printNote }: ProductDetails & { id?: string }) {
  const { t } = useWords();
  const lines = [features ?? "", printNote === null ? "" : t("confirmations.what.print", { note: printNote })].filter(Boolean);
  return lines.length ? <p id={id} className="text-sm break-words whitespace-pre-line text-muted-foreground">{lines.map(inOneLine).join("\n")}</p> : null;
}
