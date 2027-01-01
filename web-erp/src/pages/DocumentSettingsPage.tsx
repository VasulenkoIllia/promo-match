import { type ReactNode, type SubmitEvent, useId, useRef, useState } from "react";
import { PageHeader } from "@/components/erp/page-header";
import { LoadingFallback } from "@/components/erp/page-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import {
  type DocumentSettings, NUMBERED_KINDS, type NumberedKind, SETTING_NUMBERS, type SettingNumber, type SettingText,
} from "@/core/document-settings-api";
import {
  checkedSettingsOf, documentSettingsErrorOf, type FieldId, type FieldIssues, freeNumbersOf, MAX_PREFIX_CHARS, MAX_SETTING_TEXT_CHARS, NUMBER_RULES,
  type NumberRule, refusedFieldsOf, SERIES_RULE, type SettingsDraft, settingsDraftOf,
} from "@/core/document-settings-form";
import type { ErrorText } from "@/core/text";
import { useWords } from "@/core/words";
import { fetchDocumentSettings, saveDocumentSettings } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { usePageHeading } from "@/app/page-heading";
import { TextField } from "@/app/TextField";
import { useLoad } from "@/app/use-load";

const COMPANY: readonly SettingText[] = [
  "name", "owner", "street", "postalCode", "city", "country", "phone", "email", "website", "vatId", "taxNumber", "bankName", "iban", "bic",
];

type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "unchanged" } | { kind: "error"; error: ErrorText };

// The fields touched over what is stored: a save sends only those changed, so a field another admin changed meanwhile
// and this one left stays theirs
function useSettingsForm(stored: DocumentSettings, onSaved: (saved: DocumentSettings) => void) {
  const [touched, setTouched] = useState<Partial<SettingsDraft>>({});
  const [issues, setIssues] = useState<FieldIssues>({});
  // Of the series last refused: under each field until it is changed, as the words of the save go with the first change
  const [free, setFree] = useState<ReturnType<typeof freeNumbersOf>>({});
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const draft: SettingsDraft = { ...settingsDraftOf(stored), ...touched };

  const edit = (id: FieldId, value: string) => {
    setTouched((now) => ({ ...now, [id]: value }));
    // A number taken with one prefix may be free with another
    setIssues((now) => ({ ...now, [id]: undefined, ...(id.endsWith(".prefix") ? { [id.replace(".prefix", ".nextNumber")]: undefined } : {}) }));
    setSave((now) => (now.kind === "saving" ? now : { kind: "idle" }));
  };

  // The fields that stop the save, for the focus
  const submit = async (): Promise<FieldIssues> => {
    if (save.kind === "saving") return {};
    const checked = checkedSettingsOf(stored, draft);
    setIssues(checked.issues);
    if (Object.keys(checked.issues).length) return checked.issues;
    if (!Object.keys(checked.change).length) {
      setSave({ kind: "unchanged" });
      return {};
    }
    setSave({ kind: "saving" });
    const sent = touched;
    try {
      onSaved(await saveDocumentSettings(checked.change));
      // What was typed while the save went stays
      setTouched((now) => Object.fromEntries(Object.entries(now).filter(([id, value]) => value !== sent[id as FieldId])));
      setSave({ kind: "saved" });
      return {};
    } catch (error) {
      const refused = refusedFieldsOf(error);
      setIssues(refused);
      setFree(freeNumbersOf(error));
      setSave({ kind: "error", error: documentSettingsErrorOf(error) });
      return refused;
    }
  };

  return { draft, edit, issues, free, save, submit };
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle><h2>{title}</h2></CardTitle>
        {hint ? <p className="text-muted-foreground">{hint}</p> : null}
      </CardHeader>
      <CardContent><FieldGroup>{children}</FieldGroup></CardContent>
    </Card>
  );
}

