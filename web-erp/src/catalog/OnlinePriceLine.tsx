import type { ReactNode } from "react";
import type { Price } from "@/core/api";
import { onlinePriceText, onlineSpansText } from "@/core/text";
import { useWords } from "@/core/words";

// The second line under a competitor's price: the price of an order placed online (decision 2026-12-28), of one price or
// of a model's variants together. Nothing under a supplier's price, a competitor without such a discount or no price.
export function OnlinePriceLine({ price }: { price: Price | null | (Price | null)[] }) {
  const words = useWords();
  const text = Array.isArray(price) ? onlineSpansText(words, price) : onlinePriceText(words, price);
  return text ? <span className="block text-xs font-normal text-muted-foreground">{text}</span> : null;
}

// A table's cell: the kit's cells are flex rows or one clipped line, so the two lines stand in a box of their own that
// wraps. A price without the second line stays as it is.
export function PriceWithOnline({ price, children }: { price: Price | null; children: ReactNode }) {
  if (!price?.online) return children;
  return <span className="block min-w-0 whitespace-normal">{children}<OnlinePriceLine price={price} /></span>;
}
