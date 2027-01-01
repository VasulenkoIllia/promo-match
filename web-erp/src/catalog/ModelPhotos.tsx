import { type MouseEvent, useState } from "react";
import { flushSync } from "react-dom";
import { PhotoGallery } from "@/components/erp/photo-gallery";
import { Button } from "@/components/ui/button";
import type { CatalogModel } from "@/core/catalog-api";
import { useWords } from "@/core/words";
import { galleryPhoto } from "./CatalogItemCard";

// A model may have a hundred photos, and their thumbnails pushed the prices screens down the card (test on the live site,
// 2027-01-01): past these they wait behind a button
const SHOWN_PHOTOS = 12;

// The photos of a model's card
export function ModelPhotos({ photos, name }: { photos: CatalogModel["photos"]; name: string }) {
  const { t, format } = useWords();
  const [isOpen, setIsOpen] = useState(false);
  // The gallery keeps the chosen photo by its number: folded over one past the twelfth it would show another as chosen,
  // so each fold starts it again from the first
  const [folds, setFolds] = useState(0);
  const text = isOpen ? t("catalog.model.fewerPhotos") : t("catalog.model.allPhotos", { formatted: format.number(photos.length) });
  const toggle = ({ currentTarget }: MouseEvent<HTMLElement>) => {
    flushSync(() => {
      setIsOpen(!isOpen);
      if (isOpen) setFolds(folds + 1);
    });
    // The rows folded away stood above the button: it would leave the view with the focus on it. Opened, the view stays
    // where the new photos begin
    if (isOpen) currentTarget.scrollIntoView({ block: "nearest" });
  };
  return (
    <div className="max-w-sm space-y-1">
      <PhotoGallery
        key={folds}
        photos={(isOpen ? photos : photos.slice(0, SHOWN_PHOTOS)).map(galleryPhoto)}
        name={name}
        surface="white"
        aspect="4/3"
        thumbSize="lg"
      />
      {photos.length > SHOWN_PHOTOS ? (
        <Button variant="ghost" size="sm" className="relative -ml-2.5 touch-target" aria-expanded={isOpen} onClick={toggle}>
          {text}
        </Button>
      ) : null}
    </div>
  );
}
