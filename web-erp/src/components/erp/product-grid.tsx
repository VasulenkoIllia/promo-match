import * as React from "react"

import { announce } from "@/lib/announce"
import { useErpUiT } from "@/lib/i18n"
import { ukPhotos } from "@/lib/i18n-uk-photos"
import { LAYOUT_ICONS } from "@/lib/icons"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

/**
 * Сітка карток товарів з фото (частина UI11, ADR-0101): результати пошуку, каталог, підбір.
 *
 * - Колонки — за шириною контейнера (`@container`, SPEC §9), від однієї на телефоні.
 * - До сотні карток без зайвих перемальовувань: картка перемальовується, лише коли змінився її запис чи
 *   `renderItem`; введення деінде на сторінці сітку не чіпає. Тож `renderItem` — стабільна функція
 *   (`useCallback`), а змінений запис — новий об'єкт лише цього запису.
 * - `ProductCard` — слоти: фото (`erp/photo-gallery`), рядок над назвою, назва, опис, ціни, позначки,
 *   варіанти (`ProductVariants`), дії.
 * - `ProductVariants` — таблиця варіантів: малюється, лише коли її відкрили (у товару їх буває сотня), колонки,
 *   порожні в усіх рядках, не показуються. `display="inline"` (типово) — розгортка в картці, відкрита картка займає
 *   дві колонки сітки; `display="sheet"` — кнопка в картці й таблиця в бічній панелі, картки ряду однакові (ADR-0106).
 */
export interface ProductGridProps<T> {
  readonly items: readonly T[]
  readonly getKey: (item: T) => React.Key
  /** Стабільна функція (`useCallback`): інакше перемальовуються всі картки. */
  readonly renderItem: (item: T, index: number) => React.ReactNode
  /** Назва списку для скрінрідера: «Результати пошуку». */
  readonly label: string
  /** Перше завантаження: замість карток — скелетони. */
  readonly loading?: boolean
  readonly skeletonCount?: number
  readonly className?: string
}

const DEFAULT_SKELETONS = 8

interface GridItemProps {
  item: unknown
  index: number
  renderItem: (item: unknown, index: number) => React.ReactNode
}

const GridItem = React.memo(function GridItem({
  item,
  index,
  renderItem,
}: GridItemProps) {
  return (
    // Відкриті варіанти в картці (`display="inline"`): дві колонки, а фото — тієї ж висоти, що в одній.
    // Варіанти в панелі (`display="sheet"`) — без <details>: картка лишається в одній колонці.
    <li className="min-w-0 @min-[29rem]:has-[details[open]]:col-span-2 @min-[29rem]:has-[details[open]]:**:data-[slot=photo-gallery-frame]:aspect-[2]">
      {renderItem(item, index)}
    </li>
  )
})

function CardSkeleton() {
  return (
    <li className="flex flex-col gap-2 rounded-lg border p-3" aria-hidden>
      <Skeleton className="aspect-square w-full" />
      <Skeleton className="h-4 w-2/3" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-1/2" />
    </li>
  )
}

const GRID_CLASS =
  "grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-4 p-0"

function ProductGridImpl<T>({
  items,
  getKey,
  renderItem,
  label,
  loading = false,
  skeletonCount = DEFAULT_SKELETONS,
  className,
}: ProductGridProps<T>) {
  const t = useErpUiT(ukPhotos)
  const render = renderItem as (item: unknown, index: number) => React.ReactNode
  // Новий role="status" разом зі скелетонами часто мовчить: озвучує спільний регіон (lib/announce).
  // Скасування прибирає «Завантаження» з регіону, коли картки прийшли.
  React.useEffect(
    () => (loading ? announce(t("photos.grid.loading")) : undefined),
    [loading, t],
  )
  return (
    <div className={cn("@container", className)} data-slot="product-grid">
      {loading ? (
        <ul aria-label={label} aria-busy className={GRID_CLASS}>
          {Array.from({ length: skeletonCount }, (_, index) => (
            <CardSkeleton key={index} />
          ))}
        </ul>
      ) : (
        // role="list": Safari без нього не читає список із list-style: none.
        // eslint-disable-next-line jsx-a11y-x/no-redundant-roles -- див. коментар вище
        <ul role="list" aria-label={label} className={GRID_CLASS}>
          {items.map((item, index) => (
            <GridItem
              key={getKey(item)}
              item={item}
              index={index}
              renderItem={render}
            />
          ))}
        </ul>
      )}
    </div>
  )
}

