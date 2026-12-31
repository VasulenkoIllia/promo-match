import { type RefObject, useRef, useState } from "react";
import { PhotoInput } from "@/components/erp/photo-input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { usePhotoChoice } from "@/hooks/use-photo-choice";
import { announce } from "@/lib/announce";
import { encodeChosenPhoto } from "@/lib/photo-choice";
import { blobToDataUrl } from "@/lib/photo-frame";
import { cn } from "@/lib/utils";
import { CatalogPhoto } from "@/core/CatalogPhoto";
import { type ChosenPhoto, MAX_OFFER_PHOTOS, type OfferDraft, type OfferDraftItem, OWN_PHOTO_SIDE_PX } from "@/core/offers-api";
import { isSamePhoto, offerErrorOf, photosWithMain, toggledPhotos } from "@/core/offers-text";
import { useWords } from "@/core/words";
import { addOfferPhoto, chooseOfferPhotos } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { useFinalFocus } from "@/app/use-final-focus";
import { SCROLL } from "@/orders/ClientPicker";
import { type RunChange, useOrderAction } from "@/orders/use-order-changes";

const FRAME = "flex items-center justify-center overflow-hidden rounded-md bg-muted *:size-full *:object-contain";

interface PhotosProps {
  orderId: number;
  item: OfferDraftItem;
  run: RunChange<OfferDraft>;
}

interface PartProps {
  orderId: number;
  item: OfferDraftItem;
  isPending: boolean;
  // Settles with whether it was saved
  save: (change: () => Promise<OfferDraft>) => Promise<boolean>;
  // The heading of the chosen ones, for the focus of a button that goes with what it did
  list: RefObject<HTMLHeadingElement | null>;
}

function Chosen({ item: { itemId, photos }, isPending, save, list, orderId }: PartProps) {
  const { t } = useWords();
  const change = async (work: () => Promise<OfferDraft>) => {
    if (await save(work)) list.current?.focus();
  };
  return (
    <section className="space-y-3">
      <h3 ref={list} tabIndex={-1} className="font-medium outline-none">{t("offers.photos.chosen")}</h3>
      {photos.length ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {photos.map((photo, index) => {
            const number = index + 1;
            return (
              <li key={photo.url} className="space-y-2">
                <div className={cn(FRAME, "aspect-square")}>
                  <CatalogPhoto url={photo.url} thumbUrl={photo.thumbUrl} alt={t("ownId" in photo ? "offers.photos.ownNth" : "offers.photos.chosenNth", { number })} />
                </div>
                {index === 0 ? <Badge variant="outline">{t("offers.photos.main")}</Badge> : (
                  <Button type="button" size="sm" variant="outline" className="relative touch-target h-auto min-h-8 whitespace-normal" disabled={isPending} focusableWhenDisabled
                    aria-label={t("offers.photos.makeMainOf", { number })} onClick={() => void change(() => chooseOfferPhotos(orderId, itemId, photosWithMain(photos, photo)))}>
                    {t("offers.photos.makeMain")}
                  </Button>
                )}
                <Button type="button" size="sm" variant="ghost" className="relative touch-target" disabled={isPending} focusableWhenDisabled
                  aria-label={t("offers.photos.removeOf", { number })} onClick={() => void change(() => chooseOfferPhotos(orderId, itemId, toggledPhotos(photos, photo)))}>
                  {t("offers.photos.remove")}
                </Button>
              </li>
            );
          })}
        </ul>
      ) : <p className="text-muted-foreground">{t("offers.photos.none")}</p>}
      {photos.some((photo) => "ownId" in photo) ? <p className="text-sm text-muted-foreground">{t("offers.photos.ownNote")}</p> : null}
    </section>
  );
}

