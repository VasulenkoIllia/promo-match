import { type SubmitEvent, useCallback, useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { announce } from "@/lib/announce";
import type { OwnProductItem, OwnProductsQuery } from "@/core/assortment-api";
import { isTextInvalid, MAX_ASSORTMENT_TEXT_CHARS, MAX_ASSORTMENT_WORDS } from "@/core/assortment-query";
import { linkTypeName, ownProductErrorOf } from "@/core/text";
import { useWords } from "@/core/words";
import { fetchOwnProductCard, fetchOwnProductsPage } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { TextField } from "@/app/TextField";
import { useLoad } from "@/app/use-load";
import { ProductLine } from "./ProductLine";
import type { Choice } from "./VariantForm";

const SHOWN_PRODUCTS = 12;

interface PickProps {
  onPick: (choice: Choice) => void;
}

// The suppliers' models on sale our product is linked to: which one it is bought as, or none
function Models({ product, onPick }: PickProps & { product: OwnProductItem }) {
  const words = useWords();
  const { t } = words;
  const load = useCallback((signal: AbortSignal) => fetchOwnProductCard(product.id, signal), [product.id]);
  const { state, reload } = useLoad(load);
  if (state.kind === "loading") return <p role="status" className="text-sm text-muted-foreground">{t("orders.add.ownFinding")}</p>;
  if (state.kind === "error") {
    return (
      <ErrorNote error={ownProductErrorOf(state.error)}>
        <Button type="button" variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
      </ErrorNote>
    );
  }
  const models = state.value.links.filter(({ source, isActive }) => source.kind === "supplier" && isActive);
  const pick = (modelId: number | null, about: string | null) => onPick({ ownProductId: product.id, modelId, name: product.name, about, quantities: [] });
  return (
    <div className="space-y-3 rounded-md border p-3">
      <p className="text-sm font-medium">{t("orders.add.ownBoughtAs")}</p>
      {models.length ? (
        <ul className="divide-y" aria-label={t("orders.add.ownModels", { name: product.name })}>
          {models.map((model) => {
            const name = model.name ?? model.code;
            // Not our product itself, and it would stand in the order under our name
            const analog = model.type === "analog" ? linkTypeName(words, model.type) : null;
            const about = [model.source.name, model.code, analog].filter(Boolean).join(" · ");
            return (
              <ProductLine key={model.modelId} photo={model.photo} name={name} about={about} action={{
                label: t("orders.add.choose"), name: t("orders.add.chooseOf", { name, source: model.source.name, code: model.code }), onPress: () => pick(model.modelId, about),
              }} />
            );
          })}
        </ul>
      ) : <p className="text-sm text-muted-foreground">{t("orders.add.ownNoModels")}</p>}
      <Button type="button" size="sm" variant="outline" className="relative touch-target" aria-label={t("orders.add.ownAloneOf", { name: product.name })}
        onClick={() => pick(null, null)}>
        {t("orders.add.ownAlone")}
      </Button>
    </div>
  );
}

function Products({ query, onPick }: PickProps & { query: OwnProductsQuery }) {
  const { t, format } = useWords();
  const load = useCallback((signal: AbortSignal) => fetchOwnProductsPage(query, signal), [query]);
  const { state, reload } = useLoad(load);
  const [openId, setOpenId] = useState<number | null>(null);
  const { items, total } = state.kind === "ok" ? state.value : { items: [], total: 0 };
  const shown = items.slice(0, SHOWN_PRODUCTS);
  const summary = t(!total ? "orders.add.ownNone" : total > shown.length ? "orders.add.ownFirst" : "orders.add.ownFound",
    { shown: format.number(shown.length), total: format.number(total) });
  // The focus stays in the field, and a line drawn together with its text is not read out
  const said = state.kind === "ok" ? summary : null;
  useEffect(() => (said === null ? undefined : announce(said)), [said]);
  if (state.kind === "loading") return <p role="status" className="text-sm text-muted-foreground">{t("orders.add.ownFinding")}</p>;
  if (state.kind === "error") {
    return (
      <ErrorNote error={ownProductErrorOf(state.error)}>
        <Button type="button" variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
      </ErrorNote>
    );
  }
  return (
    <div className="space-y-1">
      <p className="text-sm text-muted-foreground">{summary}</p>
      {shown.length ? (
        <ul className="divide-y" aria-label={t("orders.add.ownList")}>
          {shown.map((product) => (
            <ProductLine key={product.id} photo={product.cover} name={product.name} about={[product.code, product.category?.name].filter(Boolean).join(" · ")} action={{
              label: t("orders.add.choose"), name: t("orders.add.ownChooseOf", { name: product.name }), isExpanded: openId === product.id,
              onPress: () => setOpenId(openId === product.id ? null : product.id),
            }}>
              {openId === product.id ? <Models product={product} onPick={onPick} /> : null}
            </ProductLine>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

// A product of our own range, the newest first until something is looked for; then what it is bought as
export function PickOwn({ onPick }: PickProps) {
  const { t } = useWords();
  const id = useId();
  const [text, setText] = useState("");
  // Each search is a list of its own: nobody picks from the one before it
  const [asked, setAsked] = useState<{ id: number; query: OwnProductsQuery }>({ id: 0, query: { order: "newest" } });
  const isInvalid = isTextInvalid(text);
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isInvalid) setAsked({ id: asked.id + 1, query: { order: "newest", ...(text.trim() ? { text: text.trim() } : {}) } });
  };
  return (
    <div className="space-y-5">
      <form className="space-y-3" role="search" noValidate onSubmit={submit}>
        <TextField id={`${id}-text`} type="search" label={t("orders.add.ownText")} value={text} maxLength={MAX_ASSORTMENT_TEXT_CHARS} autoComplete="off"
          onChange={setText} error={isInvalid ? t("orders.searchInvalid", { max: MAX_ASSORTMENT_WORDS }) : null} />
        <Button type="submit" size="sm">{t("orders.add.ownFind")}</Button>
      </form>
      <Products key={asked.id} query={asked.query} onPick={onPick} />
    </div>
  );
}