/** Сітка карток; `React.memo` з тими самими типами, що в `ProductGridImpl`. */
export const ProductGrid = React.memo(ProductGridImpl) as typeof ProductGridImpl

export interface ProductCardProps {
  /** Назва товару — заголовок картки. */
  readonly title: React.ReactNode
  /** Рівень заголовка: 3, коли над сіткою є h2. */
  readonly headingLevel?: 2 | 3 | 4
  /** Фото: зазвичай `PhotoGallery`. */
  readonly photo?: React.ReactNode
  /** Рядок над назвою: постачальник, код, посилання на сторінку. */
  readonly eyebrow?: React.ReactNode
  /** Рядки опису під назвою: категорія, збіг, наявність. */
  readonly description?: React.ReactNode
  readonly prices?: React.ReactNode
  readonly badges?: React.ReactNode
  /** Таблиця варіантів: `ProductVariants`, розгорткою в картці чи в бічній панелі. */
  readonly variants?: React.ReactNode
  /** Дії картки: оцінка, прив'язки. */
  readonly actions?: React.ReactNode
  readonly children?: React.ReactNode
  readonly className?: string
}

export function ProductCard({
  title,
  headingLevel = 3,
  photo,
  eyebrow,
  description,
  prices,
  badges,
  variants,
  actions,
  children,
  className,
}: ProductCardProps) {
  const titleId = React.useId()
  const Heading = `h${String(headingLevel)}` as "h2" | "h3" | "h4"
  return (
    <article
      aria-labelledby={titleId}
      data-slot="product-card"
      className={cn(
        "flex h-full min-w-0 flex-col gap-2 rounded-lg border bg-card p-3 text-sm text-card-foreground",
        className,
      )}
    >
      {photo ? (
        // Фото над рядком під ним: зона дотику 44 px посилання в `eyebrow` не перехоплює мініатюри (ADR-0106).
        <div
          className="relative z-1 flex flex-col"
          data-slot="product-card-photo"
        >
          {photo}
        </div>
      ) : null}
      {eyebrow ? (
        <div className="text-xs text-muted-foreground">{eyebrow}</div>
      ) : null}
      <Heading id={titleId} className="text-base font-medium break-words">
        {title}
      </Heading>
      {description ? (
        <div className="space-y-1 text-muted-foreground">{description}</div>
      ) : null}
      {prices ? <div className="font-medium tabular-nums">{prices}</div> : null}
      {badges ? <div className="flex flex-wrap gap-1">{badges}</div> : null}
      {children}
      {variants}
      {actions ? (
        <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
          {actions}
        </div>
      ) : null}
    </article>
  )
}

export interface VariantColumn<T> {
  readonly id: string
  readonly header: string
  readonly value: (row: T) => React.ReactNode
  /** Число: праворуч, однакова ширина цифр. */
  readonly numeric?: boolean
  /** Показувати, навіть коли в усіх рядках порожньо. */
  readonly keep?: boolean
}

export interface ProductVariantsProps<T> {
  /** Підпис згорнутої таблиці чи кнопки панелі: «12 варіантів: білий, чорний…». */
  readonly summary: React.ReactNode
  readonly columns: readonly VariantColumn<T>[]
  readonly rows: readonly T[]
  readonly getRowId: (row: T) => string
  /** Назва таблиці для скрінрідера; у панелі — і назва області з прокруткою. */
  readonly label: string
  /**
   * Де відкривається таблиця: `inline` (типово) — розгортка в картці, картка займає дві колонки сітки; `sheet` —
   * кнопка на всю ширину картки відкриває бічну панель (`ui/sheet`), картки ряду лишаються однакові.
   */
  readonly display?: "inline" | "sheet"
  /** Заголовок панелі, лише з `display="sheet"`: назва товару. Без нього — `label`. */
  readonly title?: React.ReactNode
  /** Рядок під заголовком панелі, лише з `display="sheet"`: «постачальник · код · 12 варіантів». */
  readonly description?: React.ReactNode
  /** Вміст під таблицею, поки її відкрито: інше про товар (збіги, посилання). */
  readonly children?: React.ReactNode
}

