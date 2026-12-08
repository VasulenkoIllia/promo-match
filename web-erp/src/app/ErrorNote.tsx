import type { ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { STATUS_ICONS } from "@/lib/icons";
import type { ErrorText } from "@/core/text";
import { useWords } from "@/core/words";

// A failure of a call in the screen's words (core/text.ts, errorTextFor with the page's own words), with the server's
// own English line under it for whoever reads the log
export function ErrorNote({ error, children }: { error: ErrorText; children?: ReactNode }) {
  const Icon = STATUS_ICONS.destructive;
  const words = useWords();
  return (
    <Alert variant="destructive">
      <Icon aria-hidden />
      <AlertDescription>
        <p>{error.message(words)}</p>
        {error.detail ? <p lang="en">{error.detail}</p> : null}
        {children ? <div className="mt-2 flex flex-wrap gap-2">{children}</div> : null}
      </AlertDescription>
    </Alert>
  );
}
