import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import type { CompetitorCard, CompetitorCards, RunLimits } from "@/core/competitor-settings-api";
import type { OnlineDiscount } from "@/core/online-discounts-api";
import { suppliersErrorText } from "@/core/suppliers-text";
import { errorTextFor } from "@/core/text";
import { momentText, useWords } from "@/core/words";
import { fetchCompetitors } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { useSignedInUser } from "@/app/session";
import { useLoad } from "@/app/use-load";
import { CompetitorSettingsForm } from "./CompetitorSettingsForm";
import { OnlineDiscountForm, OnlineDiscountView } from "./OnlineDiscountForm";

// What only the server sets: where the competitor is read from and where its photos may come from
function ServerSettings({ server, isConnected }: { server: NonNullable<CompetitorCard["server"]>; isConnected: boolean }) {
  const { t } = useWords();
  const rows = ([
    ["source", server.serviceSource],
    // Without them the paid vectors leave the photos out, and nothing else on the card says so
    ["photoHosts", server.photoHosts.join(", ") || (isConnected ? t("suppliers.competitors.notSet") : null)],
  ] as const).filter(([, value]) => value);
  return rows.length ? (
    <dl className="space-y-1 text-sm">
      {rows.map(([key, value]) => (
        <div key={key}>
          <dt className="inline text-muted-foreground">{t(`suppliers.competitors.${key}`)}: </dt>
          <dd className="inline break-all">{value}</dd>
        </div>
      ))}
    </dl>
  ) : null;
}

function SwitchesView({ card }: { card: CompetitorCard }) {
  const { t } = useWords();
  return (
    <ul className="space-y-1 text-sm">
      <li>{t(card.isImportOn ? "suppliers.competitors.importOn" : "suppliers.competitors.importOff")}</li>
      <li>{t(card.isNightlyEmbedOn ? "suppliers.competitors.embedOn" : "suppliers.competitors.embedOff")}</li>
    </ul>
  );
}

interface CompetitorProps {
  card: CompetitorCard;
  discount: OnlineDiscount | undefined;
  limits: RunLimits | null;
  onSaved: () => Promise<void>;
}

function Competitor({ card, discount, limits, onSaved }: CompetitorProps) {
  const words = useWords();
  const { t } = words;
  const id = useId();
  const isAdmin = useSignedInUser().role === "admin";
  const hasForm = isAdmin && card.isSetUp;
  // Of a site not connected yet the switches say nothing, unless its paid vectors are on
  const isConnected = card.isSetUp || card.hasSource || card.isNightlyEmbedOn;
  // Read from the server's env till it is carried over; with no source there, nobody connected the site yet
  const note = card.isSetUp ? null : t(card.hasSource ? "suppliers.competitors.onServer" : "suppliers.competitors.notConnected");
  return (
    <li className="space-y-4 rounded-lg border bg-card p-3" aria-labelledby={id}>
      <div className="space-y-1">
        <h3 id={id} className="font-medium">{card.name}</h3>
        {note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
        {card.updatedAt && card.updatedBy ? (
          <p className="text-sm text-muted-foreground">
            {t("supplier.updatedAt", { at: momentText(words, card.updatedAt), login: card.updatedBy })}
          </p>
        ) : null}
      </div>
      {hasForm ? <CompetitorSettingsForm card={card} headingId={id} limits={limits} onSaved={onSaved} /> : null}
      {!hasForm && isConnected ? <SwitchesView card={card} /> : null}
      {card.server ? <ServerSettings server={card.server} isConnected={isConnected} /> : null}
      {discount ? (isAdmin ? <OnlineDiscountForm discount={discount} headingId={id} onSaved={onSaved} /> : <OnlineDiscountView discount={discount} />) : null}
    </li>
  );
}

interface CompetitorsRead extends CompetitorCards {
  discounts: OnlineDiscount[];
}

// The competitors (decisions 2026-12-28, 2026-12-29): what each is called, whether the night reads it and makes its
// vectors, both paid, and the discount it gives on an order placed on its site. The admin changes them, the others see
// them; what the server alone sets is shown to the admin.
export function Competitors() {
  const { t } = useWords();
  const id = useId();
  const { state, refresh } = useLoad(fetchCompetitors);
  // The last read that succeeded: one that fails after a save must not take the other cards' unsaved changes away
  const [shown, setShown] = useState<CompetitorsRead | null>(null);
  if (state.kind === "ok" && state.value !== shown) setShown(state.value);
  if (state.kind === "loading") return null;
  return (
    <section aria-labelledby={id} className="@container space-y-4">
      <div className="max-w-prose space-y-1">
        <h2 id={id} className="text-lg font-semibold">{t("suppliers.competitors.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("suppliers.competitors.hint")}</p>
      </div>
      {state.kind === "error" ? (
        <ErrorNote error={errorTextFor(state.error, suppliersErrorText)}>
          <Button variant="outline" size="sm" className="relative touch-target" onClick={() => void refresh()}>{t("common.retry")}</Button>
        </ErrorNote>
      ) : null}
      {shown ? (
        <ul className="grid gap-3 @3xl:grid-cols-2 @6xl:grid-cols-3">
          {shown.competitors.map((card) => (
            <Competitor
              key={card.code}
              card={card}
              discount={shown.discounts.find((each) => each.code === card.code)}
              limits={shown.limits}
              onSaved={refresh}
            />
          ))}
        </ul>
      ) : null}
    </section>
  );
}
