import { type SubmitEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { FormSelect } from "@/components/erp/form-select";
import { PageHeader } from "@/components/erp/page-header";
import { LoadingFallback } from "@/components/erp/page-state";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { useFormat } from "@/lib/format";
import { STATUS_ICONS } from "@/lib/icons";
import {
  hasNoListFor, SETTING_CHOICES, SETTING_KEYS, type SearchSettings, type SettingKey, type SettingsAnswer,
} from "@web/search-settings";
import { settingHint, settingName, settingsErrorText, valueName } from "@web/settings-text";
import { type ErrorText, errorTextFor } from "@web/text";
import { fetchSearchSettings, saveSearchSettings } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { usePageHeading } from "@/app/page-heading";
import { useLoad } from "@/app/use-load";

type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; error: ErrorText };

interface SettingFieldProps {
  settingKey: SettingKey;
  value: SearchSettings;
  // Where the setting differs from the search of before the switches, said beside its name
  mark: string | null;
  onChange: <Key extends SettingKey>(key: Key, next: SearchSettings[Key]) => void;
}

function Mark({ text }: { text: string | null }) {
  return text ? <Badge variant="outline" className="ml-2 font-normal">{text}</Badge> : null;
}

// One setting: a switch, or a list of its values; names and hints in the old screen's words (@web/settings-text). The
// search screen's own block of settings shows the same fields (src/search/SettingsBlock.tsx).
export function SettingField({ settingKey, value, mark, onChange }: SettingFieldProps) {
  const id = useId();
  const choices = SETTING_CHOICES[settingKey];
  if (!choices) {
    return (
      <Field orientation="horizontal">
        <Switch
          id={id}
          checked={value[settingKey] === true}
          onCheckedChange={(checked) => onChange(settingKey, checked)}
          aria-describedby={`${id}-hint`}
        />
        <FieldContent>
          <FieldLabel htmlFor={id}>{settingName(settingKey)}<Mark text={mark} /></FieldLabel>
          <FieldDescription id={`${id}-hint`}>{settingHint(settingKey)}</FieldDescription>
        </FieldContent>
      </Field>
    );
  }
  return (
    <Field>
      <FieldLabel htmlFor={id}>{settingName(settingKey)}<Mark text={mark} /></FieldLabel>
      <FormSelect<string>
        id={id}
        aria-describedby={`${id}-hint`}
        items={choices.map((choice) => ({ value: choice, label: valueName(choice) }))}
        value={String(value[settingKey])}
        onValueChange={(next) => onChange(settingKey, next as SearchSettings[typeof settingKey])}
      />
      <FieldDescription id={`${id}-hint`}>{settingHint(settingKey)}</FieldDescription>
    </Field>
  );
}

// The admin's defaults for every search. A save of what is already saved is allowed: it also drops from the row what this
// version no longer knows.
function SettingsForm({ answer, onSaved }: { answer: SettingsAnswer; onSaved: (answer: SettingsAnswer) => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<SearchSettings>(answer.defaults);
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const isSaving = save.kind === "saving";
  const Warn = STATUS_ICONS.warning;

  const change = <Key extends SettingKey>(key: Key, next: SearchSettings[Key]) => {
    setDraft((current) => ({ ...current, [key]: next }));
    if (!isSaving) setSave({ kind: "idle" });
  };

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving) return;
    setSave({ kind: "saving" });
    try {
      const saved = await saveSearchSettings(draft);
      setDraft(saved.defaults);
      setSave({ kind: "saved" });
      onSaved(saved);
    } catch (error) {
      setSave({ kind: "error", error: errorTextFor(error, settingsErrorText) });
    }
  };

  const markOf = (key: SettingKey) => (draft[key] === answer.codeDefaults[key]
    ? null
    : t("settings.beforeSwitches", { value: valueName(answer.codeDefaults[key]).toLowerCase() }));
  return (
    <form className="max-w-3xl space-y-6" onSubmit={(event) => void submit(event)}>
      <fieldset disabled={isSaving} className="contents">
        <FieldGroup>
          {SETTING_KEYS.map((key) => (
            <SettingField key={key} settingKey={key} value={draft} mark={markOf(key)} onChange={change} />
          ))}
        </FieldGroup>
      </fieldset>
      {hasNoListFor(draft, false) ? (
        <Alert variant="warning">
          <Warn aria-hidden />
          <AlertDescription>{t("settings.noTextList")}</AlertDescription>
        </Alert>
      ) : null}
      {save.kind === "error" ? <ErrorNote error={save.error} /> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={isSaving} focusableWhenDisabled>{t("settings.save")}</Button>
        <Button
          type="button"
          variant="outline"
          disabled={isSaving}
          focusableWhenDisabled
          onClick={() => {
            setDraft(answer.codeDefaults);
            setSave({ kind: "idle" });
          }}
        >
          {t("settings.codeDefaults")}
        </Button>
        <span role="status" className="text-sm text-muted-foreground">{save.kind === "saved" ? t("settings.saved") : ""}</span>
      </div>
      <p className="text-sm text-muted-foreground">{t("settings.codeDefaultsHint")}</p>
    </form>
  );
}

// The admin's page: the server refuses a manager's save anyway (403). It reads the defaults again on each opening, so a
// save starts from what another admin may have saved meanwhile.
export function SearchSettingsPage() {
  const { t } = useTranslation();
  const format = useFormat();
  const { state, reload, replace } = useLoad(fetchSearchSettings);
  const heading = usePageHeading(state.kind !== "loading");
  const updatedAt = state.kind === "ok" ? state.value.updatedAt : null;
  return (
    <div className="space-y-6">
      <PageHeader
        headingRef={heading}
        title={t("settings.title")}
        description={
          <>
            <span className="block">{t("settings.intro")}</span>
            {state.kind === "ok" ? (
              <span className="mt-1 block">
                {updatedAt ? t("settings.updatedAt", { at: format.date(updatedAt, "dateTime") }) : t("settings.neverSaved")}
              </span>
            ) : null}
          </>
        }
      />
      {state.kind === "loading" ? <LoadingFallback className="py-12" /> : null}
      {state.kind === "error" ? (
        <ErrorNote error={errorTextFor(state.error, settingsErrorText)}>
          <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
        </ErrorNote>
      ) : null}
      {state.kind === "ok" ? <SettingsForm answer={state.value} onSaved={replace} /> : null}
    </div>
  );
}
