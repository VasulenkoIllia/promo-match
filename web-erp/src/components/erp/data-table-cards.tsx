import * as React from "react"
import { flushSync } from "react-dom"

import { WindowFailed } from "@/components/erp/data-table-cells"
import { useVirtualRows } from "@/hooks/use-virtual-rows"
import type {
  DataTableColumn,
  DataTableSort,
  DataTableSource,
  RowWindowState,
} from "@/lib/data-table-core"
import { useErpUiT } from "@/lib/i18n"
import { isShortcutKey, SHORTCUTS } from "@/lib/shortcuts"
import { cn } from "@/lib/utils"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"

/**
 * Картки erp/data-table на вузькому контейнері (SPEC §9: таблиця на телефоні → картки).
 * Ставиться разом з erp/data-table.
 *
 * - W3C APG Feed: `role="feed"`, картки — `article` з `aria-posinset`/`aria-setsize` на весь список;
 *   PageDown/PageUp (і стрілки на самій картці) переводять фокус між картками, Tab — у дії картки.
 * - Вміст картки — з тих самих колонок: `card: "title"` — назва (нею названо картку), `subtitle` —
 *   рядок під назвою, `badge` — позначка поруч, `actions` — дії праворуч угорі, `select` — прапорець
 *   вибору перед назвою, `field` — пари «підпис і значення» у дві колонки.
 * - Великий список — віртуальний, у власній області на висоту екрана (вікторина 14.10.2026).
 */

export interface DataTableCardsProps<T> {
  label: string
  columns: readonly DataTableColumn<T>[]
  getRowId: (row: T) => string
  source: DataTableSource<T>
  height?: string
  busy: boolean
  /** Вибір рядків: вибрана картка підсвічена (стан передає ще й прапорець). */
  isSelected?: (row: T) => boolean
  /** Закріплені записи: картка підсвічена (ADR-0024). */
  isPinned?: (row: T) => boolean
}

/** Крок між картками за клавішею; 0 — клавіша не для стрічки. */
function feedStep(key: string): -1 | 0 | 1 {
  if (isShortcutKey(SHORTCUTS.cardsNext, key)) return 1
  return isShortcutKey(SHORTCUTS.cardsPrevious, key) ? -1 : 0
}

const CARD_ESTIMATE_PX = 120
const GAP_PX = 8
/**
 * Обрізання з трикрапкою, але з запасом 12 px убік і 6 px угору й униз (текст на місці): кнопка
 * erp/editable-cell і її кільце фокуса виходять за текст і не мають обрізатись.
 */
const CLIP = "-mx-3 -my-1.5 truncate px-3 py-1.5"
const OVERSCAN = 4
type CardRole = NonNullable<DataTableColumn<unknown>["card"]>

function roleOf<T>(column: DataTableColumn<T>, index: number): CardRole {
  return column.card ?? (index === 0 || column.sticky ? "title" : "field")
}

export function DataTableCards<T>({
  label,
  columns,
  getRowId,
  source,
  height,
  busy,
  isSelected,
  isPinned,
}: DataTableCardsProps<T>) {
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const id = React.useId()
  const [active, setActive] = React.useState(0)
  const [shownKey, setShownKey] = React.useState(source.listKey)
  if (shownKey !== source.listKey) {
    setShownKey(source.listKey)
    setActive(0)
  }
  const activeIndex = Math.min(active, source.rowCount - 1)

  const { virtualizer, items, failedRows } = useVirtualRows<T, HTMLElement>({
    source,
    scrollRef,
    activeIndex,
    estimateSize: CARD_ESTIMATE_PX,
    overscan: OVERSCAN,
    gap: GAP_PX,
  })

  // Колонка прапорців не рахується: «перша колонка — назва» — серед колонок даних.
  const dataColumns = columns.filter((column) => column.card !== "select")
  const byRole = (role: CardRole) =>
    dataColumns.filter((column, index) => roleOf(column, index) === role)
  const roles: CardRoles<T> = {
    title: byRole("title"),
    subtitle: byRole("subtitle"),
    badge: byRole("badge"),
    field: byRole("field"),
    actions: byRole("actions"),
    select: columns.filter((column) => column.card === "select"),
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    const step = feedStep(event.key)
    const target = event.target as HTMLElement
    const isCard = target.dataset.card !== undefined
    // Усередині картки стрілки лишаються елементам; PageUp/PageDown — завжди між картками.
    if (!step || (!isCard && event.key.startsWith("Arrow"))) return
    const card = target.closest<HTMLElement>("[data-card]")
    if (!card) return
    const next = Math.min(
      Math.max(Number(card.dataset.card) + step, 0),
      source.rowCount - 1,
    )
    event.preventDefault()
    flushSync(() => {
      setActive(next)
    })
    const nextCard = scrollRef.current?.querySelector<HTMLElement>(
      `[data-card="${String(next)}"]`,
    )
    nextCard?.focus({ preventScroll: true })
    nextCard?.scrollIntoView({ block: "nearest" })
  }

  const onFocus = (event: React.FocusEvent<HTMLElement>) => {
    const card = event.target.closest<HTMLElement>("[data-card]")
    if (card) setActive(Number(card.dataset.card))
  }

  return (
    // W3C APG Feed: стрічка сама веде фокус між картками (PageUp/PageDown).
    // eslint-disable-next-line jsx-a11y-x/no-noninteractive-element-interactions
    <div
      ref={scrollRef}
      role="feed"
      aria-label={label}
      aria-busy={busy || undefined}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      className="overflow-auto"
      style={{ height }}
    >
      <div
        className={source.virtual ? "relative" : "space-y-2"}
        style={
          source.virtual ? { height: virtualizer.getTotalSize() } : undefined
        }
      >
        {items.map((item) => {
          const row = source.rowAt(item.index)
          const titleId = `${id}-${String(item.index)}`
          return (
            // W3C APG Feed: картка фокусується, щоб PageUp/PageDown переводили між картками.
            <article
              key={item.key}
              ref={source.virtual ? virtualizer.measureElement : undefined}
              data-index={item.index}
              data-card={item.index}
              aria-posinset={source.rowOffset + item.index + 1}
              aria-setsize={source.totalCount}
              aria-labelledby={row ? titleId : undefined}
              aria-busy={row ? undefined : true}
              data-selected={row && isSelected?.(row) ? "" : undefined}
              data-pinned={row && isPinned?.(row) ? "" : undefined}
              tabIndex={item.index === activeIndex ? 0 : -1}
              className="rounded-lg border bg-card p-3 text-card-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring data-pinned:border-primary/40 data-pinned:bg-muted/50 data-selected:bg-accent"
              style={
                source.virtual
                  ? { position: "absolute", insetInline: 0, top: item.start }
                  : undefined
              }
            >
              {row ? (
                <CardBody
                  key={getRowId(row)}
                  row={row}
                  roles={roles}
                  titleId={titleId}
                />
              ) : (
                <CardPlaceholder
                  state={source.windowAt(item.index)}
                  showError={failedRows.has(item.index)}
                />
              )}
            </article>
          )
        })}
      </div>
    </div>
  )
}

