import { memo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { type GalleryPhoto, PhotoGallery } from "@/components/erp/photo-gallery";
import { ProductCard } from "@/components/erp/product-grid";
import { StatusBadge } from "@/components/erp/status-badge";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import type { CatalogItem, CatalogPhoto } from "@/core/catalog-api";
import { photoSrc } from "@/core/format";
import { capitalized } from "@/core/suppliers-text";
import { priceText, text } from "@/core/text";
import { FROM_LIST } from "./model-link";

// The reduced copy on this server first, then the supplier's link (through this server where it needs to be)
export function galleryPhoto(photo: CatalogPhoto & { urlLarge?: string | null }): GalleryPhoto {
  return { key: photo.url, sources: [photo.thumbUrl, photoSrc(photo.url)], href: photoSrc(photo.urlLarge ?? photo.url) };
}

export function itemPriceText(item: CatalogItem, lowest: (price: string) => string): string {
  return item.price ? lowest(priceText(item.price)) : capitalized(text.results.noPrice);
}

export function itemStockText(item: CatalogItem): string {
  return item.stock === null ? text.results.noStock : text.results.stock(item.stock, false);
}

// The supplier's offers and a model taken off sale, each mark with its word
export function ItemBadges({ item }: { item: CatalogItem }): ReactNode {
  const { t } = useTranslation();
  if (!item.offers.length && item.isActive) return null;
  return (
    <>
      {item.isActive ? null : <StatusBadge status={{ id: "inactive", label: t("catalog.inactiveBadge"), tone: "neutral" }} />}
      {item.offers.map((offer) => <Badge key={offer} variant="warning">{text.results.offerName(offer)}</Badge>)}
    </>
  );
}

interface CatalogItemCardProps {
  item: CatalogItem;
  // The address of the catalogue with this model's card open
  href: string;
}

// One model of the catalogue on the kit's card; memoized, as the grid asks
export const CatalogItemCard = memo(function CatalogItemCard({ item, href }: CatalogItemCardProps) {
  const { t } = useTranslation();
  const name = item.name ?? item.code;
  return (
    <ProductCard
      title={item.name ?? text.results.noName}
      headingLevel={2}
      photo={<PhotoGallery photos={item.photo ? [galleryPhoto(item.photo)] : []} name={name} />}
      eyebrow={`${item.source.name} · ${item.code}`}
      description={
        <>
          {item.category.length ? <p lang="en">{item.category.join(" > ")}</p> : null}
          <p>{itemStockText(item)}</p>
          <p>{capitalized(text.results.variants(item.variants))}</p>
        </>
      }
      prices={itemPriceText(item, (price) => t("catalog.from", { price }))}
      badges={<ItemBadges item={item} />}
      actions={
        <Link to={href} state={FROM_LIST} className={buttonVariants({ variant: "outline" })} aria-label={t("catalog.openOf", { name })}>
          {t("catalog.open")}
        </Link>
      }
    />
  );
});
