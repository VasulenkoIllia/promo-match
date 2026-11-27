import { type SubmitEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "@/components/erp/page-header";
import { LoadingFallback, PageState } from "@/components/erp/page-state";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { announce } from "@/lib/announce";
import { MODULE_ICONS, STATUS_ICONS } from "@/lib/icons";
import type { LinkedModel, OwnProductEntry } from "@web/api";
import { CatalogPhoto } from "@web/CatalogPhoto";
import { type ErrorText, linkTypeName } from "@web/text";
import { ErrorNote } from "@/app/ErrorNote";
import { useOwnProducts } from "@/app/own-products";
import { usePageHeading } from "@/app/page-heading";
import { ownProductErrorOf } from "@web/useOwnProducts";

// The API's bounds (src/own-products/request.ts), also for the link form of a search card
export const MAX_NAME_CHARS = 200;
export const MAX_CODE_CHARS = 60;

function CreateCard() {
  const { t } = useTranslation();
  const own = useOwnProducts();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [isNameMissing, setIsNameMissing] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<ErrorText | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const ids = { name: useId(), code: useId() };

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending) return;
    if (!name.trim()) {
      setIsNameMissing(true);
      nameField.current?.focus();
      return;
    }
    setIsPending(true);
    setError(null);
    setCreated(null);
    try {
      const product = await own.create({ name, code });
      setName("");
      setCode("");
      setCreated(product.name);
    } catch (caught) {
      setError(ownProductErrorOf(caught));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle><h2>{t("own.newTitle")}</h2></CardTitle>
      </CardHeader>
      <CardContent>
        <form className="space-y-4" noValidate onSubmit={(event) => void submit(event)}>
          <FieldGroup>
            <Field data-invalid={isNameMissing || undefined}>
              <FieldLabel htmlFor={ids.name}>{t("own.name")}</FieldLabel>
              <Input
                ref={nameField}
                id={ids.name}
                maxLength={MAX_NAME_CHARS}
                value={name}
                aria-invalid={isNameMissing || undefined}
                aria-describedby={isNameMissing ? `${ids.name}-error` : undefined}
                onChange={(event) => {
                  setName(event.target.value);
                  setIsNameMissing(false);
                }}
              />
              {isNameMissing ? <FieldError id={`${ids.name}-error`}>{t("own.nameMissing")}</FieldError> : null}
            </Field>
            <Field>
              <FieldLabel htmlFor={ids.code}>{t("own.code")}</FieldLabel>
              <Input
                id={ids.code}
                maxLength={MAX_CODE_CHARS}
                value={code}
                aria-describedby={`${ids.code}-hint`}
                onChange={(event) => setCode(event.target.value)}
              />
              <FieldDescription id={`${ids.code}-hint`}>{t("own.codeHint")}</FieldDescription>
            </Field>
          </FieldGroup>
          {error ? <ErrorNote error={error} /> : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={isPending} focusableWhenDisabled>{t("own.create")}</Button>
            <span role="status" className="text-sm text-muted-foreground">
              {created ? t("own.created", { name: created }) : ""}
            </span>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function LinkedModelRow({ ownProductId, model, onUnlinked }: { ownProductId: number; model: LinkedModel; onUnlinked: () => void }) {
  const { t } = useTranslation();
  const own = useOwnProducts();
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<ErrorText | null>(null);
  const title = model.name ?? t("own.noName");
  const Warn = STATUS_ICONS.warning;

  // On success the row goes with the list read after it, and the focus with it: the card's heading takes it
  const unlink = async () => {
    setIsPending(true);
    setError(null);
    try {
      await own.unlink(ownProductId, model.modelId);
      announce(t("own.unlinked", { name: title }));
      onUnlinked();
    } catch (caught) {
      setError(ownProductErrorOf(caught));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <li className="flex flex-wrap items-start gap-3 py-3">
      <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted *:size-full *:object-contain">
        {model.photoUrl
          ? <CatalogPhoto url={model.photoUrl} thumbUrl={model.photoThumbUrl} alt="" />
          : <span className="text-xs text-muted-foreground">{t("own.noPhoto")}</span>}
      </div>
      {/* The name keeps a width of its own: on a phone the type and the button go to the next line */}
      <div className="min-w-40 flex-1 space-y-1">
        <p className="text-sm text-muted-foreground">{model.source.name} · {model.code}</p>
        <p className="font-medium break-words">{title}</p>
        {model.isActive ? null : (
          <p className="flex items-center gap-1.5 text-sm text-warning-foreground">
            <Warn aria-hidden className="size-3.5 shrink-0" />
            {t("own.notInCatalog")}
          </p>
        )}
        {error ? <ErrorNote error={error} /> : null}
      </div>
      <div className="ml-auto flex items-center gap-2">
        <Badge variant="secondary">{linkTypeName(model.type)}</Badge>
        <Button
          variant="outline"
          size="sm"
          className="relative touch-target"
          disabled={isPending}
          focusableWhenDisabled
          aria-label={t("own.unlinkModel", { name: title })}
          onClick={() => void unlink()}
        >
          {t("own.unlink")}
        </Button>
      </div>
    </li>
  );
}

function ProductCard({ product }: { product: OwnProductEntry }) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-baseline gap-2">
          <h3 ref={heading} tabIndex={-1} className="break-words focus-visible:outline-none">{product.name}</h3>
          {product.code ? <Badge variant="outline">{product.code}</Badge> : null}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {product.links.length ? (
          <ul className="divide-y">
            {product.links.map((model) => (
              <LinkedModelRow
                key={model.modelId}
                ownProductId={product.id}
                model={model}
                onUnlinked={() => heading.current?.focus()}
              />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t("own.noLinks")}</p>
        )}
      </CardContent>
    </Card>
  );
}

function ProductList() {
  const { t } = useTranslation();
  const { state, reload } = useOwnProducts();
  const Warn = STATUS_ICONS.warning;
  if (state.kind === "loading") return <LoadingFallback className="py-12" />;
  if (state.kind === "error") {
    return (
      <ErrorNote error={ownProductErrorOf(state.error)}>
        <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
      </ErrorNote>
    );
  }
  const { products, isComplete } = state.value;
  if (!products.length) {
    return <PageState kind="empty" icon={MODULE_ICONS.F1} title={t("own.empty")} description={t("own.emptyHint")} />;
  }
  return (
    <div className="space-y-4">
      {isComplete ? null : (
        <Alert variant="warning">
          <Warn aria-hidden />
          <AlertDescription>{t("own.incomplete")}</AlertDescription>
        </Alert>
      )}
      {products.map((product) => <ProductCard key={product.id} product={product} />)}
    </div>
  );
}

// The list is the shell's (src/app/own-products.tsx): its menu item counts it, and it is not read again on each opening
export function OwnProductsPage() {
  const { t } = useTranslation();
  const headingId = useId();
  const heading = usePageHeading(useOwnProducts().state.kind !== "loading");
  return (
    <div className="space-y-6">
      <PageHeader title={t("own.title")} description={t("own.description")} headingRef={heading} />
      <div className="grid items-start gap-6 lg:grid-cols-3">
        <CreateCard />
        <section aria-labelledby={headingId} className="space-y-4 lg:col-span-2">
          <h2 id={headingId} className="sr-only">{t("own.listLabel")}</h2>
          <ProductList />
        </section>
      </div>
    </div>
  );
}
