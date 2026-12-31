// What an order keeps of a product it takes, and the price the supplier's list has for a quantity (docs/integrations.md,
// «Замовлення»). Read once, when the user adds the product or asks for the price: the nightly import changes no order.
import { shownText } from "../catalog/shown-texts.js";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { quantityPrice, type Scale, stepRuleOf } from "../price-comparisons/quantity-price.js";
import { scalesOf } from "../price-comparisons/table.js";
import { FAILED_PHOTO_LAST, readFreshRuns, readVariants } from "../search/store.js";
import { OrderNotFound } from "./errors.js";
import type { NewItem, VariantChoice } from "./request.js";

export interface ProductSnapshot {
  ownProductId: number | null;
  variantId: number | null;
  name: string;
  code: string | null;
  supplierName: string | null;
  sku: string | null;
  color: string | null;
  size: string | null;
  photoUrl: string | null;
  thumbSha256: string | null;
}

type VariantSnapshot = Omit<ProductSnapshot, "ownProductId" | "variantId" | "name"> & { variantId: number; name: string | null; code: string };

// On sale at a supplier; the photo of the variant itself before another of its model
async function readVariantSnapshot(db: PrismaClient, { modelId, sku }: VariantChoice): Promise<VariantSnapshot> {
  const [row] = await db.$queryRaw<VariantSnapshot[]>`
    SELECT v.id AS "variantId", v.sku, ${shownText("v.color")} AS color, v.size, m.code, ${shownText("m.name")} AS name,
      s.name AS "supplierName", photo.url AS "photoUrl", photo.thumb_sha256 AS "thumbSha256"
    FROM variant v JOIN product_model m ON m.id = v.model_id JOIN source s ON s.id = m.source_id
    LEFT JOIN LATERAL (
      SELECT p.url, p.thumb_sha256 FROM photo p LEFT JOIN photo_variant pv ON pv.photo_id = p.id AND pv.variant_id = v.id
      WHERE p.model_id = m.id AND p.is_active
      ORDER BY ${FAILED_PHOTO_LAST}, pv.variant_id IS NULL, pv.position, p.position, p.id LIMIT 1) photo ON true
    WHERE v.model_id = ${modelId} AND v.sku = ${sku} AND v.is_active AND s.kind = 'supplier'`;
  if (!row) throw new OrderNotFound("no such supplier's product on sale");
  return row;
}

// Of our stock, by our name; its supplier's variant must be of a model linked to it, or the order would show another
// product under our name
async function readOwnName(db: PrismaClient, ownProductId: number, variant: VariantChoice | null): Promise<{ name: string; code: string | null }> {
  const own = await db.ownProduct.findFirst({
    where: { id: ownProductId, isArchived: false, ...(variant ? { links: { some: { modelId: variant.modelId } } } : {}) },
    select: { name: true, code: true },
  });
  if (!own) throw new OrderNotFound(variant ? "no such product of ours with this supplier's model" : "no such product of ours");
  return own;
}

const NO_VARIANT = { variantId: null, supplierName: null, sku: null, color: null, size: null, photoUrl: null, thumbSha256: null };

export async function readSnapshot(db: PrismaClient, { ownProductId, variant }: NewItem): Promise<ProductSnapshot> {
  const [own, bought] = await Promise.all([
    ownProductId === null ? null : readOwnName(db, ownProductId, variant), variant ? readVariantSnapshot(db, variant) : null,
  ]);
  return {
    ownProductId, ...NO_VARIANT, ...bought, code: bought?.code ?? own?.code ?? null,
    // The CHECK of the table and parseNewItem: one of the two is there
    name: own?.name ?? bought?.name ?? bought?.code ?? "",
  };
}

// As client_order_quantity keeps it
export interface ListPrice {
  listPrice: string | null;
  listCurrency: string | null;
  listMinimum: number | null;
  listReadAt: Date;
}

const SUPPLIER_RULE = stepRuleOf(null, { isAnyQuantity: null, quantityStep: null });

// The step of the list that holds for the quantity, as a price comparison takes it. scales: of one variant, empty for a
// product with no price
export function listPriceOf(scales: Scale[], quantity: number, listReadAt: Date): ListPrice {
  const price = quantityPrice(scales, quantity, SUPPLIER_RULE, null);
  if (price.kind === "price") return { listPrice: price.amount, listCurrency: price.currency, listMinimum: null, listReadAt };
  return { listPrice: null, listCurrency: null, listMinimum: price.kind === "minimum" ? price.quantity : null, listReadAt };
}

// The variant's price list as the last import left it; empty: no price, or off sale by now
export async function readPriceList(db: PrismaClient, variant: { id: number; modelId: number }): Promise<Scale[]> {
  const variants = await readVariants(db, [variant.modelId], await readFreshRuns(db));
  return scalesOf(variants.filter((row) => row.id === variant.id));
}

// The columns of a quantity with no supplier's variant behind it
export const NO_LIST_PRICE = {
  listPrice: null, listCurrency: null, listMinimum: null, listReadAt: null,
} as const satisfies Prisma.ClientOrderQuantityUncheckedUpdateInput;
