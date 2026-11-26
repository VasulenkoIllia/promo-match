import type { ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { STATUS_ICONS } from "@/lib/icons";
import type { ErrorText } from "@web/text";

// A failure of a call in the old screen's words (@web/text, errorTextFor with the screen's own words), with the server's
// own English line under it for whoever reads the log
export function ErrorNote({ error, children }: { error: ErrorText; children?: ReactNode }) {
  const Icon = STATUS_ICONS.destructive;
  return (
    <Alert variant="destructive">
      <Icon aria-hidden />
      <AlertDescription>
        <p>{error.message}</p>
        {error.detail ? <p lang="en">{error.detail}</p> : null}
        {children ? <div className="mt-2 flex flex-wrap gap-2">{children}</div> : null}
      </AlertDescription>
    </Alert>
  );
}
