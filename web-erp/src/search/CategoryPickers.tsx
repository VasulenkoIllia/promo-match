import { type ReactNode, type RefObject, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { CategoryFilter, CategoryOption, SharedGroupOption } from "@/core/api";
import type { SharedCategoryEntry } from "@/core/format";
import { pathKey, type SupplierCategoryNode, supplierCategoryTree } from "@/core/supplier-categories";
import { text } from "@/core/text";
import { Chips } from "./Chips";

const PATH_SEPARATOR = " > ";
// A list shows no tree: a node is indented by its depth (core/supplier-categories.ts, up to 5 levels)
const DEPTH_INDENT = ["", "pl-5", "pl-8", "pl-11", "pl-14"];

interface PickerProps {
  id: string;
  label: string;
  placeholder: string;
  items: { value: string; label: string }[];
  picked: string | null;
  onPick: (value: string | null) => void;
  onAdd: () => void;
  trigger: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
}

// A group or a category is picked, then added with the button, as on the old screen
function PickRow({ id, label, placeholder, items, picked, onPick, onAdd, trigger, children }: PickerProps) {
  return (
    <>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="flex gap-2">
        <Select items={items} value={picked} onValueChange={(next) => onPick(typeof next === "string" ? next : null)}>
          <SelectTrigger id={id} ref={trigger} className="min-w-0 flex-1">
            <SelectValue placeholder={placeholder} />
          </SelectTrigger>
          <SelectContent>{children}</SelectContent>
        </Select>
        <Button type="button" variant="outline" disabled={!picked} focusableWhenDisabled onClick={onAdd}>
          {text.filters.addCategory}
        </Button>
      </div>
    </>
  );
}

interface CategoryPickerProps {
  groups: SharedGroupOption[];
  chosen: string[];
  categories: Map<string, SharedCategoryEntry>;
  onChange: (chosen: string[]) => void;
}

// The shared categories of every supplier: a whole group or one of its categories
export function CategoryPicker({ groups, chosen, categories, onChange }: CategoryPickerProps) {
  const [picked, setPicked] = useState<string | null>(null);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const items = useMemo(() => groups.flatMap((group) => [
    { value: group.code, label: `${group.name.uk}: ${text.filters.wholeGroup(group.models)}` },
    ...group.categories.map((category) => ({ value: category.code, label: text.filters.category(category.name.uk, category.models) })),
  ]), [groups]);
  // A category without models would only empty the search
  const isUnavailable = (code: string, models: number) => !models || chosen.includes(code);

  const add = () => {
    if (picked && !chosen.includes(picked)) onChange([...chosen, picked]);
    setPicked(null);
  };

  return (
    <Field>
      <PickRow
        id={id}
        label={text.filters.categories}
        placeholder={text.filters.pickCategory}
        items={items}
        picked={picked}
        onPick={setPicked}
        onAdd={add}
        trigger={trigger}
      >
        {groups.map((group) => (
          <SelectGroup key={group.code}>
            <SelectLabel>{group.name.uk}</SelectLabel>
            <SelectItem value={group.code} disabled={isUnavailable(group.code, group.models)}>
              {text.filters.wholeGroup(group.models)}
            </SelectItem>
            {group.categories.map((category) => (
              <SelectItem key={category.code} value={category.code} disabled={isUnavailable(category.code, category.models)}>
                {text.filters.category(category.name.uk, category.models)}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </PickRow>
      <Chips
        chips={chosen.map((code) => {
          const name = categories.get(code)?.name ?? code;
          return { key: code, name, removeLabel: text.filters.removeCategory(name) };
        })}
        onRemove={(code) => onChange(chosen.filter((each) => each !== code))}
        fallbackFocus={trigger}
      />
    </Field>
  );
}

interface SupplierCategoryPickerProps {
  source: { code: string; name: string };
  options: CategoryOption[];
  chosen: CategoryFilter[];
  onChange: (chosen: CategoryFilter[]) => void;
}

// The one chosen supplier's own tree, beside the shared categories. A node without a name in the catalogue still gets a
// word, and a chosen node the tree no longer has says so: with it the search finds nothing.
export function SupplierCategoryPicker({ source, options, chosen, onChange }: SupplierCategoryPickerProps) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<string | null>(null);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const nodes = useMemo(() => supplierCategoryTree(options, source.code), [options, source.code]);
  const nameOf = (name: string) => name.trim() || t("search.unnamedNode");
  const nodeLabel = (node: SupplierCategoryNode) => text.filters.category(nameOf(node.path.at(-1) ?? ""), node.models);
  const items = nodes.map((node) => ({ value: pathKey(node.path), label: nodeLabel(node) }));
  const treeKeys = new Set(items.map((item) => item.value));
  const chosenKeys = new Set(chosen.map((each) => pathKey(each.path)));

  const add = () => {
    const node = nodes.find((each) => pathKey(each.path) === picked);
    if (node && picked && !chosenKeys.has(picked)) onChange([...chosen, { source: source.code, path: node.path }]);
    setPicked(null);
  };

  if (!nodes.length && !chosen.length) return null;
  return (
    <Field>
      <PickRow
        id={id}
        label={text.filters.supplierCategories(source.name)}
        placeholder={text.filters.pickSupplierCategory}
        items={items}
        picked={picked}
        onPick={setPicked}
        onAdd={add}
        trigger={trigger}
      >
        {nodes.map((node) => {
          const key = pathKey(node.path);
          return (
            <SelectItem key={key} value={key} disabled={chosenKeys.has(key)} className={DEPTH_INDENT[node.depth]} lang="en">
              {nodeLabel(node)}
            </SelectItem>
          );
        })}
      </PickRow>
      <Chips
        chips={chosen.map((each) => {
          const key = pathKey(each.path);
          const name = each.path.map(nameOf).join(PATH_SEPARATOR);
          return {
            key, name, lang: "en", note: treeKeys.has(key) ? null : t("search.nodeGone"), removeLabel: text.filters.removeCategory(name),
          };
        })}
        onRemove={(key) => onChange(chosen.filter((each) => pathKey(each.path) !== key))}
        fallbackFocus={trigger}
      />
      <FieldDescription>{text.filters.supplierCategoriesHint}</FieldDescription>
    </Field>
  );
}
