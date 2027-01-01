import { type RefObject, useCallback, useId, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { FormSelect } from "@/components/erp/form-select";
import { PageHeader } from "@/components/erp/page-header";
import { LoadingFallback, PageState } from "@/components/erp/page-state";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { announce } from "@/lib/announce";
import { ACTION_ICONS, STATUS_ICONS } from "@/lib/icons";
import { ApiError } from "@/core/api";
import { clientName, contactName } from "@/core/clients-form";
import type { OrderConfirmations } from "@/core/confirmations-api";
import { ORDER_STATUSES, type OrderCard } from "@/core/orders-api";
import { MAX_ORDER_ITEMS, orderIdOf } from "@/core/orders-form";
import { orderErrorOf, percentText } from "@/core/orders-text";
import { useWords } from "@/core/words";
import { changeOrder, fetchConfirmations, fetchDeliveryNotes, fetchInvoices, fetchOffers, fetchOrder } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { usePageHeading } from "@/app/page-heading";
import { confirmationPath, deliveryNotePath, invoicePath, offerPath, PATHS } from "@/app/Shell";
import { type Loaded, useLoad } from "@/app/use-load";
import { ConfirmationsCard } from "@/confirmations/ConfirmationsCard";
import { OfferApproval } from "@/confirmations/OfferApproval";
import { DeliveryNotesCard } from "@/delivery-notes/DeliveryNotesCard";
import { OrderGone } from "@/documents/DraftLoader";
import { InvoicesCard } from "@/invoices/InvoicesCard";
import { OffersCard } from "@/offers/OffersCard";
import { AddProduct } from "@/orders/AddProduct";
import { ClientPicker } from "@/orders/ClientPicker";
import { LeaveGuard } from "@/orders/LeaveGuard";
import { OrderItemCard } from "@/orders/OrderItemCard";
import { SumLines } from "@/orders/SumLines";
import { type RunChange, useOrderAction, useOrderChanges } from "@/orders/use-order-changes";

const isGone = (error: unknown) => error instanceof ApiError && error.failure.kind === "status" && error.failure.status === 404;

interface PartProps {
  order: OrderCard;
  run: RunChange;
}

function StatusField({ order, run }: PartProps) {
  const { t } = useWords();
  const id = useId();
  const { isPending, error, act } = useOrderAction(run);
  return (
    <div className="space-y-3">
      <Field className="w-44">
        <FieldLabel htmlFor={id}>{t("orders.status")}</FieldLabel>
        <FormSelect id={id} value={order.status} readOnly={isPending} items={ORDER_STATUSES.map((each) => ({ value: each, label: t(`orders.statuses.${each}`) }))}
          onValueChange={(status) => void act(() => changeOrder(order.id, { status })).then((isDone) => { if (isDone) announce(t("orders.statusSaved")); })} />
      </Field>
      {error ? <ErrorNote error={error} /> : null}
    </div>
  );
}

function ClientCard({ order: { client, vatPercent }, onChange }: { order: OrderCard; onChange: () => void }) {
  const words = useWords();
  const { t } = words;
  const contact = contactName(client);
  const address = [client.street, [client.postalCode, client.city].filter(Boolean).join(" "), client.country].filter(Boolean).join(", ");
  return (
    <Card>
      <CardHeader><CardTitle><h2>{t("orders.client.title")}</h2></CardTitle></CardHeader>
      <CardContent className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <p className="font-medium break-words">{clientName(client)}</p>
          <p className="text-muted-foreground">{t("orders.client.number", { number: client.number })}</p>
          {contact ? <p className="break-words">{contact}</p> : null}
          {address ? <p className="break-words">{address}</p> : null}
          <p className="text-muted-foreground">{t(`orders.client.${client.kind}`, { percent: percentText(words, vatPercent) })}</p>
        </div>
        <Button type="button" variant="outline" onClick={onChange}>{t("orders.client.change")}</Button>
      </CardContent>
    </Card>
  );
}

function SumCard({ order: { sum, noSum, vatPercent } }: { order: OrderCard }) {
  const { t } = useWords();
  return (
    <Card>
      <CardHeader><CardTitle><h2>{t("orders.sum.title")}</h2></CardTitle></CardHeader>
      <CardContent>
        {sum ? <SumLines sum={sum} vatPercent={vatPercent} /> : <p className="text-muted-foreground">{t(`orders.sum.none.${noSum}`)}</p>}
      </CardContent>
    </Card>
  );
}

// The documents are made of the offer approved: what is changed in the order after it reaches none of them
function ApprovedNote({ number }: { number: string }) {
  const { t } = useWords();
  const Icon = STATUS_ICONS.info;
  return (
    // It stands there from the start: nothing for a screen reader to break in with
    <Alert variant="info" role="note">
      <Icon aria-hidden />
      <AlertTitle>{t("confirmations.approval.noteTitle", { number })}</AlertTitle>
      <AlertDescription>{t("confirmations.approval.note")}</AlertDescription>
    </Alert>
  );
}

// The offers given, with the one approved, and the documents made of it, in the order they are given
function OrderDocuments({ orderId, confirmed }: { orderId: number; confirmed: Loaded<OrderConfirmations> }) {
  const { t } = useWords();
  const offers = useLoad(useCallback((signal: AbortSignal) => fetchOffers(orderId, signal), [orderId]));
  const deliveryNotes = useLoad(useCallback((signal: AbortSignal) => fetchDeliveryNotes(orderId, signal), [orderId]));
  const invoices = useLoad(useCallback((signal: AbortSignal) => fetchInvoices(orderId, signal), [orderId]));
  const { state, replace, recheck } = confirmed;
  const { refresh: refreshNotes } = deliveryNotes;
  const { refresh: refreshInvoices } = invoices;
  const section = useRef<HTMLElement>(null);
  const run = useCallback<RunChange<OrderConfirmations>>(async (change) => {
    try {
      replace(await change());
    } catch (error) {
      // It may have been done with only the answer lost
      void recheck();
      throw error;
    } finally {
      // Which of them may be given next, and whether the last ones still hold, follows what is approved
      void refreshNotes();
      void refreshInvoices();
    }
  }, [replace, recheck, refreshNotes, refreshInvoices]);
  return (
    <section ref={section} tabIndex={-1} aria-label={t("orders.columns.documents")} className="min-w-0 space-y-6 outline-none">
      <OffersCard loaded={offers} approvalOf={(offer) => (state.kind === "ok"
        ? <OfferApproval orderId={orderId} offer={offer} state={state.value} run={run} fallbackFocus={section} /> : null)}>
        <Link to={offerPath(orderId)} className={buttonVariants({ variant: "outline" })}>{t("offers.list.prepare")}</Link>
      </OffersCard>
      <ConfirmationsCard loaded={confirmed}>
        <Link to={confirmationPath(orderId)} className={buttonVariants({ variant: "outline" })}>{t("confirmations.list.prepare")}</Link>
      </ConfirmationsCard>
      <DeliveryNotesCard loaded={deliveryNotes}>
        <Link to={deliveryNotePath(orderId)} className={buttonVariants({ variant: "outline" })}>{t("deliveryNotes.list.prepare")}</Link>
      </DeliveryNotesCard>
      <InvoicesCard loaded={invoices}>
        <Link to={invoicePath(orderId)} className={buttonVariants({ variant: "outline" })}>{t("invoices.list.prepare")}</Link>
      </InvoicesCard>
    </section>
  );
}

interface OrderProps {
  order: OrderCard;
  heading: RefObject<HTMLHeadingElement | null>;
  // The answer of a change, put on screen at once
  onOrder: (order: OrderCard) => void;
  // A change failed: the order may not be what is on screen
  onFailed: () => void;
}

function Order({ order, heading, onOrder, onFailed }: OrderProps) {
  const { t } = useWords();
  const { run, settled } = useOrderChanges(onOrder, onFailed);
  const { id } = order;
  const confirmed = useLoad(useCallback((signal: AbortSignal) => fetchConfirmations(id, signal), [id]));
  const approved = confirmed.state.kind === "ok" ? confirmed.state.value.approved : null;
  const isFull = order.items.length >= MAX_ORDER_ITEMS;
  const [isAdding, setIsAdding] = useState(false);
  const [isPicking, setIsPicking] = useState(false);
  const products = useRef<HTMLElement>(null);
  const addButton = (
    <Button disabled={isFull} focusableWhenDisabled onClick={() => setIsAdding(true)}>
      <ACTION_ICONS.create aria-hidden />{t("orders.products.add")}
    </Button>
  );
  return (
    <div className="space-y-6">
      <PageHeader
        title={t("orders.numberIs", { number: order.id })}
        headingRef={heading}
        description={<Link to={PATHS.orders} className="relative touch-target text-sm text-primary underline-offset-4 hover:underline">{t("orders.toList")}</Link>}
        // An empty order has the button in its place, where the products will be
        actions={order.items.length ? [{ id: "add", node: addButton }] : []}
      />
      <StatusField order={order} run={run} />
      <ClientCard order={order} onChange={() => setIsPicking(true)} />
      <section ref={products} tabIndex={-1} aria-label={t("orders.products.title")} className="min-w-0 space-y-4 outline-none">
        <h2 className="text-lg font-semibold">{t("orders.products.title")}</h2>
        {approved ? <ApprovedNote number={approved.offerNumber} /> : null}
        {isFull ? <p className="text-sm text-muted-foreground">{t("orders.products.full", { max: MAX_ORDER_ITEMS })}</p> : null}
        {order.items.length ? order.items.map((item) => (
          <OrderItemCard key={item.id} orderId={order.id} item={item} isPerson={order.client.kind === "person"} run={run}
            onRemoved={() => products.current?.focus()} />
        )) : <PageState kind="empty" compact title={t("orders.products.empty")} description={t("orders.products.emptyHint")} action={addButton} />}
      </section>
      <SumCard order={order} />
      <OrderDocuments orderId={id} confirmed={confirmed} />
      <AddProduct order={order} isOpen={isAdding} run={run} onClose={() => setIsAdding(false)} fallbackFocus={products} />
      <ClientPicker isOpen={isPicking} chosenId={order.client.id} onClose={() => setIsPicking(false)} onPick={async (client) => {
        await run(() => changeOrder(order.id, { clientId: client.id }));
        announce(t("orders.client.changed"));
        setIsPicking(false);
      }} />
      <LeaveGuard settled={settled} />
    </div>
  );
}

function OrderLoader({ id }: { id: number }) {
  const { t } = useWords();
  const load = useCallback((signal: AbortSignal) => fetchOrder(id, signal), [id]);
  const { state, reload, recheck, replace } = useLoad(load);
  const onFailed = useCallback(() => void recheck(), [recheck]);
  const heading = usePageHeading(state.kind !== "loading");
  if (state.kind === "loading") return <LoadingFallback className="py-12" label={t("orders.loading")} />;
  if (state.kind === "error") {
    return isGone(state.error) ? <OrderGone /> : (
      <ErrorNote error={orderErrorOf(state.error)}>
        <Button variant="outline" size="sm" onClick={reload}>{t("common.retry")}</Button>
      </ErrorNote>
    );
  }
  return <Order order={state.value} heading={heading} onOrder={replace} onFailed={onFailed} />;
}

// One order (stage 10, step 2, docs/integrations.md, «Замовлення»): its client, products with their costs and prices, and
// the sum. Every number is computed by the server
export function OrderPage() {
  const id = orderIdOf(useParams().orderId);
  return id === null ? <OrderGone /> : <OrderLoader key={id} id={id} />;
}
