import { createContext, type ReactNode, useCallback, useContext, useMemo, useRef, useState } from "react";
import type { LinkType, ModelLink, NewOwnProduct, OwnProduct, OwnProductList } from "@/core/api";
import type { OwnProductCard, OwnProductChange } from "@/core/assortment-api";
import { keptLinks, linksByModel } from "@/core/format";
import { changeOwnProduct, createOwnProduct, fetchModelLinks, fetchOwnProducts, linkModel, unlinkModel } from "./api";
import { isUnauthorized } from "./session-guard";
import { type Loaded, useLoad } from "./use-load";

// The API's bounds (src/own-products/request.ts), for «Наш склад» and the link form of a search or catalogue card
export const MAX_NAME_CHARS = 200;
export const MAX_CODE_CHARS = 60;

// The own products of the shell: its menu counts them, their page shows them, and the search's cards mark the models
// linked to them. The list and the marks are read again after every change, so they cannot disagree.
interface OwnProducts extends Pick<Loaded<OwnProductList>, "state" | "reload"> {
  // The links of the models the search shows, for the marks on their cards
  linksOfModels: ReadonlyMap<number, ModelLink[]>;
  hasMarksFailed: boolean;
  // The models a new search shows
  showModels: (modelIds: number[]) => void;
  // These four throw the call's error: the form that called shows it
  create: (input: NewOwnProduct) => Promise<OwnProduct>;
  link: (ownProductId: number, modelId: number, type: LinkType) => Promise<void>;
  unlink: (ownProductId: number, modelId: number) => Promise<void>;
  // The card after the change: a new name or the archive changes the list of the link form and the menu's count
  change: (id: number, change: OwnProductChange) => Promise<OwnProductCard>;
}

interface Marks {
  byModel: ReadonlyMap<number, ModelLink[]>;
  hasFailed: boolean;
}

const NO_MARKS: Marks = { byModel: new Map(), hasFailed: false };

// The marks of the models on screen; a read that a newer one replaced is aborted, so its late answer does not
// overwrite the newer one
function useMarks() {
  const [marks, setMarks] = useState<Marks>(NO_MARKS);
  const shownModels = useRef<number[]>([]);
  const reading = useRef<AbortController | null>(null);

  const readMarks = useCallback(async () => {
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    const modelIds = shownModels.current;
    try {
      const links = modelIds.length ? await fetchModelLinks(modelIds, controller.signal) : [];
      if (!controller.signal.aborted) {
        setMarks((current) => ({ byModel: keptLinks(current.byModel, linksByModel(links)), hasFailed: false }));
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      // A 401 ends the session on screen (session-guard.ts): nothing for the console
      if (!isUnauthorized(error)) console.error(error);
      setMarks((current) => ({ ...current, hasFailed: true }));
    }
  }, []);

  const showModels = useCallback((modelIds: number[]) => {
    shownModels.current = modelIds;
    void readMarks();
  }, [readMarks]);

  return { marks, readMarks, showModels };
}

const OwnProductsContext = createContext<OwnProducts | null>(null);

export function OwnProductsProvider({ children }: { children: ReactNode }) {
  const { state, reload, refresh } = useLoad(fetchOwnProducts);
  const { marks, readMarks, showModels } = useMarks();

  const create = useCallback(async (input: NewOwnProduct) => {
    const product = await createOwnProduct(input);
    await refresh();
    return product;
  }, [refresh]);

  const link = useCallback(async (ownProductId: number, modelId: number, type: LinkType) => {
    await linkModel(ownProductId, modelId, type);
    await Promise.all([refresh(), readMarks()]);
  }, [refresh, readMarks]);

  const unlink = useCallback(async (ownProductId: number, modelId: number) => {
    await unlinkModel(ownProductId, modelId);
    await Promise.all([refresh(), readMarks()]);
  }, [refresh, readMarks]);

  // The menu and the marks are read again after a failure too: the server answers after its write, so a card it could
  // not read back (504) still has the change stored
  const change = useCallback(async (id: number, input: OwnProductChange) => {
    try {
      return await changeOwnProduct(id, input);
    } finally {
      await Promise.all([refresh(), readMarks()]);
    }
  }, [refresh, readMarks]);

  // The same object until something changes: the search's cards are memoized on it
  const value = useMemo(() => ({
    state, reload, linksOfModels: marks.byModel, hasMarksFailed: marks.hasFailed, showModels, create, link, unlink, change,
  }), [state, reload, marks, showModels, create, link, unlink, change]);
  return <OwnProductsContext value={value}>{children}</OwnProductsContext>;
}

export function useOwnProducts(): OwnProducts {
  const own = useContext(OwnProductsContext);
  if (!own) throw new Error("useOwnProducts outside OwnProductsProvider");
  return own;
}
