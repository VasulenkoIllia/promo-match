import * as React from "react"
import {
  CircleSlashIcon,
  FileQuestionIcon,
  InboxIcon,
  LockIcon,
  SearchXIcon,
  TriangleAlertIcon,
  WifiOffIcon,
  type LucideIcon,
} from "lucide-react"

import { useFocusHeadingOnMount } from "@/hooks/use-focus-heading"
import { announce } from "@/lib/announce"
import { useErpUiT, type ErpUiKey } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"

/**
 * Стани сторінки й колекції (SPEC §8.1): порожньо вперше, нічого не знайдено, помилка з повтором,
 * немає доступу, офлайн, сторінку не знайдено; `PageSkeleton` — первинне завантаження.
 *
 * - Тексти за замовчуванням — з рядків кіта; `title`, `description` уточнюють під конкретний екран.
 * - `action` — головна дія стану («Створити рахунок»); для `error`/`offline` — `onRetry`,
 *   для `no-results` — `onReset` дають стандартні кнопки.
 * - Порожній стан ніколи не підміняє помилку: показуйте `error`, якщо дані не завантажились.
 * - Помилка й офлайн оголошуються скрінрідеру (role="alert"), решта — ні.
 * - `compact` — стан секції чи картки рядком, без великого блоку (заголовок h3).
 * - Стан замість усієї сторінки (h1) бере фокус на заголовок, коли фокус загубився разом зі зниклим
 *   вмістом (`useFocusHeadingOnMount`, WCAG 2.4.3); `focusHeading` — так само для іншого рівня;
 *   `headingRef` — заголовок для фокусу ззовні (межа помилок після невдалого повтору).
 * - `PageStateMain` — `<main>` для стану на місці сторінки поза оболонкою (вхід, брама сесії).
 */
export type PageStateKind =
  "empty" | "no-results" | "error" | "forbidden" | "offline" | "not-found"

const KINDS: Record<
  PageStateKind,
  { icon: LucideIcon; title: ErpUiKey; description: ErpUiKey; tone?: string }
> = {
  empty: {
    icon: InboxIcon,
    title: "pageState.empty.title",
    description: "pageState.empty.description",
  },
  "no-results": {
    icon: SearchXIcon,
    title: "pageState.noResults.title",
    description: "pageState.noResults.description",
  },
  error: {
    icon: TriangleAlertIcon,
    title: "pageState.error.title",
    description: "pageState.error.description",
    tone: "bg-destructive-soft text-destructive-foreground",
  },
  forbidden: {
    icon: LockIcon,
    title: "pageState.forbidden.title",
    description: "pageState.forbidden.description",
  },
  offline: {
    icon: WifiOffIcon,
    title: "pageState.offline.title",
    description: "pageState.offline.description",
    tone: "bg-warning-soft text-warning-foreground",
  },
  "not-found": {
    icon: FileQuestionIcon,
    title: "pageState.notFound.title",
    description: "pageState.notFound.description",
  },
}

const HEADINGS = { 1: "h1", 2: "h2", 3: "h3" } as const

export interface PageStateProps {
  kind: PageStateKind
  title?: string
  description?: string
  /** Іконка замість стандартної (напр. іконка модуля з lib/icons для `empty`). */
  icon?: LucideIcon
  /** Головна дія стану. */
  action?: React.ReactNode
  onRetry?: () => void
  onReset?: () => void
  /**
   * Компактний стан частини сторінки (секція, картка, вкладка): рядок з іконкою, текстом і діями
   * без мінімальної висоти й пунктирної рамки; на вузькому контейнері дії переносяться під текст.
   * Рамку чи відступ, якщо треба, дає `className`.
   */
  compact?: boolean
  /**
   * Рівень заголовка: 2 — стан частини сторінки під її h1 (за замовчуванням); 1 — стан замість
   * усієї сторінки («не знайдено», профіль не завантажився); 3 — стан секції чи вкладки під h2
   * (за замовчуванням для `compact`).
   */
  headingLevel?: 1 | 2 | 3
  /**
   * Фокус на заголовок при появі, якщо фокус загубився; за замовчуванням — для h1 (стан замість
   * сторінки).
   */
  focusHeading?: boolean
  headingRef?: React.RefObject<HTMLHeadingElement | null>
  className?: string
}