type VariantTableProps<T> = Pick<
  ProductVariantsProps<T>,
  "columns" | "rows" | "getRowId" | "label"
> & {
  /** Назва області горизонтальної прокрутки широкої таблиці; без неї — «Таблиця». */
  readonly scrollLabel?: string
}

const isEmptyValue = (value: React.ReactNode) =>
  value === null || value === undefined || value === "" || value === false

function VariantTable<T>({
  columns,
  rows,
  getRowId,
  label,
  scrollLabel,
}: VariantTableProps<T>) {
  const shown = columns.filter(
    (column) =>
      column.keep || rows.some((row) => !isEmptyValue(column.value(row))),
  )
  return (
    <Table label={scrollLabel} aria-label={label}>
      <TableHeader>
        <TableRow>
          {shown.map((column) => (
            <TableHead
              key={column.id}
              className={cn(column.numeric && "text-right")}
            >
              {column.header}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={getRowId(row)}>
            {shown.map((column) => (
              <TableCell
                key={column.id}
                className={cn(column.numeric && "text-right tabular-nums")}
              >
                {column.value(row)}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

type VariantsSheetProps<T> = Omit<ProductVariantsProps<T>, "display">
type VariantsInlineProps<T> = Omit<
  VariantsSheetProps<T>,
  "title" | "description"
>

function VariantsInline<T>({
  summary,
  children,
  ...table
}: VariantsInlineProps<T>) {
  const [isOpen, setIsOpen] = React.useState(false)
  return (
    <details
      data-slot="product-variants"
      className="group/variants min-w-0 rounded-md border"
      onToggle={(event) => {
        setIsOpen(event.currentTarget.open)
      }}
    >
      <summary className="min-h-touch cursor-pointer rounded-md px-2 py-1.5 outline-none select-none focus-visible:ring-2 focus-visible:ring-ring">
        {summary}
      </summary>
      {isOpen ? (
        <div className="border-t">
          <VariantTable {...table} scrollLabel={table.label} />
          {children ? <div className="p-2">{children}</div> : null}
        </div>
      ) : null}
    </details>
  )
}

const TableIcon = LAYOUT_ICONS.table

function VariantsSheet<T>({
  summary,
  title,
  description,
  children,
  ...table
}: VariantsSheetProps<T>) {
  const [isOpen, setIsOpen] = React.useState(false)
  // Зміна адреси («Назад», перехід за #) закриває панель: інакше вона лишилась би над іншою сторінкою.
  React.useEffect(() => {
    if (!isOpen) return
    const close = () => {
      setIsOpen(false)
    }
    window.addEventListener("popstate", close)
    window.addEventListener("hashchange", close)
    return () => {
      window.removeEventListener("popstate", close)
      window.removeEventListener("hashchange", close)
    }
  }, [isOpen])
  return (
    <Sheet open={isOpen} onOpenChange={setIsOpen}>
      <SheetTrigger
        data-slot="product-variants"
        render={
          <Button
            variant="outline"
            className="h-auto min-h-touch w-full justify-start py-1.5 text-left font-normal whitespace-normal"
          />
        }
      >
        <TableIcon aria-hidden />
        {summary}
      </SheetTrigger>
      <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        <SheetHeader className="pr-12">
          <SheetTitle>{title || table.label}</SheetTitle>
          {description ? (
            <SheetDescription>{description}</SheetDescription>
          ) : null}
        </SheetHeader>
        {/* Своя прокрутка: область у порядку фокуса, клавіші гортають довгу таблицю; pt — місце для кільця фокуса.
            Малюється лише відкритою. Область широкої таблиці всередині — «Таблиця», а не ще раз `label`. */}
        <div
          role="region"
          aria-label={table.label}
          tabIndex={0}
          className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pt-0.5 pb-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <VariantTable {...table} />
          {children}
        </div>
      </SheetContent>
    </Sheet>
  )
}

export function ProductVariants<T>({
  display = "inline",
  title,
  description,
  ...props
}: ProductVariantsProps<T>) {
  return display === "sheet" ? (
    <VariantsSheet {...props} title={title} description={description} />
  ) : (
    <VariantsInline {...props} />
  )
}
