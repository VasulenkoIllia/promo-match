import { type SubmitEvent, useEffect, useId, useRef, useState } from "react";
import { FormSelect } from "@/components/erp/form-select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { LinkType, ModelLink } from "@/core/api";
import { type ErrorText, linkTypeName, ownLinkedText, ownOptionText, ownProductErrorOf } from "@/core/text";
import { useWords } from "@/core/words";
import { MAX_CODE_CHARS, MAX_NAME_CHARS, useOwnProducts } from "@/app/own-products";

// The value of the choice that makes a new own product; the others are ids
const NEW_PRODUCT = "new";
const LINK_TYPES: LinkType[] = ["same", "analog"];

interface LinkFormProps {
  id: string;
  modelId: number;
  // For the form's accessible name: the cards show up to 100 of these forms
  modelName: string;
  links: ModelLink[];
  // While the product is made and linked: the button that opens the form waits too (ModelLinks)
  isPending: boolean;
  onPending: (isPending: boolean) => void;
  onClose: () => void;
  // After the link: a card that reads its marks itself (the catalogue's) reads them again
  onLinked?: () => void;
}

// The model linked to an own product, or to a new one made here
function LinkForm({ id, modelId, modelName, links, isPending, onPending, onClose, onLinked }: LinkFormProps) {
  const words = useWords();
  const { t } = words;
  const own = useOwnProducts();
  const list = own.state;
  const products = list.kind === "ok" ? list.value.products : [];
  const [picked, setPicked] = useState<string | null>(null);
  const [fields, setFields] = useState({ name: "", code: "" });
  const [type, setType] = useState<LinkType>("same");
  const [error, setError] = useState<ErrorText | null>(null);
  const product = useRef<HTMLButtonElement>(null);
  const ids = { product: useId(), type: useId(), name: useId(), code: useId() };
  // With no own products yet, a new one is the only choice; while the list is not read, that is not known
  const hasNoProducts = list.kind === "ok" && !products.length;
  const choice = picked ?? (hasNoProducts ? NEW_PRODUCT : null);
  const isNew = choice === NEW_PRODUCT;
  const canSubmit = isNew ? Boolean(fields.name.trim()) : Boolean(choice);

  useEffect(() => product.current?.focus(), []);

  // A product the model is linked to already offers its type, so that sending the form does not flip it unnoticed
  const pick = (value: string | null) => {
    setPicked(value);
    setError(null);
    const linked = links.find((link) => String(link.ownProductId) === value);
    if (linked) setType(linked.type);
  };

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending || !canSubmit) return;
    onPending(true);
    setError(null);
    try {
      const ownProductId = isNew ? (await own.create(fields)).id : Number(choice);
      // A link that fails next must not make the product a second time
      setPicked(String(ownProductId));
      await own.link(ownProductId, modelId, type);
      onLinked?.();
      onClose();
    } catch (caught) {
      setError(ownProductErrorOf(caught));
      onPending(false);
    }
  };

  const items = [
    ...products.map((each) => ({
      value: String(each.id), label: ownOptionText(words, each, links.find((link) => link.ownProductId === each.id)?.type),
    })),
    { value: NEW_PRODUCT, label: t("ownLink.newProduct") },
  ];
  return (
    <form
      id={id}
      className="w-full space-y-3 rounded-md border p-3"
      aria-label={t("ownLink.linkModel", { name: modelName })}
      noValidate
      onSubmit={(event) => void submit(event)}
    >
      <FieldGroup className="gap-3">
        <Field>
          <FieldLabel htmlFor={ids.product}>{t("ownLink.product")}</FieldLabel>
          <FormSelect<string | null>
            id={ids.product}
            ref={product}
            items={items}
            value={choice}
            placeholder={t("ownLink.pickProduct")}
            onValueChange={pick}
          />
          {list.kind === "loading" ? <FieldDescription>{t("ownLink.loading")}</FieldDescription> : null}
          {list.kind === "error" ? <FieldError>{ownProductErrorOf(list.error).message(words)}</FieldError> : null}
          {list.kind === "ok" && !list.value.isComplete ? <FieldDescription>{t("ownLink.incomplete")}</FieldDescription> : null}
        </Field>
        {isNew ? (
          <>
            <Field>
              <FieldLabel htmlFor={ids.name}>{t("ownLink.name")}</FieldLabel>
              <Input id={ids.name} maxLength={MAX_NAME_CHARS} value={fields.name} onChange={(event) => {
                setFields({ ...fields, name: event.target.value });
                setError(null);
              }} />
            </Field>
            <Field>
              <FieldLabel htmlFor={ids.code}>{t("ownLink.code")}</FieldLabel>
              <Input id={ids.code} maxLength={MAX_CODE_CHARS} value={fields.code} aria-describedby={`${ids.code}-hint`}
                onChange={(event) => setFields({ ...fields, code: event.target.value })} />
              <FieldDescription id={`${ids.code}-hint`}>{t("ownLink.codeHint")}</FieldDescription>
            </Field>
          </>
        ) : null}
        <Field>
          <FieldLabel htmlFor={ids.type}>{t("ownLink.linkType")}</FieldLabel>
          <FormSelect<LinkType>
            id={ids.type}
            items={LINK_TYPES.map((each) => ({ value: each, label: linkTypeName(words, each) }))}
            value={type}
            onValueChange={setType}
          />
        </Field>
      </FieldGroup>
      {error ? <FieldError>{error.message(words)}</FieldError> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={isPending || !canSubmit} focusableWhenDisabled>
          {isPending ? t("ownLink.linking") : t("ownLink.link")}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={isPending} onClick={onClose}>{t("ownLink.cancel")}</Button>
      </div>
    </form>
  );
}

interface ModelLinksProps {
  modelId: number;
  modelName: string;
  links: ModelLink[];
  onLinked?: () => void;
}

// On a result card and a catalogue card: the own products the model is linked to, and the form that links it to one more
export function ModelLinks({ modelId, modelName, links, onLinked }: ModelLinksProps) {
  const words = useWords();
  const [isOpen, setIsOpen] = useState(false);
  // A product being made and linked: closing and opening the form then would show it empty while the call goes on, and
  // let the same product be made twice
  const [isPending, setIsPending] = useState(false);
  const openButton = useRef<HTMLButtonElement>(null);
  const formId = useId();

  // The focus is inside the form, which goes: without this, the keyboard would start over from the top of the page
  const close = () => {
    setIsOpen(false);
    setIsPending(false);
    openButton.current?.focus();
  };

  return (
    <div className="w-full space-y-2">
      {links.length > 0 ? (
        <ul className="flex flex-wrap gap-1">
          {links.map((link) => (
            <li key={link.ownProductId}>
              <Badge variant={link.type === "same" ? "success" : "info"} className="h-auto whitespace-normal">
                {ownLinkedText(words, link.type, link.ownProductName)}
              </Badge>
            </li>
          ))}
        </ul>
      ) : null}
      <Button
        ref={openButton}
        type="button"
        size="sm"
        variant="outline"
        className="relative touch-target"
        aria-expanded={isOpen}
        aria-controls={isOpen ? formId : undefined}
        aria-label={words.t("ownLink.linkModel", { name: modelName })}
        disabled={isPending}
        focusableWhenDisabled
        onClick={() => setIsOpen(!isOpen)}
      >
        {words.t("ownLink.linkOpen")}
      </Button>
      {isOpen ? (
        <LinkForm
          id={formId}
          modelId={modelId}
          modelName={modelName}
          links={links}
          isPending={isPending}
          onPending={setIsPending}
          onClose={close}
          onLinked={onLinked}
        />
      ) : null}
    </div>
  );
}
