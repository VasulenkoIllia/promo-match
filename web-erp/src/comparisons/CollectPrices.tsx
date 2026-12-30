import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { announce } from "@/lib/announce";
import {
  collectionErrorOf, collectionPercent, failureGroups, pagesOf, siteHoldText, siteProgressText, siteToCollectText, timeLeftText,
} from "@/core/collection-text";
import { quantitiesText } from "@/core/comparison-text";
import type { CollectionRun, CollectionSite, ComparisonTable } from "@/core/comparisons-api";
import { useWords } from "@/core/words";
import { ErrorNote } from "@/app/ErrorNote";
import { FROM_LIST } from "@/catalog/model-link";
import { usePriceCollection } from "./use-price-collection";

const SMALL = "text-sm text-muted-foreground";
const LINK = "text-primary underline-offset-4 hover:underline";

interface CollectProps {
  table: ComparisonTable;
  // The comparison's address with this product's card open
  hrefOf: (modelId: number) => string;
  // Some change of the comparison is being saved: a collection would start from the old one
  isBusy: boolean;
  // Reads the table again: prices came; settles with whether it was read
  onCollected: () => Promise<boolean>;
}

const nameIn = ({ sources }: Pick<ComparisonTable, "sources">, code: string) => sources.find((source) => source.code === code)?.name ?? code;

interface PlanProps {
  table: ComparisonTable;
  isStarting: boolean;
  isBusy: boolean;
  onStart: () => void;
  onClose: () => void;
}

