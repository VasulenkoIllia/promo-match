import { type RefObject, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { type CompetitorCard, isConnected, type RunLimits } from "@/core/competitor-settings-api";
import type { OnlineDiscount } from "@/core/online-discounts-api";
import type { ErrorText } from "@/core/text";
import { momentText, useWords } from "@/core/words";
import { ErrorNote } from "@/app/ErrorNote";
import { useFinalFocus } from "@/app/use-final-focus";
import { CompetitorSettingsForm, type Hold } from "./CompetitorSettingsForm";
import { OnlineDiscountForm } from "./OnlineDiscountForm";

// The panel's own scroll: a focusable region, so the keys scroll a long form too
const SCROLL = "min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pt-0.5 pb-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

export interface CompetitorRow {
  card: CompetitorCard;
  // undefined: its site gives none
  discount: OnlineDiscount | undefined;
}

// Read from the server's env till it is carried over; with no source there, nobody connected the site yet
export function useSetUpNote({ isSetUp, hasSource }: CompetitorCard): string | null {
  const { t } = useWords();
  return isSetUp ? null : t(hasSource ? "suppliers.competitors.onServer" : "suppliers.competitors.notConnected");
}

// What only the server sets: where the competitor is read from and where its photos may come from
function ServerSettings({ card }: { card: CompetitorCard }) {
  const { t } = useWords();
  if (!card.server) return null;
  const rows = ([
    ["source", card.server.serviceSource],
    ["photoHosts", card.server.photoHosts.join(", ") || (isConnected(card) ? t("suppliers.competitors.notSet") : null)],
  ] as const).filter(([, value]) => value);
  return rows.length ? (
    <dl className="space-y-1 border-t pt-4 text-sm">
      {rows.map(([key, value]) => (
        <div key={key}>
          <dt className="inline text-muted-foreground">{t(`suppliers.competitors.${key}`)}: </dt>
          <dd className="inline break-all">{value}</dd>
        </div>
      ))}
    </dl>
  ) : null;
}

interface PanelProps {
  limits: RunLimits | null;
  // The reading after a save failed: said here too, the page under the panel is out of sight
  readError: ErrorText | null;
  onCardSaved: (saved: CompetitorCard) => Promise<void>;
  onDiscountSaved: (saved: OnlineDiscount) => Promise<void>;
  onReread: () => Promise<void>;
}

function Panel({ row: { card, discount }, hold, limits, readError, onCardSaved, onDiscountSaved, onReread }:
  PanelProps & { row: CompetitorRow; hold: Hold }) {
  const words = useWords();
  const { t } = words;
  const id = useId();
  const region = useRef<HTMLDivElement>(null);
  // The button goes with the error it stands in
  const reread = () => {
    region.current?.focus();
    void onReread();
  };
  const setUpNote = useSetUpNote(card);
  const savedNote = card.updatedAt && card.updatedBy
    ? t("supplier.updatedAt", { at: momentText(words, card.updatedAt), login: card.updatedBy }) : null;
  return (
    <>
      <SheetHeader className="pr-12">
        <SheetTitle id={id}>{card.name}</SheetTitle>
        <SheetDescription>{[setUpNote, savedNote].filter(Boolean).join(" ")}</SheetDescription>
      </SheetHeader>
      <div ref={region} role="region" aria-labelledby={id} tabIndex={0} className={SCROLL}>
        {readError ? (
          <ErrorNote error={readError}>
            <Button type="button" variant="outline" size="sm" className="relative touch-target" onClick={reread}>{t("common.retry")}</Button>
          </ErrorNote>
        ) : null}
        {card.isSetUp ? (
          <CompetitorSettingsForm card={card} headingId={id} limits={limits} hold={hold} onSaved={onCardSaved} onFailed={onReread} />
        ) : null}
        {discount ? (
          <div className="border-t pt-4">
            <OnlineDiscountForm discount={discount} headingId={id} hold={hold} onSaved={onDiscountSaved} onFailed={onReread} />
          </div>
        ) : null}
        <ServerSettings card={card} />
      </div>
    </>
  );
}

interface CompetitorSheetProps extends PanelProps {
  rows: CompetitorRow[];
  // The competitor of the address; null: closed
  code: string | null;
  onClose: () => void;
  fallbackFocus: RefObject<HTMLElement | null>;
}

// One competitor's settings, the admin's alone, beside the table they change (owner's choice 2026-12-30). What was typed
// and not saved goes with the panel, so a click beside it does not close it.
export function CompetitorSheet({ rows, code, onClose, fallbackFocus, ...panel }: CompetitorSheetProps) {
  const opened = rows.find(({ card }) => card.code === code);
  const isOpen = opened !== undefined;
  // The form stays drawn while the panel slides away
  const [shownCode, setShownCode] = useState(code);
  if (isOpen && code !== shownCode) setShownCode(code);
  const shown = opened ?? rows.find(({ card }) => card.code === shownCode);
  const finalFocus = useFinalFocus(isOpen, fallbackFocus);
  // By competitor: one left by Back in the middle of its save must not hold the next one's panel open
  const savesUnderWay = useRef(new Map<string | null, number>());
  const countSave = (by: 1 | -1) => savesUnderWay.current.set(code, (savesUnderWay.current.get(code) ?? 0) + by);
  const hold: Hold = async (save) => {
    countSave(1);
    try {
      return await save();
    } finally {
      countSave(-1);
    }
  };
  // Not while a save goes on: its failure would have nowhere to stand. Back closes it all the same, and a save that fails
  // then is seen in the table, read again
  const change = (isNowOpen: boolean) => {
    if (!isNowOpen && !savesUnderWay.current.get(code)) onClose();
  };
  return (
    <Sheet open={isOpen} onOpenChange={change} disablePointerDismissal>
      <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-md" finalFocus={finalFocus}>
        {shown ? <Panel key={shown.card.code} row={shown} hold={hold} {...panel} /> : null}
      </SheetContent>
    </Sheet>
  );
}
