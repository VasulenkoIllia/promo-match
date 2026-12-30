import { useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { DataTable } from "@/components/erp/data-table";
import { StatusBadge } from "@/components/erp/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { DataTableColumn } from "@/lib/data-table-core";
import { type CompetitorCard, type CompetitorCards, isConnected, lastSavedOf } from "@/core/competitor-settings-api";
import type { OnlineDiscount } from "@/core/online-discounts-api";
import { suppliersErrorText } from "@/core/suppliers-text";
import { suppliersParamsOf } from "@/core/suppliers-view";
import { errorTextFor } from "@/core/text";
import { momentText, useWords } from "@/core/words";
import { fetchCompetitors } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { useSignedInUser } from "@/app/session";
import { useLoad } from "@/app/use-load";
import { FROM_LIST } from "@/catalog/model-link";
import { type CompetitorRow, CompetitorSheet, useSetUpNote } from "./CompetitorSheet";

const panelHrefOf = (code: string) => `?${suppliersParamsOf({ tab: "competitors", competitor: code }).toString()}`;

// A site nobody connected and without a discount has nothing to change
const hasPanel = ({ card, discount }: CompetitorRow) => isConnected(card) || discount !== undefined;

function Nothing() {
  const { t } = useWords();
  return <span className="text-muted-foreground"><span aria-hidden>-</span><span className="sr-only">{t("suppliers.competitors.none")}</span></span>;
}

// Off without an icon: the kit's one for a neutral status is the archive's
function SwitchBadge({ isOn }: { isOn: boolean }) {
  const { t } = useWords();
  return isOn ? <StatusBadge status={{ id: "on", label: t("suppliers.competitors.on"), tone: "success" }} />
    : <Badge variant="secondary">{t("suppliers.competitors.off")}</Badge>;
}

function Name({ row: { card }, isOpenable }: { row: CompetitorRow; isOpenable: boolean }) {
  const { t } = useWords();
  const note = useSetUpNote(card);
  return (
    <div className="min-w-0 py-1 whitespace-normal">
      {isOpenable ? (
        <Link to={panelHrefOf(card.code)} state={FROM_LIST} aria-label={t("suppliers.competitors.openCard", { name: card.name })}
          className="relative touch-target break-words text-primary underline-offset-4 hover:underline">
          {card.name}
        </Link>
      ) : <span className="break-words">{card.name}</span>}
      {note ? <p className="text-sm font-normal text-muted-foreground">{note}</p> : null}
    </div>
  );
}

// Without the photos' addresses the paid vectors leave the photos out: told to the admin, who alone is given them
function Embed({ card }: { card: CompetitorCard }) {
  const { t } = useWords();
  if (!isConnected(card)) return <Nothing />;
  const isOn = <SwitchBadge isOn={card.isNightlyEmbedOn} />;
  if (!card.server || card.server.photoHosts.length) return isOn;
  return (
    <div className="flex min-w-0 flex-wrap gap-1 py-1">
      {isOn}
      <StatusBadge status={{ id: "no-photo-hosts", label: t("suppliers.competitors.noPhotoHosts"), tone: "warning" }} />
    </div>
  );
}

function useColumns(isAdmin: boolean): DataTableColumn<CompetitorRow>[] {
  const words = useWords();
  return useMemo(() => {
    const { t } = words;
    return [
      {
        id: "name", header: t("suppliers.competitors.columns.name"), sticky: true, card: "title", minWidth: 14, grow: 2,
        cell: (row) => <Name row={row} isOpenable={isAdmin && hasPanel(row)} />,
      },
      {
        id: "import", header: t("suppliers.competitors.import"), minWidth: 9,
        cell: ({ card }) => (isConnected(card) ? <SwitchBadge isOn={card.isImportOn} /> : <Nothing />),
      },
      { id: "embed", header: t("suppliers.competitors.embed"), minWidth: 9, cell: ({ card }) => <Embed card={card} /> },
      {
        id: "discount", header: t("suppliers.competitors.columns.discount"), minWidth: 9, overflow: "wrap",
        cell: ({ discount }) => (discount?.percent ? t("suppliers.online.view", { percent: discount.percent })
          : discount ? <SwitchBadge isOn={false} /> : <Nothing />),
      },
      {
        // Where it does not fit, the admin has it in the panel; a manager has no panel
        id: "updated", header: t("suppliers.competitors.columns.updated"), minWidth: 14, overflow: isAdmin ? "hide" : "wrap",
        cell: ({ card, discount }) => {
          const saved = lastSavedOf(card, discount);
          return saved ? <span className="break-words whitespace-normal">{momentText(words, saved.at)}, {saved.login}</span> : <Nothing />;
        },
      },
    ];
  }, [words, isAdmin]);
}

interface CompetitorsRead extends CompetitorCards {
  discounts: OnlineDiscount[];
}

const putIn = <T extends { code: string }>(list: T[], saved: T): T[] => list.map((each) => (each.code === saved.code ? saved : each));

function useCompetitors() {
  const { state, refresh } = useLoad(fetchCompetitors);
  // The last read that succeeded, with what was saved since: one that fails after a save must neither take the panel away
  // with its unsaved changes, nor leave the table saying a paid switch is as it was before it
  const [read, setRead] = useState<CompetitorsRead | null>(null);
  const [shown, setShown] = useState<CompetitorsRead | null>(null);
  if (state.kind === "ok" && state.value !== read) {
    setRead(state.value);
    setShown(state.value);
  }
  const rows = useMemo(() => shown?.competitors.map((card): CompetitorRow => (
    { card, discount: shown.discounts.find((each) => each.code === card.code) }
  )), [shown]);
  const onCardSaved = (saved: CompetitorCard) => {
    setShown((now) => now && { ...now, competitors: putIn(now.competitors, saved) });
    return refresh();
  };
  const onDiscountSaved = (saved: OnlineDiscount) => {
    setShown((now) => now && { ...now, discounts: putIn(now.discounts, saved) });
    return refresh();
  };
  return { state, refresh, rows, limits: shown?.limits ?? null, onCardSaved, onDiscountSaved };
}

interface CompetitorsProps {
  // The competitor of the address, whose settings are open
  openCode: string | null;
  onClose: () => void;
}

// The competitors (decisions 2026-12-28, 2026-12-29): what each is called, whether the night reads it and makes its
// vectors, both paid, and the discount it gives on an order placed on its site. A row a site; the admin changes them in a
// side panel, the others see them (owner's choice 2026-12-30).
export function Competitors({ openCode, onClose }: CompetitorsProps) {
  const { t } = useWords();
  const isAdmin = useSignedInUser().role === "admin";
  const columns = useColumns(isAdmin);
  const { state, refresh, rows, ...panel } = useCompetitors();
  const section = useRef<HTMLElement>(null);
  const readError = state.kind === "error" ? errorTextFor(state.error, suppliersErrorText) : null;
  return (
    <section ref={section} tabIndex={-1} aria-label={t("suppliers.competitors.title")} className="min-w-0 space-y-4 outline-none">
      <p className="text-sm text-muted-foreground">{t("suppliers.competitors.hint")}</p>
      {readError ? (
        <ErrorNote error={readError}>
          <Button variant="outline" size="sm" className="relative touch-target" onClick={() => void refresh()}>{t("common.retry")}</Button>
        </ErrorNote>
      ) : null}
      {rows || !readError ? (
        <DataTable
          label={t("suppliers.competitors.title")}
          columns={columns}
          rows={rows}
          isPending={!rows}
          getRowId={({ card }) => card.code}
          countLabel={(count, formatted) => t("suppliers.competitors.count", { count, formatted })}
        />
      ) : null}
      {isAdmin ? (
        <CompetitorSheet
          rows={rows?.filter(hasPanel) ?? []}
          code={openCode}
          onClose={onClose}
          readError={readError}
          onReread={refresh}
          fallbackFocus={section}
          {...panel}
        />
      ) : null}
    </section>
  );
}
