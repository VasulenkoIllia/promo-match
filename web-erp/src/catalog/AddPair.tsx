import { type SubmitEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { FormSelect } from "@/components/erp/form-select";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SCOPE_KINDS, type SourceKind } from "@/core/api";
import { CatalogPhoto } from "@/core/CatalogPhoto";
import type { CatalogBody, CatalogItem } from "@/core/catalog-api";
import { MAX_CATALOG_TEXT_CHARS, MAX_CATALOG_WORDS, wordsOf } from "@/core/catalog-query";
import { catalogErrorText } from "@/core/catalog-text";
import { errorTextFor } from "@/core/text";
import { useWords } from "@/core/words";
import { announce } from "@/lib/announce";
import { fetchCatalogPage, fetchSearchOptions } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { useLoad } from "@/app/use-load";
import { itemPriceText } from "./CatalogItemCard";
import { cardUrlOf, type Pairing } from "./model-link";
import type { OtherModel, Pairs } from "./use-pairs";

// More are told apart by one more word, not by reading on
const SHOWN_CANDIDATES = 12;
const LINK = "relative touch-target text-primary underline-offset-4 hover:underline";

interface CandidateProps {
  item: CatalogItem;
  isPaired: boolean;
  pairs: Pick<Pairs, "isPending" | "failure">;
  onPut: (item: CatalogItem, place: string) => void;
}

// A product found: enough to see that it is the same one, its card in a tab of its own, so the form stays
function Candidate({ item, isPaired, pairs, onPut }: CandidateProps) {
  const words = useWords();
  const { t } = words;
  const place = useId();
  const name = item.name ?? item.code;
  const about = { name, source: item.source.name, code: item.code };
  return (
    <li className="flex flex-wrap items-start gap-3 py-3">
      <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted *:size-full *:object-contain">
        {item.photo ? <CatalogPhoto url={item.photo.url} thumbUrl={item.photo.thumbUrl} alt="" /> : null}
      </div>
      <div className="min-w-40 flex-1 space-y-1 text-sm">
        <p className="text-muted-foreground">{item.source.name} · {item.code}</p>
        <p className="font-medium break-words" lang={item.textLanguage}>{name}</p>
        <p className="text-muted-foreground">{itemPriceText(words, item, (price) => t("catalog.from", { price }))}</p>
        <a className={LINK} href={cardUrlOf(item.modelId)} target="_blank" rel="noreferrer" aria-label={t("catalog.matches.cardOf", about)}>
          {t("catalog.matches.card")}
        </a>
        {pairs.failure?.place === place ? <ErrorNote error={pairs.failure.error} /> : null}
      </div>
      {isPaired ? <p className="text-sm text-muted-foreground">{t("catalog.pair.already")}</p> : (
        <Button type="button" size="sm" className="relative touch-target" disabled={pairs.isPending} focusableWhenDisabled
          aria-label={t("catalog.pair.sameOf", about)} onClick={() => onPut(item, place)}>
          {t("catalog.pair.same")}
        </Button>
      )}
    </li>
  );
}

interface CandidatesProps extends Omit<CandidateProps, "item" | "isPaired"> {
  body: CatalogBody;
  paired: ReadonlySet<number>;
}

// The catalogue's own search by code and name: free, without vectors
function Candidates({ body, paired, ...rest }: CandidatesProps) {
  const { t, format } = useWords();
  const load = useCallback((signal: AbortSignal) => fetchCatalogPage(body, signal), [body]);
  const { state, reload } = useLoad(load);
  const { items, total } = state.kind === "ok" ? state.value : { items: [], total: 0 };
  const shown = items.slice(0, SHOWN_CANDIDATES);
  const summary = total > shown.length
    ? t("catalog.pair.first", { shown: format.number(shown.length), total: format.number(total) })
    : t(total ? "catalog.pair.found" : "catalog.pair.none", { total: format.number(total) });
  // The focus stays in the field, and a line drawn together with its text is not read out
  const said = state.kind === "ok" ? summary : null;
  useEffect(() => (said === null ? undefined : announce(said)), [said]);
  if (state.kind === "loading") return <p role="status" className="text-sm text-muted-foreground">{t("catalog.pair.finding")}</p>;
  if (state.kind === "error") {
    return (
      <ErrorNote error={errorTextFor(state.error, catalogErrorText)}>
        <Button type="button" variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
      </ErrorNote>
    );
  }
  return (
    <div className="space-y-1">
      <p className="text-sm text-muted-foreground">{summary}</p>
      {shown.length ? (
        <ul className="divide-y" aria-label={t("catalog.pair.list")}>
          {shown.map((item) => <Candidate key={item.modelId} item={item} isPaired={paired.has(item.modelId)} {...rest} />)}
        </ul>
      ) : null}
    </div>
  );
}

interface PairFormProps {
  id: string;
  modelName: string;
  // Whose products are looked for: the other side of the card's
  scope: "suppliers" | "competitors";
  source: string | null;
  paired: ReadonlySet<number>;
  pairs: Pairs;
  onPut: (item: CatalogItem, place: string) => void;
  onClose: () => void;
}

