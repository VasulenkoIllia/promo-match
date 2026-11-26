import * as React from "react"
import { cn } from "@/lib/utils"

// erp-ui: основа — shadcn base-nova/textarea (shadcn 4.21.4, 13.10.2026); правки erp-ui позначено «erp-ui:».
// erp-ui: read-only — тло muted, як у Input (SPEC §8.3: відрізняється від disabled і лишається у фокусі);
// поле з помилкою у фокусі — кільце --ring, рамка помилки суцільна, як у Input; 14 px лише з точним
// вказівником, на дотиковому екрані 16 px, як у Input (ADR-0096 п. 3).

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-base transition-colors outline-none placeholder:text-muted-foreground read-only:bg-muted focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:not-focus-visible:ring-3 aria-invalid:not-focus-visible:ring-destructive/20 dark:bg-input/30 dark:read-only:bg-muted dark:disabled:bg-input/80 dark:aria-invalid:not-focus-visible:ring-destructive/40 pointer-fine:text-sm",
        className,
      )}
      {...props}
    />
  )
}

export { Textarea }
