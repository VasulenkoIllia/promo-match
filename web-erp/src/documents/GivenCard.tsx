import type { ComponentProps, ReactNode } from "react";
import { StatusBadge } from "@/components/erp/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { STATUS_ICONS } from "@/lib/icons";
import type { ErrorText } from "@/core/text";
import { useWords } from "@/core/words";
import { ErrorNote } from "@/app/ErrorNote";
import type { Loaded } from "@/app/use-load";

interface GivenLineProps {
  number: string;
  // Of the PDF, and what the link to it is called
  href: string;
  label: string;
  badge?: ComponentProps<typeof StatusBadge>["status"];
  // The days and what it is made of
  note: string;
  aside?: string;
  children?: ReactNode;
}

// A document given: its number opens the PDF the client has
export function GivenLine({ number, href, label, badge, note, aside, children }: GivenLineProps) {
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <a className="relative touch-target font-medium break-words text-primary underline-offset-4 hover:underline" href={href} target="_blank" rel="noreferrer" aria-label={label}>
            {number}
          </a>
          {badge ? <StatusBadge status={badge} /> : null}
        </div>
        <p className="text-muted-foreground">{note}</p>
      </div>
      {aside === undefined ? null : <p className="tabular-nums">{aside}</p>}
      {children}
    </li>
  );
}

interface GivenCardProps<Given> {
  loaded: Loaded<Given>;
  errorOf: (error: unknown) => ErrorText;
  words: { title: string; loading: string; empty: string };
  // A GivenLine each, the newest first
  linesOf: (given: Given) => ReactNode[];
  // What is wrong with the newest one; null: nothing
  warningOf: (given: Given) => string | null;
  // Under the list: how to make the next one, or why there is none yet
  children?: (given: Given) => ReactNode;
}

// The documents of one kind given for an order
export function GivenCard<Given>({ loaded: { state, reload }, errorOf, words, linesOf, warningOf, children }: GivenCardProps<Given>) {
  const { t } = useWords();
  const Icon = STATUS_ICONS.warning;
  const given = state.kind === "ok" ? state.value : null;
  const lines = given === null ? [] : linesOf(given);
  const warning = given === null ? null : warningOf(given);
  return (
    <Card>
      <CardHeader><CardTitle><h2>{words.title}</h2></CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {state.kind === "loading" ? <p role="status" className="text-muted-foreground">{words.loading}</p> : null}
        {state.kind === "error" ? (
          <ErrorNote error={errorOf(state.error)}>
            <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
          </ErrorNote>
        ) : null}
        {warning === null ? null : <Alert variant="warning"><Icon aria-hidden /><AlertDescription>{warning}</AlertDescription></Alert>}
        {given !== null && !lines.length ? <p className="text-muted-foreground">{words.empty}</p> : null}
        {lines.length ? <ul className="divide-y" aria-label={words.title}>{lines}</ul> : null}
        {given === null ? null : children?.(given)}
      </CardContent>
    </Card>
  );
}
