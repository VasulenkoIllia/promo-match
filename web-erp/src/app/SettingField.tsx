import { useId } from "react";
import { FormSelect } from "@/components/erp/form-select";
import { Badge } from "@/components/ui/badge";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { SETTING_CHOICES, type SearchSettings, type SettingKey } from "@/core/search-settings";
import { settingHint, settingName, valueName } from "@/core/settings-text";
import { useWords } from "@/core/words";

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

// One setting: a switch, or a list of its values; names and hints in the words of core/settings-text.ts. The admin's
// page (src/pages/SearchSettingsPage.tsx) and the search's own block (src/search/SettingsBlock.tsx) show the same fields.
export function SettingField({ settingKey, value, mark, onChange }: SettingFieldProps) {
  const id = useId();
  const words = useWords();
  const choices = SETTING_CHOICES[settingKey];
  const hint = settingHint(words, settingKey);
  const describedBy = hint ? `${id}-hint` : undefined;
  if (!choices) {
    return (
      <Field orientation="horizontal">
        <Switch
          id={id}
          checked={value[settingKey] === true}
          onCheckedChange={(checked) => onChange(settingKey, checked)}
          aria-describedby={describedBy}
        />
        <FieldContent>
          <FieldLabel htmlFor={id}>{settingName(words, settingKey)}<Mark text={mark} /></FieldLabel>
          {hint ? <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription> : null}
        </FieldContent>
      </Field>
    );
  }
  return (
    <Field>
      <FieldLabel htmlFor={id}>{settingName(words, settingKey)}<Mark text={mark} /></FieldLabel>
      <FormSelect<string>
        id={id}
        aria-describedby={describedBy}
        items={choices.map((choice) => ({ value: choice, label: valueName(words, choice) }))}
        value={String(value[settingKey])}
        onValueChange={(next) => onChange(settingKey, next as SearchSettings[typeof settingKey])}
      />
      {hint ? <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription> : null}
    </Field>
  );
}
