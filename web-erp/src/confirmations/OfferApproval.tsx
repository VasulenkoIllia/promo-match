import { type RefObject, type SubmitEvent, useCallback, useId, useState } from "react";
import { FormSelect } from "@/components/erp/form-select";
import { StatusBadge } from "@/components/erp/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { announce } from "@/lib/announce";
import type { OfferChoices, OfferedPrice, OrderConfirmations } from "@/core/confirmations-api";
import { confirmationErrorOf, startingQuantities } from "@/core/confirmations-text";
import type { OfferHead } from "@/core/offers-api";
import { moneyText, percentText } from "@/core/orders-text";
import type { ErrorText } from "@/core/text";
import { useWords } from "@/core/words";
import { approveOffer, fetchOfferChoices, withdrawApproval } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { useFinalFocus } from "@/app/use-final-focus";
import { useLoad } from "@/app/use-load";
import { ProductNote } from "@/confirmations/ProductNote";
import { type RunChange, useOrderAction } from "@/orders/use-order-changes";

interface ApprovalProps {
  orderId: number;
  offer: OfferHead;
  state: OrderConfirmations;
  run: RunChange<OrderConfirmations>;
}

interface ApproveFormProps extends ApprovalProps {
  choices: OfferChoices;
  isPending: boolean;
  // Of the approval, sent and refused
  error: ErrorText | null;
  approve: (quantities: number[]) => void;
}

function ApproveForm({ offer, state, choices: { isPerson, products }, isPending, error, approve }: ApproveFormProps) {
  const words = useWords();
  const { t, format } = words;
  const id = useId();
  const [quantities, setQuantities] = useState(() => startingQuantities(products, state.approved?.offerId === offer.id ? state.approved.quantities : null));
  const [isChecked, setIsChecked] = useState(false);
  const optionText = ({ quantity, unitPrice, total }: OfferedPrice, discountPercent: string) => {
    const sums = { pieces: format.number(quantity), price: moneyText(words, unitPrice), total: moneyText(words, total) };
    return Number(discountPercent) > 0
      ? t("confirmations.approval.optionDiscount", { ...sums, percent: percentText(words, discountPercent) }) : t("confirmations.approval.option", sums);
  };
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const missing = quantities.indexOf(null);
    setIsChecked(true);
    if (missing >= 0) document.getElementById(`${id}-${missing}`)?.focus();
    else approve(quantities.filter((quantity) => quantity !== null));
  };
  return (
    <form className="contents" noValidate onSubmit={submit}>
      <div className="space-y-4">
        {products.map(({ title, features, printNote, discountPercent, prices }, index) => {
          const quantity = quantities[index] ?? null;
          const isMissing = isChecked && quantity === null;
          const [only] = prices;
          const noteId = `${id}-${index}-note`;
          const issueId = `${id}-${index}-issue`;
          const note = <ProductNote id={noteId} features={features} printNote={printNote} />;
          return prices.length === 1 && only ? (
            <div key={index} className="space-y-1">
              <p className="font-medium break-words">{title}</p>
              {note}
              <p>{optionText(only, discountPercent)}</p>
            </div>
          ) : (
            <Field key={index} data-invalid={isMissing || undefined}>
              <FieldLabel htmlFor={`${id}-${index}`} className="break-words">{title}</FieldLabel>
              {note}
              <FormSelect<number | null> id={`${id}-${index}`} value={quantity} readOnly={isPending}
                items={[...(quantity === null ? [{ value: null, label: t("confirmations.approval.choose") }] : []),
                  ...prices.map((price) => ({ value: price.quantity, label: optionText(price, discountPercent) }))]}
                aria-invalid={isMissing || undefined} aria-describedby={isMissing ? `${issueId} ${noteId}` : noteId}
                onValueChange={(chosen) => setQuantities((now) => now.map((each, place) => (place === index ? chosen : each)))} />
              {isMissing ? <FieldError id={issueId}>{t("confirmations.approval.chooseIssue")}</FieldError> : null}
            </Field>
          );
        })}
        <p className="text-muted-foreground">{t(isPerson ? "confirmations.approval.withVat" : "confirmations.approval.net")}</p>
      </div>
      {error ? <ErrorNote error={error} /> : null}
      <DialogFooter>
        <DialogClose render={<Button variant="outline" disabled={isPending} focusableWhenDisabled />}>{t("confirmations.approval.cancel")}</DialogClose>
        <Button type="submit" disabled={isPending} focusableWhenDisabled>{t(isPending ? "confirmations.approval.saving" : "confirmations.approval.approve")}</Button>
      </DialogFooter>
    </form>
  );
}

