import { type RefObject, useCallback, useId, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { FormSelect } from "@/components/erp/form-select";
import { PageHeader } from "@/components/erp/page-header";
import { LoadingFallback, PageState } from "@/components/erp/page-state";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { announce } from "@/lib/announce";
import { ACTION_ICONS } from "@/lib/icons";
import { ApiError } from "@/core/api";
import { clientName, contactName } from "@/core/clients-form";
import { ORDER_STATUSES, type OrderCard } from "@/core/orders-api";
import { MAX_ORDER_ITEMS, orderIdOf } from "@/core/orders-form";
import { moneyText, orderErrorOf, percentText } from "@/core/orders-text";
import { useWords } from "@/core/words";
import { changeOrder, fetchOffers, fetchOrder } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { usePageHeading } from "@/app/page-heading";
import { offerPath, PATHS } from "@/app/Shell";
import { useLoad } from "@/app/use-load";
import { OffersCard } from "@/offers/OffersCard";
import { AddProduct } from "@/orders/AddProduct";
import { ClientPicker } from "@/orders/ClientPicker";
import { LeaveGuard } from "@/orders/LeaveGuard";
import { OrderItemCard } from "@/orders/OrderItemCard";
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
  const words = useWords();
  const { t } = words;
  const lines = sum ? [
    { label: t("orders.sum.net"), value: sum.net }, { label: t("orders.sum.vat", { percent: percentText(words, vatPercent) }), value: sum.vat },
    { label: t("orders.sum.gross"), value: sum.gross },
  ] : [];
  return (
    <Card>
      <CardHeader><CardTitle><h2>{t("orders.sum.title")}</h2></CardTitle></CardHeader>
      <CardContent>
        {sum ? (
          <dl className="max-w-sm space-y-2">
            {lines.map(({ label, value }) => (
              <div key={label} className="flex justify-between gap-4 last:border-t last:pt-2 last:font-medium">
                <dt>{label}</dt>
                <dd className="text-right tabular-nums">{moneyText(words, value)}</dd>
              </div>
            ))}
          </dl>
        ) : <p className="text-muted-foreground">{t(`orders.sum.none.${noSum}`)}</p>}
      </CardContent>
    </Card>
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
  const offers = useLoad(useCallback((signal: AbortSignal) => fetchOffers(id, signal), [id]));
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
        {isFull ? <p className="text-sm text-muted-foreground">{t("orders.products.full", { max: MAX_ORDER_ITEMS })}</p> : null}
        {order.items.length ? order.items.map((item) => (
          <OrderItemCard key={item.id} orderId={order.id} item={item} isPerson={order.client.kind === "person"} run={run}
            onRemoved={() => products.current?.focus()} />
        )) : <PageState kind="empty" compact title={t("orders.products.empty")} description={t("orders.products.emptyHint")} action={addButton} />}
      </section>
      <SumCard order={order} />
      <OffersCard loaded={offers}>
        <Link to={offerPath(id)} className={buttonVariants({ variant: "outline" })}>{t("offers.list.prepare")}</Link>
      </OffersCard>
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

function Gone() {
  const { t } = useWords();
  return (
    <PageState kind="not-found" headingLevel={1} title={t("orders.gone")}
      action={<Link to={PATHS.orders} className={buttonVariants()}>{t("orders.toList")}</Link>} />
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
    return isGone(state.error) ? <Gone /> : (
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
  return id === null ? <Gone /> : <OrderLoader key={id} id={id} />;
}
