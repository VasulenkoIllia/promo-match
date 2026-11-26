import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

// erp-ui: основа — shadcn base-nova/badge (shadcn 4.21.4, 13.10.2026); правки erp-ui позначено «erp-ui:».

// erp-ui: бейдж із помилкою у фокусі — кільце --ring, а не бліде червоне (як у Input).
const badgeVariants = cva(
  "group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-4xl border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap transition focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-invalid:border-destructive [&>svg]:pointer-events-none [&>svg]:size-3!",
  {
    variants: {
      variant: {
        // erp-ui: hover — primary-hover (контраст тексту не падає), як у Button.
        default:
          "bg-primary text-primary-foreground [a]:hover:bg-primary-hover",
        secondary:
          "bg-secondary text-secondary-foreground [a]:hover:bg-secondary/80",
        // erp-ui: статуси (SPEC §6.3) — soft-тло + *-foreground; іконку й підпис додає StatusBadge.
        destructive:
          "bg-destructive-soft text-destructive-foreground [a]:hover:bg-destructive/15",
        success:
          "bg-success-soft text-success-foreground [a]:hover:bg-success/15",
        warning:
          "bg-warning-soft text-warning-foreground [a]:hover:bg-warning/20",
        info: "bg-info-soft text-info-foreground [a]:hover:bg-info/15",
        outline:
          "border-border text-foreground [a]:hover:bg-muted [a]:hover:text-muted-foreground",
        ghost:
          "hover:bg-muted hover:text-muted-foreground dark:hover:bg-muted/50",
        link: "text-primary underline-offset-4 hover:underline",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
)

function Badge({
  className,
  variant = "default",
  render,
  ...props
}: useRender.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return useRender({
    defaultTagName: "span",
    props: mergeProps<"span">(
      {
        className: cn(badgeVariants({ variant }), className),
      },
      props,
    ),
    render,
    state: {
      slot: "badge",
      variant,
    },
  })
}

export { Badge, badgeVariants }