function FromCatalog({ item: { itemId, photos, choices }, isPending, save, orderId }: Omit<PartProps, "list">) {
  const { t } = useWords();
  const isFull = photos.length >= MAX_OFFER_PHOTOS;
  const isChosen = (photo: ChosenPhoto) => photos.some((each) => isSamePhoto(each, photo));
  return (
    <section className="space-y-3">
      <h3 className="font-medium">{t("offers.photos.catalog")}</h3>
      <p className="text-sm text-muted-foreground">{t(choices.length ? "offers.photos.catalogHint" : "offers.photos.catalogNone")}</p>
      {choices.length ? (
        <ul className="grid grid-cols-3 gap-3 sm:grid-cols-4">
          {choices.map((photo, index) => (
            <li key={photo.photoId}>
              <button type="button" aria-pressed={isChosen(photo)} aria-label={t("offers.photos.catalogNth", { number: index + 1 })}
                aria-disabled={isPending || (isFull && !isChosen(photo)) || undefined}
                onClick={(event) => {
                  if (event.currentTarget.ariaDisabled !== "true") void save(() => chooseOfferPhotos(orderId, itemId, toggledPhotos(photos, photo)));
                }}
                className={cn(FRAME, "aspect-square w-full cursor-pointer border-2 border-transparent outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:cursor-default aria-pressed:border-primary",
                  isFull && !isChosen(photo) && "opacity-50")}>
                <CatalogPhoto url={photo.url} thumbUrl={photo.thumbUrl} alt="" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function AddOwn({ item: { itemId }, isPending, save, list, orderId }: PartProps) {
  const { t } = useWords();
  const photos = usePhotoChoice({ max: 1 });
  const [chosen] = photos.value.photos;
  const add = async () => {
    if (!chosen) return;
    const isSaved = await save(async () => addOfferPhoto(orderId, itemId, await blobToDataUrl(await encodeChosenPhoto(chosen, { maxSidePx: OWN_PHOTO_SIDE_PX }))));
    if (!isSaved) return;
    photos.clear();
    list.current?.focus();
  };
  return (
    <section className="space-y-3">
      <PhotoInput photos={photos} label={t("offers.photos.own")} hint={t("offers.photos.ownHint")} maxSidePx={OWN_PHOTO_SIDE_PX} disabled={isPending} />
      {chosen ? <Button type="button" disabled={isPending} focusableWhenDisabled onClick={() => void add()}>{t(isPending ? "offers.photos.adding" : "offers.photos.add")}</Button> : null}
    </section>
  );
}

function Panel(part: Omit<PartProps, "list">) {
  const { t } = useWords();
  const list = useRef<HTMLHeadingElement>(null);
  return (
    <>
      <Chosen {...part} list={list} />
      {part.item.photos.length >= MAX_OFFER_PHOTOS ? <p className="text-sm text-muted-foreground">{t("offers.photos.full", { max: MAX_OFFER_PHOTOS })}</p>
        : <AddOwn {...part} list={list} />}
      <FromCatalog {...part} />
    </>
  );
}

// The photos of a product in the offer, the main one large, and the panel that chooses them
export function OfferPhotos({ orderId, item, run }: PhotosProps) {
  const { t, format } = useWords();
  const [isOpen, setIsOpen] = useState(false);
  const finalFocus = useFinalFocus(isOpen, undefined);
  // Not in the panel: closed while a photo is on its way, it would take the failure with it, and open again it would let
  // the next change go out without that photo
  const { isPending, error, act } = useOrderAction(run, offerErrorOf);
  const save = async (change: () => Promise<OfferDraft>) => {
    const isSaved = await act(change);
    if (isSaved) announce(t("offers.photos.saved"));
    return isSaved;
  };
  const { name, photos: [main, ...others] } = item;
  return (
    <div className="space-y-3">
      <div className={cn(FRAME, "aspect-square w-full max-w-56 text-muted-foreground")}>
        {main ? <CatalogPhoto url={main.url} thumbUrl={main.thumbUrl} alt={t("offers.photos.main")} /> : <span className="flex items-center justify-center text-sm">{t("offers.photos.none")}</span>}
      </div>
      {others.length ? (
        <ul className="flex max-w-56 flex-wrap gap-2">
          {others.map((photo, index) => (
            <li key={photo.url} className={cn(FRAME, "size-12")}>
              <CatalogPhoto url={photo.url} thumbUrl={photo.thumbUrl} alt={t("offers.photos.chosenNth", { number: index + 2 })} />
            </li>
          ))}
        </ul>
      ) : null}
      <Button type="button" variant="outline" aria-label={t("offers.photos.chooseOf", { name })} onClick={() => setIsOpen(true)}>{t("offers.photos.choose")}</Button>
      {error && !isOpen ? <ErrorNote error={error} /> : null}
      <Sheet open={isOpen} onOpenChange={setIsOpen}>
        <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-xl" finalFocus={finalFocus}>
          <SheetHeader className="pr-12">
            <SheetTitle>{t("offers.photos.title")}</SheetTitle>
            <SheetDescription>
              {name}. {t("offers.photos.about", { formatted: format.number(item.photos.length), max: format.number(MAX_OFFER_PHOTOS) })}
            </SheetDescription>
          </SheetHeader>
          <div role="region" aria-label={t("offers.photos.title")} tabIndex={0} className={SCROLL}>
            {error ? <ErrorNote error={error} /> : null}
            <Panel orderId={orderId} item={item} isPending={isPending} save={save} />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
