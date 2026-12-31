import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { CatalogPhoto as Photo } from "@/core/catalog-api";
import { CatalogPhoto } from "@/core/CatalogPhoto";

interface ProductLineProps {
  photo: Photo | null;
  name: string;
  about: string;
  action: { label: string; name: string; isExpanded?: boolean; onPress: () => void };
  children?: ReactNode;
}

// A product to choose, in the lists of our range and of a comparison: enough to see which one it is, and its button
export function ProductLine({ photo, name, about, action, children }: ProductLineProps) {
  return (
    <li className="space-y-3 py-3">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted *:size-full *:object-contain">
          {photo ? <CatalogPhoto url={photo.url} thumbUrl={photo.thumbUrl} alt="" /> : null}
        </div>
        <div className="min-w-40 flex-1 space-y-1 text-sm">
          <p className="font-medium break-words">{name}</p>
          <p className="break-words text-muted-foreground">{about}</p>
        </div>
        <Button type="button" size="sm" className="relative touch-target" aria-label={action.name} aria-expanded={action.isExpanded} onClick={action.onPress}>
          {action.label}
        </Button>
      </div>
      {children}
    </li>
  );
}