// What will be asked for, before a single site is visited
function Plan({ table, isStarting, isBusy, onStart, onClose }: PlanProps) {
  const words = useWords();
  const { t } = words;
  return (
    <Card>
      <CardHeader><CardTitle><h2>{t("comparisons.collect.title")}</h2></CardTitle></CardHeader>
      <CardContent className="max-w-prose space-y-4 text-sm">
        <p>{t("comparisons.collect.what", { quantities: quantitiesText(words, table.quantities) })}</p>
        <ul className="list-disc space-y-1 pl-5 tabular-nums">
          {table.toCollect.map((site) => <li key={site.code}>{siteToCollectText(words, site, nameIn(table, site.code))}</li>)}
        </ul>
        <p className={SMALL}>{t("comparisons.collect.hint")}</p>
        <div className="flex flex-wrap gap-2">
          <Button autoFocus disabled={isStarting || isBusy} focusableWhenDisabled onClick={onStart}>
            {t(isStarting ? "comparisons.collect.starting" : "comparisons.collect.start")}
          </Button>
          <Button variant="outline" disabled={isStarting} onClick={onClose}>{t("comparisons.cancel")}</Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Failures({ site, source, hrefOf }: { site: CollectionSite; source: string; hrefOf: CollectProps["hrefOf"] }) {
  const words = useWords();
  return failureGroups(words, site).map(({ reason, products, more }) => (
    <div key={reason} className="text-muted-foreground">
      <p>{reason}</p>
      <ul className="list-disc pl-5">
        {products.map(({ modelId, name }) => (
          <li key={modelId}>
            <Link to={hrefOf(modelId)} state={FROM_LIST} lang="de" className={`${LINK} break-words`}
              aria-label={words.t("comparisons.collect.cardOf", { name, source })}>{name}</Link>
          </li>
        ))}
        {more ? <li>{more}</li> : null}
      </ul>
    </div>
  ));
}

function RunSites({ run, table, hrefOf }: { run: CollectionRun; table: ComparisonTable; hrefOf: CollectProps["hrefOf"] }) {
  const words = useWords();
  return (
    <ul className="space-y-2 text-sm">
      {run.sites.map((site) => {
        const name = nameIn(table, site.code);
        const hold = siteHoldText(words, site);
        return (
          <li key={site.code} className="space-y-1">
            <p className="tabular-nums"><span className="font-medium">{name}:</span> {siteProgressText(words, site, run.stoppedAt !== null)}</p>
            {hold ? <p className="text-muted-foreground">{hold}</p> : null}
            <Failures site={site} source={name} hrefOf={hrefOf} />
          </li>
        );
      })}
    </ul>
  );
}

// The bar never goes back: how many prices a page has is learnt as they are read, and a site's pause begins a page anew
function RunBar({ run }: { run: CollectionRun }) {
  const words = useWords();
  const { t } = words;
  const percent = collectionPercent(run);
  const [highest, setHighest] = useState(percent);
  if (percent > highest) setHighest(percent);
  const shown = Math.max(percent, highest);
  const text = [t("comparisons.collect.percent", { percent: shown }), timeLeftText(words, run)].filter(Boolean).join(", ");
  return (
    <div className="space-y-2">
      <Progress value={shown} className="**:data-[slot=progress-track]:h-2" aria-label={t("comparisons.collect.progress")} aria-valuetext={text} />
      <p className="text-sm tabular-nums">{text}</p>
    </div>
  );
}

interface RunProps {
  run: CollectionRun;
  table: ComparisonTable;
  hrefOf: CollectProps["hrefOf"];
  isPollFailing: boolean;
  isStopping: boolean;
  onStop: () => void;
}

// A run that is not over: by site, with the button that orders no more of it
function RunGoing({ run, table, hrefOf, isPollFailing, isStopping, onStop }: RunProps) {
  const { t } = useWords();
  const isStopped = run.stoppedAt !== null;
  const note = isPollFailing ? t("comparisons.collect.offline") : run.pause ? t(`comparisons.collect.pause.${run.pause}`) : null;
  return (
    <Card>
      <CardHeader><CardTitle><h2>{t(isStopped ? "comparisons.collect.stopped" : "comparisons.collect.going")}</h2></CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <RunBar key={run.id} run={run} />
        <RunSites run={run} table={table} hrefOf={hrefOf} />
        {note ? <p className="text-sm">{note}</p> : null}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {isStopped ? null : (
            <Button variant="outline" disabled={isStopping} focusableWhenDisabled onClick={onStop}>
              {t(isStopping ? "comparisons.collect.stopping" : "comparisons.collect.stop")}
            </Button>
          )}
          <p className={SMALL}>{t("comparisons.collect.stopHint")}</p>
        </div>
      </CardContent>
    </Card>
  );
}

function LastRun({ run, table, hrefOf }: Pick<RunProps, "run" | "table" | "hrefOf">) {
  const { t, format } = useWords();
  return (
    <div className="space-y-2">
      <p className={SMALL}>
        {t("comparisons.collect.ended", { date: format.date(run.createdAt, "dateTime") })}
        {run.stoppedAt === null ? null : `. ${t("comparisons.collect.stopped")}`}
      </p>
      <RunSites run={run} table={table} hrefOf={hrefOf} />
    </div>
  );
}

// «Зібрати всі ціни» of the whole comparison (owner's decisions 2026-12-29 and 2026-12-30): what it would ask for, how far
// it is, whoever started it, and what the last one brought
export function CollectPrices({ table, hrefOf, isBusy, onCollected }: CollectProps) {
  const words = useWords();
  const { t, format } = words;
  const { state, reload, isPollFailing, busy, error, start, stop } = usePriceCollection(table.id, onCollected);
  const [isPlanOpen, setIsPlanOpen] = useState(false);
  const section = useRef<HTMLElement>(null);
  const run = state.kind === "ok" ? state.value : null;
  const isFollowed = run !== null && run.finishedAt === null;
  // The end of a run watched here is said aloud: the bar only goes away, with the button or link the focus was on
  const wasFollowed = useRef(false);
  useEffect(() => {
    if (wasFollowed.current && run && !isFollowed) {
      announce(t("comparisons.collect.endedNote"));
      if (document.activeElement === document.body) section.current?.focus({ preventScroll: true });
    }
    wasFollowed.current = isFollowed;
  }, [run, isFollowed, t]);

  if (state.kind === "loading") return null;
  if (state.kind === "error") {
    const failed = collectionErrorOf(state.error);
    return (
      <ErrorNote error={{ ...failed, message: (each) => `${each.t("comparisons.collect.readFailed")} ${failed.message(each)}` }}>
        <Button variant="outline" size="sm" onClick={reload}>{t("common.retry")}</Button>
      </ErrorNote>
    );
  }

  // The pressed button goes away: the focus stays with the block it was in
  const closePlan = () => {
    setIsPlanOpen(false);
    section.current?.focus();
  };
  const onStart = async () => {
    if (busy || isBusy) return;
    if (await start()) announce(t("comparisons.collect.startedNote"));
    // What is to be collected may be another by now: someone else has collected it
    else void onCollected();
    closePlan();
  };
  const onStop = async () => {
    if (busy) return;
    if (await stop()) announce(t("comparisons.collect.stoppedNote"));
    section.current?.focus();
  };

  // A stopped run may go on for long with the pages it has ordered, and another may be started beside it
  const isGoing = isFollowed && run.stoppedAt === null;
  const pages = pagesOf(table.toCollect);
  const uncollected = table.toCollect.filter((site) => !site.canCollect).map((site) => nameIn(table, site.code));
  const hasOffers = table.rows.some((row) => row.offers.length > 0);
  return (
    <section ref={section} tabIndex={-1} aria-label={t("comparisons.collect.title")} className="space-y-4 outline-none">
      {isFollowed ? (
        <RunGoing run={run} table={table} hrefOf={hrefOf} isPollFailing={isPollFailing} isStopping={busy === "stopping"} onStop={() => void onStop()} />
      ) : null}
      {error ? <ErrorNote error={collectionErrorOf(error)} /> : null}
      {!isGoing && isPlanOpen && pages ? (
        <Plan table={table} isStarting={busy === "starting"} isBusy={isBusy} onStart={() => void onStart()} onClose={closePlan} />
      ) : null}
      {!isGoing && !isPlanOpen && pages ? (
        <Button disabled={isBusy} focusableWhenDisabled onClick={() => setIsPlanOpen(true)}>
          {t("comparisons.collect.buttonCount", { formatted: format.number(pages) })}
        </Button>
      ) : null}
      {!isGoing && !pages && uncollected.length ? (
        <p className={SMALL}>{t("comparisons.collect.unavailable", { names: uncollected.join(", ") })}</p>
      ) : null}
      {!isGoing && !table.toCollect.length && hasOffers ? <p className={SMALL}>{t("comparisons.collect.nothing")}</p> : null}
      {run && !isFollowed ? <LastRun run={run} table={table} hrefOf={hrefOf} /> : null}
    </section>
  );
}
