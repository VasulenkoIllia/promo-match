import { createContext, type ReactNode, useCallback, useContext, useMemo } from "react";
import type { NewOwnProduct, OwnProduct, OwnProductList } from "@web/api";
import { createOwnProduct, fetchOwnProducts, unlinkModel } from "./api";
import { type Loaded, useLoad } from "./use-load";

// The own products of the shell: its menu counts them, their page shows them, and the search's cards will mark them. The
// list is read again after every change, so they cannot disagree.
interface OwnProducts extends Pick<Loaded<OwnProductList>, "state" | "reload"> {
  // These two throw the call's error: the form that called shows it
  create: (input: NewOwnProduct) => Promise<OwnProduct>;
  unlink: (ownProductId: number, modelId: number) => Promise<void>;
}

const OwnProductsContext = createContext<OwnProducts | null>(null);

export function OwnProductsProvider({ children }: { children: ReactNode }) {
  const { state, reload, refresh } = useLoad(fetchOwnProducts);

  const create = useCallback(async (input: NewOwnProduct) => {
    const product = await createOwnProduct(input);
    await refresh();
    return product;
  }, [refresh]);

  const unlink = useCallback(async (ownProductId: number, modelId: number) => {
    await unlinkModel(ownProductId, modelId);
    await refresh();
  }, [refresh]);

  const value = useMemo(() => ({ state, reload, create, unlink }), [state, reload, create, unlink]);
  return <OwnProductsContext value={value}>{children}</OwnProductsContext>;
}

export function useOwnProducts(): OwnProducts {
  const own = useContext(OwnProductsContext);
  if (!own) throw new Error("useOwnProducts outside OwnProductsProvider");
  return own;
}