function SettingsForm({ stored, onSaved }: { stored: DocumentSettings; onSaved: (saved: DocumentSettings) => void }) {
  const { t } = useWords();
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const { draft, edit, issues, free, save, submit } = useSettingsForm(stored, onSaved);
  const isSaving = save.kind === "saving";

  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!Object.keys(await submit()).length) return;
    // The first of them on the page, once their errors are drawn
    requestAnimationFrame(() => form.current?.querySelector<HTMLInputElement>("[aria-invalid=true]")?.focus());
  };

  const issueText = (key: FieldId, rule?: NumberRule) => {
    const issue = issues[key];
    if (!issue) return null;
    if (issue !== "number" || !rule) return t(`documents.issues.${issue}`);
    return t(rule.isWhole ? "documents.issues.whole" : "documents.issues.number", { min: rule.min, max: rule.max });
  };
  const text = (key: SettingText, hint?: string) => (
    <TextField key={key} id={`${id}-${key}`} label={t(`documents.fields.${key}`)} hint={hint} value={draft[key]}
      maxLength={MAX_SETTING_TEXT_CHARS} autoComplete="off" error={issueText(key)} onChange={(value) => edit(key, value)} />
  );
  const number = (key: SettingNumber) => (
    <TextField key={key} id={`${id}-${key}`} label={t(`documents.fields.${key}`)} hint={t(`documents.hints.${key}`)} value={draft[key]}
      inputMode={NUMBER_RULES[key].isWhole ? "numeric" : "decimal"} autoComplete="off" error={issueText(key, NUMBER_RULES[key])}
      onChange={(value) => edit(key, value)} />
  );
  const series = (kind: NumberedKind) => {
    const [prefix, next] = [`${kind}.prefix`, `${kind}.nextNumber`] as const;
    return (
      <div key={kind} role="group" aria-labelledby={`${id}-${kind}`} className="space-y-2">
        <h3 id={`${id}-${kind}`} className="font-medium">{t(`documents.kinds.${kind}`)}</h3>
        <div className="grid gap-4 @lg:grid-cols-2">
          <TextField id={`${id}-${prefix}`} label={t("documents.prefix")} value={draft[prefix]} maxLength={MAX_PREFIX_CHARS} autoComplete="off"
            error={issueText(prefix)} onChange={(value) => edit(prefix, value)} />
          <TextField id={`${id}-${next}`} label={t("documents.nextNumber")} value={draft[next]} inputMode="numeric" autoComplete="off"
            hint={t("documents.nextHint", { number: `${draft[prefix].trim()}${draft[next].trim()}` })}
            error={issues[next] === "taken" && free[kind] !== undefined ? t("documents.issues.takenFrom", { number: free[kind] }) : issueText(next, SERIES_RULE)} onChange={(value) => edit(next, value)} />
        </div>
      </div>
    );
  };

  return (
    <form ref={form} className="@container max-w-3xl space-y-6" noValidate onSubmit={(event) => void onSubmit(event)}>
      <Section title={t("documents.company")} hint={t("documents.companyHint")}>{COMPANY.map((key) => text(key))}</Section>
      <Section title={t("documents.defaults")} hint={t("documents.defaultsHint")}>
        {SETTING_NUMBERS.map(number)}
        {text("productionTime", t("documents.hints.productionTime"))}
      </Section>
      <Section title={t("documents.numbering")} hint={t("documents.numberingHint")}>{NUMBERED_KINDS.map(series)}</Section>
      {save.kind === "error" ? <ErrorNote error={save.error} /> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={isSaving} focusableWhenDisabled>{t(isSaving ? "documents.saving" : "documents.save")}</Button>
        <span role="status" className="text-sm text-muted-foreground">
          {save.kind === "saved" ? t("documents.saved") : save.kind === "unchanged" ? t("documents.nothingChanged") : ""}
        </span>
      </div>
    </form>
  );
}

// The admin's page (stage 10): our details, the defaults a new document starts from, and the numbers. It reads them
// again on each opening, so a save starts from what another admin may have saved meanwhile.
export function DocumentSettingsPage() {
  const { t } = useWords();
  const { state, reload, replace } = useLoad(fetchDocumentSettings);
  const heading = usePageHeading(state.kind !== "loading");
  return (
    <div className="space-y-6">
      <PageHeader title={t("documents.title")} headingRef={heading} description={t("documents.intro")} />
      {state.kind === "loading" ? <LoadingFallback className="py-12" /> : null}
      {state.kind === "error" ? (
        <ErrorNote error={documentSettingsErrorOf(state.error)}>
          <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
        </ErrorNote>
      ) : null}
      {state.kind === "ok" ? <SettingsForm stored={state.value} onSaved={replace} /> : null}
    </div>
  );
}