// Mounted with the dialog: the offer's prices are read when it opens
function ApproveDialog(props: Omit<ApproveFormProps, "choices">) {
  const { t } = useWords();
  const { offer, state } = props;
  const { id } = offer;
  const { state: loaded, reload } = useLoad(useCallback((signal: AbortSignal) => fetchOfferChoices(id, signal), [id]));
  const [given] = state.confirmations;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("confirmations.approval.title", { number: offer.number })}</DialogTitle>
        <DialogDescription>{t("confirmations.approval.text")}</DialogDescription>
      </DialogHeader>
      {state.approved && state.approved.offerId !== id ? <p>{t("confirmations.approval.replaces", { number: state.approved.offerNumber })}</p> : null}
      {given ? <p>{t("confirmations.approval.confirmed", { number: given.number })}</p> : null}
      {loaded.kind === "loading" ? <p role="status" className="text-muted-foreground">{t("confirmations.approval.loading")}</p> : null}
      {loaded.kind === "error" ? (
        <ErrorNote error={confirmationErrorOf(loaded.error)}>
          <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
        </ErrorNote>
      ) : null}
      {loaded.kind === "ok" ? <ApproveForm {...props} choices={loaded.value} /> : null}
    </>
  );
}

// Under an offer of the order: whether it is the one approved, and the buttons that approve it, choose other quantities or
// take the approval back. fallbackFocus: where the focus goes when the button pressed is gone
export function OfferApproval({ fallbackFocus, ...props }: ApprovalProps & { fallbackFocus: RefObject<HTMLElement | null> }) {
  const { t, format } = useWords();
  const { orderId, offer: { id, number, gross }, state: { approved, confirmations }, run } = props;
  const [isOpen, setIsOpen] = useState(false);
  const { isPending, error, act, clear } = useOrderAction(run, confirmationErrorOf);
  const finalFocus = useFinalFocus(isOpen, fallbackFocus);
  const isApproved = approved?.offerId === id;
  // An offer that names its sum has nothing to choose
  const hasChoice = gross === null;
  const approve = async (quantities: number[]) => {
    if (!await act(() => approveOffer(orderId, id, quantities))) return;
    setIsOpen(false);
    announce(t("confirmations.approval.done", { number }));
  };
  const withdraw = async () => {
    if (await act(() => withdrawApproval(orderId))) announce(t("confirmations.approval.withdrawn"));
    // The button goes with the approval, and where a confirmation was given meanwhile too
    fallbackFocus.current?.focus();
  };
  return (
    <div className="w-full space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        {isApproved ? <StatusBadge status={{ id: "approved", label: t("confirmations.approval.approved"), tone: "success" }} /> : null}
        {isApproved && hasChoice ? (
          <span>{t("confirmations.approval.quantities", { list: approved.quantities.map((each) => format.number(each)).join(", ") })}</span>
        ) : null}
        <Dialog open={isOpen} onOpenChange={(isNowOpen) => {
          if (isPending) return;
          clear();
          setIsOpen(isNowOpen);
        }}>
          {isApproved && !hasChoice ? null : (
            <DialogTrigger render={<Button type="button" size="sm" variant="outline" className="relative touch-target"
              aria-label={t(isApproved ? "confirmations.approval.changeOf" : "confirmations.approval.approveOf", { number })} />}>
              {t(isApproved ? "confirmations.approval.change" : "confirmations.approval.approve")}
            </DialogTrigger>
          )}
          <DialogContent className="sm:max-w-lg" finalFocus={finalFocus}>
            <ApproveDialog {...props} isPending={isPending} error={error} approve={(quantities) => void approve(quantities)} />
          </DialogContent>
        </Dialog>
        {isApproved && !confirmations.length ? (
          <Button type="button" size="sm" variant="ghost" className="relative touch-target" disabled={isPending} focusableWhenDisabled
            aria-label={t("confirmations.approval.withdrawOf", { number })} onClick={() => void withdraw()}>{t("confirmations.approval.withdraw")}</Button>
        ) : null}
      </div>
      {error && !isOpen ? <ErrorNote error={error} /> : null}
    </div>
  );
}