export function PageState({
  kind,
  title,
  description,
  icon,
  action,
  onRetry,
  onReset,
  compact = false,
  headingLevel = compact ? 3 : 2,
  focusHeading = headingLevel === 1,
  headingRef,
  className,
}: PageStateProps) {
  const t = useErpUiT()
  const config = KINDS[kind]
  const Heading = HEADINGS[headingLevel]
  const Icon = icon ?? config.icon
  const isAlert = kind === "error" || kind === "offline"
  const ownHeading = React.useRef<HTMLHeadingElement>(null)
  const heading = headingRef ?? ownHeading
  const focusable = focusHeading || Boolean(headingRef)
  useFocusHeadingOnMount(heading, focusHeading)
  const retry = isAlert ? onRetry : undefined
  const reset = kind === "no-results" ? onReset : undefined
  const actions =
    action || retry || reset ? (
      <div
        className={cn(
          "flex flex-wrap gap-2",
          // У рядку дії беруть не більше половини: дві кнопки переносяться, а не стискають текст.
          compact
            ? "ps-11 @lg:max-w-1/2 @lg:justify-end @lg:ps-0"
            : "justify-center",
        )}
      >
        {action}
        {retry ? (
          <Button variant={action ? "outline" : "default"} onClick={retry}>
            {t(
              kind === "offline"
                ? "pageState.offline.retry"
                : "pageState.error.retry",
            )}
          </Button>
        ) : null}
        {reset ? (
          <Button variant="outline" onClick={reset}>
            <CircleSlashIcon aria-hidden />
            {t("pageState.noResults.reset")}
          </Button>
        ) : null}
      </div>
    ) : null
  const headingNode = (
    <Heading
      ref={heading}
      tabIndex={focusable ? -1 : undefined}
      className={
        cn(
          compact && "text-sm font-semibold",
          focusable && "focus-visible:outline-none",
        ) || undefined
      }
    >
      {title ?? t(config.title)}
    </Heading>
  )
  const text = description ?? t(config.description)

  if (compact)
    return (
      <div
        data-slot="page-state"
        data-kind={kind}
        data-compact=""
        role={isAlert ? "alert" : undefined}
        className={cn("@container w-full min-w-0", className)}
      >
        <div className="flex flex-col gap-3 @lg:flex-row @lg:items-center">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <span
              className={cn(
                "flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground [&_svg]:size-4",
                config.tone,
              )}
            >
              <Icon aria-hidden />
            </span>
            <div className="min-w-0 space-y-0.5 break-words">
              {headingNode}
              <p className="text-sm text-muted-foreground">{text}</p>
            </div>
          </div>
          {actions}
        </div>
      </div>
    )

  return (
    <Empty
      data-slot="page-state"
      data-kind={kind}
      role={isAlert ? "alert" : undefined}
      className={cn("min-h-64 border border-dashed", className)}
    >
      <EmptyHeader>
        <EmptyMedia
          variant="icon"
          className={cn(
            "size-10 [&_svg:not([class*='size-'])]:size-5",
            config.tone,
          )}
        >
          <Icon aria-hidden />
        </EmptyMedia>
        <EmptyTitle>{headingNode}</EmptyTitle>
        <EmptyDescription>{text}</EmptyDescription>
      </EmptyHeader>
      {actions ? <EmptyContent>{actions}</EmptyContent> : null}
    </Empty>
  )
}

/**
 * Стан на місці всієї сторінки поза оболонкою (екран входу не завантажився, профіль не прийшов):
 * `<main>` з відступом під стан. В оболонці стан стоїть у її `<main>`, рамка не потрібна.
 *
 *   <ErrorBoundary headingLevel={1} frame={(content) => <PageStateMain>{content}</PageStateMain>}>
 */
export function PageStateMain({ children }: { children: React.ReactNode }) {
  return (
    <main data-slot="page-state-main" className="p-4 pt-24">
      {children}
    </main>
  )
}

/**
 * Первинне завантаження — скелетон у формі майбутнього контенту (SPEC §8.2: лише в контейнерах).
 * `rows` — кількість рядків списку; для скрінрідера — підпис «Завантаження даних».
 */
export function PageSkeleton({
  rows = 6,
  className,
}: {
  rows?: number
  className?: string
}) {
  const t = useErpUiT()
  return (
    <div
      data-slot="page-skeleton"
      role="status"
      aria-label={t("pageState.loading")}
      aria-busy
      className={cn("space-y-3", className)}
    >
      <div className="flex items-center justify-between gap-4">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-control w-32" />
      </div>
      <Skeleton className="h-control w-full max-w-md" />
      <div className="space-y-1 rounded-lg border p-2">
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className="h-row w-full" />
        ))}
      </div>
    </div>
  )
}

/** Завантаження блоку всередині сторінки (картка налаштувань, список у секції): лише рядки. */
export function SectionSkeleton({
  rows = 3,
  className,
}: {
  rows?: number
  className?: string
}) {
  const t = useErpUiT()
  return (
    <div
      data-slot="section-skeleton"
      role="status"
      aria-label={t("pageState.loading")}
      aria-busy
      className={cn("space-y-2", className)}
    >
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-row w-full" />
      ))}
    </div>
  )
}

/** SPEC §8.2: до 1 с — без індикатора для скрінрідера. */
const LOADING_ANNOUNCE_DELAY_MS = 1000

/**
 * Оголосити завантаження, якщо воно триває понад 1 с (SPEC §8.2), — через постійний live-регіон
 * (lib/announce): новий `role="status"` скрінрідер часто не озвучує. Для скелетонів і fallback.
 */
export function useLoadingAnnouncement(message: string): void {
  React.useEffect(() => {
    let cancel: (() => void) | undefined
    const timer = setTimeout(() => {
      cancel = announce(message)
    }, LOADING_ANNOUNCE_DELAY_MS)
    return () => {
      clearTimeout(timer)
      cancel?.()
    }
  }, [message])
}

/**
 * Частина, що ще вантажиться (лінивий чанк сторінки, вміст палітри): спінер з `aria-busy`, а якщо
 * вантаження триває понад 1 с, — «Завантаження» через постійний live-регіон (lib/announce):
 * новий `role="status"` у fallback скрінрідер часто не озвучує.
 */
export function LoadingFallback({
  label,
  className,
}: {
  /** Текст оголошення; за замовчуванням «Завантаження». */
  label?: string
  className?: string
}) {
  const t = useErpUiT()
  useLoadingAnnouncement(label ?? t("common.loading"))
  return (
    <div
      data-slot="loading-fallback"
      aria-busy
      className={cn("flex items-center justify-center", className)}
    >
      <Spinner aria-hidden className="size-6" />
    </div>
  )
}
