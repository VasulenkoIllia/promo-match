import type { RefObject } from "react";
import { Button } from "@/components/ui/button";
import { ACTION_ICONS } from "@/lib/icons";

export interface Chip {
  key: string;
  name: string;
  // The filter's own language: a supplier's tree is English
  lang?: string;
  // Said beside the name: a node the tree no longer has
  note?: string | null;
  removeLabel: string;
}

interface ChipsProps {
  chips: readonly Chip[];
  onRemove: (key: string) => void;
  // Where the focus goes once the last chip is gone: the picker that adds them
  fallbackFocus?: RefObject<HTMLElement | null>;
}

// The filters added, each with its own button to take it away. The focus moves to the next chip, or the one before,
// or the picker, rather than to the page's start with the button that went.
export function Chips({ chips, onRemove, fallbackFocus }: ChipsProps) {
  const Remove = ACTION_ICONS.reject;
  if (!chips.length) return null;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {chips.map((chip) => (
        <li
          key={chip.key}
          className="inline-flex min-w-0 items-center gap-1 rounded-md border bg-secondary py-0.5 pr-0.5 pl-2 text-sm text-secondary-foreground"
        >
          <span lang={chip.lang} className="min-w-0 break-words">
            {chip.name}
            {chip.note ? <span className="text-muted-foreground"> ({chip.note})</span> : null}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="relative touch-target shrink-0"
            aria-label={chip.removeLabel}
            onClick={(event) => {
              const item = event.currentTarget.closest("li");
              const next = (item?.nextElementSibling ?? item?.previousElementSibling)?.querySelector("button");
              onRemove(chip.key);
              (next ?? fallbackFocus?.current)?.focus();
            }}
          >
            <Remove aria-hidden />
          </Button>
        </li>
      ))}
    </ul>
  );
}