function PairForm({ id, modelName, scope, source: firstSource, paired, pairs, onPut, onClose }: PairFormProps) {
  const { t } = useWords();
  const options = useLoad(fetchSearchOptions).state;
  const [text, setText] = useState("");
  const [source, setSource] = useState(firstSource);
  const [asked, setAsked] = useState<{ id: number; body: CatalogBody } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const ids = { text: useId(), source: useId() };
  const sources = options.kind === "ok" ? options.value.sources.filter(({ kind }) => SCOPE_KINDS[scope].includes(kind)) : [];
  const chosen = sources.some(({ code }) => code === source) ? source : null;
  const words = wordsOf(text).length;
  const isTooLong = words > MAX_CATALOG_WORDS;

  useEffect(() => input.current?.focus(), []);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    // A pair being saved closes the form, and its refusal stands beside the product pressed
    if (!words || isTooLong || pairs.isPending) return;
    const body: CatalogBody = { scope, text: text.trim(), ...(chosen ? { filters: { sources: [chosen] } } : {}), order: "code", page: 1 };
    setAsked((last) => ({ id: (last?.id ?? 0) + 1, body }));
  };

  return (
    <div id={id} className="space-y-3 rounded-md border p-3">
      <form className="space-y-3" aria-label={t("catalog.pair.openOf", { name: modelName })} noValidate onSubmit={submit}>
        <p className="text-sm text-muted-foreground">{t("catalog.pair.hint")}</p>
        <FieldGroup className="gap-3">
          <Field data-invalid={isTooLong || undefined}>
            <FieldLabel htmlFor={ids.text}>{t("catalog.text")}</FieldLabel>
            <Input id={ids.text} ref={input} type="search" maxLength={MAX_CATALOG_TEXT_CHARS} value={text}
              aria-invalid={isTooLong || undefined} aria-describedby={`${ids.text}-hint`} onChange={(event) => setText(event.target.value)} />
            {isTooLong
              ? <FieldError id={`${ids.text}-hint`}>{t("catalog.textInvalid", { max: MAX_CATALOG_WORDS })}</FieldError>
              : <FieldDescription id={`${ids.text}-hint`}>{t(`catalog.pair.textHint.${scope}`, { max: MAX_CATALOG_WORDS })}</FieldDescription>}
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.source}>{t(`catalog.pair.source.${scope}`)}</FieldLabel>
            <FormSelect<string | null>
              id={ids.source}
              items={[{ value: null, label: t("catalog.pair.allSources") }, ...sources.map(({ code, name }) => ({ value: code, label: name }))]}
              value={chosen}
              onValueChange={setSource}
            />
            {options.kind === "error" ? <FieldDescription>{t("catalog.pair.sourcesFailed")}</FieldDescription> : null}
          </Field>
        </FieldGroup>
        <div className="flex flex-wrap gap-2">
          {/* Waits for the sources: the one the comparison asked for is not known to be there before */}
          <Button type="submit" size="sm" disabled={!words || isTooLong || pairs.isPending || options.kind === "loading"} focusableWhenDisabled>{t("catalog.pair.find")}</Button>
          <Button type="button" size="sm" variant="outline" disabled={pairs.isPending} onClick={onClose}>{t("catalog.pair.cancel")}</Button>
        </div>
      </form>
      {asked ? <Candidates key={asked.id} body={asked.body} paired={paired} pairs={pairs} onPut={onPut} /> : null}
    </div>
  );
}

interface AddPairProps {
  modelName: string;
  // The card's own product
  kind: SourceKind;
  // The form is open from the start: the comparison's link asked for it
  pairing: Pairing | null;
  paired: ReadonlySet<number>;
  pairs: Pairs;
  // After the pair is there; the form has closed
  onAdded: (other: OtherModel) => void;
}

// «Додати пару» on a product's card (stage 4 of the price comparison, owner's decision 2026-12-30): the same product on
// the other side, found in our catalogue and said to be the same
export function AddPair({ modelName, kind, pairing, paired, pairs, onAdded }: AddPairProps) {
  const { t } = useWords();
  const [isOpen, setIsOpen] = useState(pairing !== null);
  const button = useRef<HTMLButtonElement>(null);
  const formId = useId();
  // The focus is inside the form, which goes
  const close = () => {
    setIsOpen(false);
    button.current?.focus();
  };
  const put = async (item: CatalogItem, place: string) => {
    if (!await pairs.decide(item, true, place)) return;
    close();
    onAdded(item);
  };
  return (
    <div className="space-y-2">
      <Button ref={button} type="button" size="sm" variant="outline" className="relative touch-target" aria-expanded={isOpen}
        aria-controls={isOpen ? formId : undefined} aria-label={t("catalog.pair.openOf", { name: modelName })}
        disabled={pairs.isPending} focusableWhenDisabled onClick={() => setIsOpen(!isOpen)}>
        {t("catalog.pair.open")}
      </Button>
      {isOpen ? (
        <PairForm
          id={formId}
          modelName={modelName}
          scope={kind === "supplier" ? "competitors" : "suppliers"}
          source={pairing?.source ?? null}
          paired={paired}
          pairs={pairs}
          onPut={(item, place) => void put(item, place)}
          onClose={close}
        />
      ) : null}
    </div>
  );
}