type CardRoles<T> = Record<Exclude<CardRole, "none">, DataTableColumn<T>[]>

const cellsOf = <T,>(columns: DataTableColumn<T>[], row: T) =>
  columns.map((column) => (
    <React.Fragment key={column.id}>{column.cell(row)}</React.Fragment>
  ))

function CardBody<T>({
  row,
  roles,
  titleId,
}: {
  row: T
  roles: CardRoles<T>
  titleId: string
}) {
  return (
    <>
      <div className="flex items-start gap-2">
        {roles.select.length ? (
          // 24 px під прапорець 16 px: до сусідніх цілей ≥ 24 px (WCAG 2.5.8).
          <div className="flex size-6 shrink-0 items-center justify-center">
            {cellsOf(roles.select, row)}
          </div>
        ) : null}
        <div className="min-w-0 flex-1">
          <div id={titleId} className="font-medium">
            {cellsOf(roles.title, row)}
          </div>
          {roles.subtitle.length ? (
            <div className={cn(CLIP, "text-sm text-muted-foreground")}>
              {cellsOf(roles.subtitle, row)}
            </div>
          ) : null}
        </div>
        {cellsOf(roles.badge, row)}
        {roles.actions.length ? (
          <div className="-my-1 flex shrink-0 gap-1">
            {cellsOf(roles.actions, row)}
          </div>
        ) : null}
      </div>
      {roles.field.length ? (
        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
          {roles.field.map((column) => (
            <div
              key={column.id}
              className={cn("min-w-0", column.align === "end" && "text-end")}
            >
              <dt className="text-xs text-muted-foreground">{column.header}</dt>
              <dd className={CLIP}>{column.cell(row)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </>
  )
}

function CardPlaceholder({
  state,
  showError,
}: {
  state: RowWindowState | undefined
  showError: boolean
}) {
  const t = useErpUiT()
  if (state?.status === "error")
    // Повідомлення з повтором — у першій картці невдалого вікна, решта порожні (як у гріді).
    return showError ? (
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <WindowFailed state={state} onRetry={state.retry} />
      </div>
    ) : (
      <div className="h-5" />
    )
  return (
    <div className="space-y-2">
      <span className="sr-only">{t("dataTable.loadingRow")}</span>
      <Skeleton aria-hidden className="h-5 w-1/2" />
      <Skeleton aria-hidden className="h-4 w-3/4" />
      <Skeleton aria-hidden className="h-4 w-2/3" />
    </div>
  )
}

/**
 * Сортування в картковому вигляді: заголовків колонок немає, тож вибір «колонка й напрям» —
 * у рядку стану таблиці. Лише колонки з `sortField`.
 */
export function CardSortSelect<T>({
  columns,
  sort,
  onSortChange,
}: {
  columns: readonly DataTableColumn<T>[]
  sort: DataTableSort
  onSortChange: (sort: DataTableSort) => void
}) {
  const t = useErpUiT()
  const id = React.useId()
  const items = columns.flatMap((column) =>
    column.sortField
      ? (["ASC", "DESC"] as const).map((order) => ({
          value: `${column.sortField ?? ""}:${order}`,
          label: t(
            order === "ASC" ? "dataTable.ascending" : "dataTable.descending",
            { column: column.header },
          ),
        }))
      : [],
  )
  if (!items.length) return null
  return (
    <>
      <label htmlFor={id} className="sr-only">
        {t("dataTable.sortBy")}
      </label>
      <Select
        items={items}
        value={`${sort.field}:${sort.order}`}
        onValueChange={(value: string | null) => {
          const [field, order] = (value ?? "").split(":")
          if (field && (order === "ASC" || order === "DESC"))
            onSortChange({ field, order })
        }}
      >
        <SelectTrigger id={id} size="sm" className="ms-auto">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  )
}
