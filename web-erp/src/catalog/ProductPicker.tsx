import { type ReactNode, type SubmitEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { FormSelect } from "@/components/erp/form-select";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SCOPE_KINDS, type SourceScope } from "@/core/api";
import { CatalogPhoto } from "@/core/CatalogPhoto";
import type { CatalogBody, CatalogItem } from "@/core/catalog-api";
import { MAX_CATALOG_TEXT_CHARS, MAX_CATALOG_WORDS, wordsOf } from "@/core/catalog-query";
import { catalogErrorText } from "@/core/catalog-text";
import { type ErrorText, errorTextFor } from "@/core/text";
import { useWords } from "@/core/words";
import { announce } from "@/lib/announce";
import { fetchCatalogPage, fetchSearchOptions } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { useLoad } from "@/app/use-load";
import { itemPriceText } from "./CatalogItemCard";
import { cardUrlOf } from "./model-link";

// More are told apart by one more word, not by reading on
const SHOWN_CANDIDATES = 12;
const LINK = "relative touch-target text-primary underline-offset-4 hover:underline";

// What is done with a product found
export interface Picking {
  label: string;
  // The label with the product's name, source and code, as each row has the same button
  labelOf: (about: { name: string; source: string; code: string }) => string;
  // On the button of a product taken already, which is not pressed
  takenText: string;
  takenIds: ReadonlySet<number>;
  isBusy: boolean;
  // place: the id of the button pressed, which alone shows it. A new search has new places, so an old failure is not said again
  failure: { place: string; error: ErrorText } | null;
  onPick: (item: CatalogItem, place: string) => void;
  // Under the product: what the pick came back with. place: as onPick's
  noteOf?: (item: CatalogItem, place: string) => ReactNode;
}

// A product found: enough to see which one it is, its card in a tab of its own, so the form stays
function Candidate({ item, picking }: { item: CatalogItem; picking: Picking }) {
  const words = useWords();
  const { t } = words;
  const place = useId();
  const name = item.name ?? item.code;
  const about = { name, source: item.source.name, code: item.code };
  const isTaken = picking.takenIds.has(item.modelId);
  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-start gap-3">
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
          {picking.failure?.place === place ? <ErrorNote error={picking.failure.error} /> : null}
        </div>
        {/* One button before and after: the focus stays on it, at its product, for the next one */}
        <Button id={place} type="button" size="sm" variant={isTaken ? "ghost" : "default"} className="relative touch-target" disabled={isTaken || picking.isBusy}
          focusableWhenDisabled aria-label={isTaken ? `${picking.takenText}: ${name}, ${about.source}, ${item.code}` : picking.labelOf(about)} onClick={() => picking.onPick(item, place)}>
          {isTaken ? picking.takenText : picking.label}
        </Button>
      </div>
      {picking.noteOf?.(item, place)}
    </li>
  );
}

// The catalogue's own search by code and name: free, without vectors
function Candidates({ body, picking }: { body: CatalogBody; picking: Picking }) {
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
          {shown.map((item) => <Candidate key={item.modelId} item={item} picking={picking} />)}
        </ul>
      ) : null}
    </div>
  );
}

// A choice of where to look: one source by its code, or every one of a scope
const SCOPE_CHOICES = ["suppliers", "competitors"] as const;
type ScopeChoice = (typeof SCOPE_CHOICES)[number];
const scopeChoice = (scope: ScopeChoice) => `scope:${scope}`;

interface ProductPickerProps {
  // The form's name
  label: string;
  // Whose products are looked for
  scope: SourceScope;
  sourceLabel: string;
  textHint: string;
  // The source chosen at first
  source: string | null;
  picking: Picking;
  // Under the fields: what else the pick depends on
  children?: ReactNode;
  // Beside «Знайти»
  actions?: ReactNode;
}

// Finds products of the catalogue by code or name, for a form that takes them
export function ProductPicker({ label, scope, sourceLabel, textHint, source: firstSource, picking, children, actions }: ProductPickerProps) {
  const { t } = useWords();
  const options = useLoad(fetchSearchOptions).state;
  const [text, setText] = useState("");
  const [source, setSource] = useState(firstSource);
  const [asked, setAsked] = useState<{ id: number; body: CatalogBody } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const ids = { text: useId(), source: useId() };
  const sources = options.kind === "ok" ? options.value.sources.filter(({ kind }) => SCOPE_KINDS[scope].includes(kind)) : [];
  const scopes = scope === "all" ? SCOPE_CHOICES : [];
  const chosenScope = scopes.find((each) => scopeChoice(each) === source);
  const chosen = sources.some(({ code }) => code === source) ? source : null;
  const words = wordsOf(text).length;
  const isTooLong = words > MAX_CATALOG_WORDS;

  useEffect(() => input.current?.focus(), []);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    // The refusal of a pick going on stands beside the product pressed, which a new search would take away
    if (!words || isTooLong || picking.isBusy) return;
    const body: CatalogBody = {
      scope: chosenScope ?? scope, text: text.trim(), ...(chosen ? { filters: { sources: [chosen] } } : {}), order: "code", page: 1,
    };
    setAsked((last) => ({ id: (last?.id ?? 0) + 1, body }));
  };

  return (
    <>
      <form className="space-y-3" aria-label={label} noValidate onSubmit={submit}>
        <FieldGroup className="gap-3">
          <Field data-invalid={isTooLong || undefined}>
            <FieldLabel htmlFor={ids.text}>{t("catalog.text")}</FieldLabel>
            <Input id={ids.text} ref={input} type="search" maxLength={MAX_CATALOG_TEXT_CHARS} value={text}
              aria-invalid={isTooLong || undefined} aria-describedby={`${ids.text}-hint`} onChange={(event) => setText(event.target.value)} />
            {isTooLong
              ? <FieldError id={`${ids.text}-hint`}>{t("catalog.textInvalid", { max: MAX_CATALOG_WORDS })}</FieldError>
              : <FieldDescription id={`${ids.text}-hint`}>{textHint}</FieldDescription>}
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.source}>{sourceLabel}</FieldLabel>
            <FormSelect<string | null>
              id={ids.source}
              items={[
                { value: null, label: t("catalog.pair.allSources") },
                ...scopes.map((each) => ({ value: scopeChoice(each), label: t(`catalog.scopes.${each}`) })),
                ...sources.map(({ code, name }) => ({ value: code, label: name })),
              ]}
              value={chosen ?? (chosenScope ? scopeChoice(chosenScope) : null)}
              onValueChange={setSource}
            />
            {options.kind === "error" ? <FieldDescription>{t("catalog.pair.sourcesFailed")}</FieldDescription> : null}
          </Field>
          {children}
        </FieldGroup>
        <div className="flex flex-wrap gap-2">
          {/* Waits for the sources: the one asked for at first is not known to be there before */}
          <Button type="submit" size="sm" disabled={!words || isTooLong || picking.isBusy || options.kind === "loading"} focusableWhenDisabled>
            {t("catalog.pair.find")}
          </Button>
          {actions}
        </div>
      </form>
      {asked ? <Candidates key={asked.id} body={asked.body} picking={picking} /> : null}
    </>
  );
}
