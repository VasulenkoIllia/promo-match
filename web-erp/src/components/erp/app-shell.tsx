import * as React from "react"
import { EllipsisIcon, type LucideIcon } from "lucide-react"

import { useErpUiT } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Separator } from "@/components/ui/separator"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar"

/**
 * Оболонка застосунку (SPEC §7 «Навігація», §9, §10).
 *
 * - Десктоп (≥ 1280 px) — сайдбар із групами модулів; згортається кнопкою або Ctrl+B.
 * - Планшет (768–1279 px) — вузька панель з іконками й підказками.
 * - Телефон — нижня панель на 4 розділи (`mobile: true`, короткий підпис — `shortLabel`) + «Ще», що
 *   відкриває повне меню.
 * - Топбар: кнопка сайдбара, хлібні крихти, слот `actions` (пошук, сповіщення, меню користувача).
 * - Посилання — звичайні `<a href>`; для роутера передайте `renderLink` (напр. `<Link to={href} />`).
 * - «Перейти до вмісту» — перше, що отримує фокус; липкі панелі не перекривають елемент у фокусі.
 */
export interface NavItem {
  id: string
  label: string
  href: string
  icon: LucideIcon
  /** Лічильник праворуч: на погодженні, непрочитані. */
  badge?: number
  /** Показувати в нижній панелі телефона (до 4 пунктів; решта — у «Ще»). */
  mobile?: boolean
  /**
   * Короткий підпис у нижній панелі телефона, коли `label` не вміщається («Рахунки» замість
   * «Рахунки клієнтам»). Повна назва лишається доступною назвою посилання. Беріть слово з `label`:
   * голосове керування називає те, що видно (WCAG 2.5.3); інакше доступна назва — обидва підписи.
   */
  shortLabel?: string
}

export interface NavGroup {
  id: string
  label: string
  items: NavItem[]
}

export interface Crumb {
  label: string
  href?: string
}

export type RenderLink = (href: string) => React.ReactElement

// Вміст посилання підставляє компонент, що його рендерить (render / cloneElement).
// eslint-disable-next-line jsx-a11y-x/anchor-has-content -- див. коментар вище
const defaultRenderLink: RenderLink = (href) => <a href={href} />

export interface AppShellProps {
  nav: NavGroup[]
  /** id активного пункту навігації. */
  activeId?: string
  /** Верх сайдбара: назва продукту або перемикач компанії. */
  header?: React.ReactNode
  /** Низ сайдбара. */
  footer?: React.ReactNode
  /**
   * Шлях до сторінки. Остання крихта без `href` — поточна сторінка; з `href` — посилання (напр.
   * список над карткою запису, назву якого показує h1 картки), тож крихті поточної сторінки `href`
   * не давайте. Інша крихта без `href` — підпис групи. На телефоні — лише остання.
   */
  breadcrumbs?: Crumb[]
  /** Права частина топбару. */
  actions?: React.ReactNode
  /** Смуга над топбаром: «Увійти як…», оголошення, офлайн. */
  banner?: React.ReactNode
  renderLink?: RenderLink
  children: React.ReactNode
}

const MAIN_ID = "erp-ui-main"
const MOBILE_ITEMS = 4

/**
 * Доступна назва пункту нижньої панелі з коротким підписом: повна назва, а якщо короткого підпису в ній
 * немає — обидва, щоб видиме слово було в назві (WCAG 2.5.3). Без короткого підпису — назва з тексту.
 */
function bottomNavName(item: Pick<NavItem, "label" | "shortLabel">) {
  const short = item.shortLabel?.trim()
  if (!short || short === item.label) return undefined
  return item.label.toLowerCase().includes(short.toLowerCase())
    ? item.label
    : `${short}, ${item.label}`
}

function NavMenu({
  nav,
  activeId,
  renderLink,
}: Pick<AppShellProps, "nav" | "activeId"> & { renderLink: RenderLink }) {
  const { isMobile, setOpenMobile } = useSidebar()
  return nav.map((group) => (
    <SidebarGroup key={group.id}>
      <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
      <SidebarMenu>
        {group.items.map((item) => {
          const active = item.id === activeId
          return (
            <SidebarMenuItem key={item.id}>
              <SidebarMenuButton
                render={renderLink(item.href)}
                isActive={active}
                aria-current={active ? "page" : undefined}
                tooltip={item.label}
                onClick={() => {
                  if (isMobile) setOpenMobile(false)
                }}
              >
                <item.icon aria-hidden />
                <span>{item.label}</span>
              </SidebarMenuButton>
              {item.badge ? (
                <SidebarMenuBadge>{item.badge}</SidebarMenuBadge>
              ) : null}
            </SidebarMenuItem>
          )
        })}
      </SidebarMenu>
    </SidebarGroup>
  ))
}

/** Нижня панель телефона: до 4 розділів + «Ще» (повне меню в шторці). */
function BottomNav({
  nav,
  activeId,
  renderLink,
}: Pick<AppShellProps, "nav" | "activeId"> & { renderLink: RenderLink }) {
  const t = useErpUiT()
  const { setOpenMobile, openMobile } = useSidebar()
  const items = nav
    .flatMap((group) => group.items)
    .filter((item) => item.mobile)
    .slice(0, MOBILE_ITEMS)
  // min-w-0: довгий підпис (en, «Languages & formats») обрізається, а не виштовхує «Ще» за край;
  // щоб не обрізався, пункт дає `shortLabel`.
  const itemClass =
    "flex min-h-touch min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-1 py-1.5 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:text-primary [&_svg]:size-5"
  return (
    <nav
      aria-label={t("shell.bottomNav")}
      data-slot="bottom-nav"
      className="fixed inset-x-0 bottom-0 z-20 border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <ul className="flex gap-1 px-2 py-1">
        {items.map((item) => {
          const active = item.id === activeId
          const link = renderLink(item.href)
          // Без короткого підпису aria-label не ставимо: він перекрив би свій aria-label посилання з renderLink.
          const name = bottomNavName(item)
          return (
            <li key={item.id} className="flex min-w-0 flex-1">
              {React.cloneElement(
                link,
                {
                  className: itemClass,
                  "aria-current": active ? "page" : undefined,
                  ...(name ? { "aria-label": name } : {}),
                } as React.HTMLAttributes<HTMLElement>,
                <item.icon aria-hidden />,
                <span className="max-w-full truncate">
                  {item.shortLabel?.trim() || item.label}
                </span>,
              )}
            </li>
          )
        })}
        <li className="flex min-w-0 flex-1">
          <button
            type="button"
            className={itemClass}
            aria-expanded={openMobile}
            aria-haspopup="dialog"
            onClick={() => {
              setOpenMobile(true)
            }}
          >
            <EllipsisIcon aria-hidden />
            <span className="max-w-full truncate">{t("shell.more")}</span>
          </button>
        </li>
      </ul>
    </nav>
  )
}

/** Остання крихта без `href` — поточна сторінка, з `href` — посилання; інша без `href` — підпис групи. */
function CrumbLabel({
  crumb,
  last,
  renderLink,
}: {
  crumb: Crumb
  last: boolean
  renderLink: RenderLink
}) {
  if (crumb.href)
    return (
      <BreadcrumbLink
        render={renderLink(crumb.href)}
        className={cn(last && "truncate font-medium")}
      >
        {crumb.label}
      </BreadcrumbLink>
    )
  if (last)
    return (
      <BreadcrumbPage className="truncate font-medium">
        {crumb.label}
      </BreadcrumbPage>
    )
  return <span className="truncate">{crumb.label}</span>
}

function Topbar({
  breadcrumbs,
  actions,
  renderLink,
}: Pick<AppShellProps, "breadcrumbs" | "actions"> & {
  renderLink: RenderLink
}) {
  const crumbs = breadcrumbs ?? []
  return (
    <header
      data-slot="topbar"
      className="flex h-14 shrink-0 items-center gap-2 border-b bg-background px-3 md:px-4"
    >
      <SidebarTrigger className="hidden md:inline-flex" />
      <Separator orientation="vertical" className="hidden h-5 md:block" />
      {crumbs.length ? (
        <Breadcrumb className="min-w-0 flex-1">
          <BreadcrumbList className="flex-nowrap">
            {crumbs.map((crumb, index) => {
              const last = index === crumbs.length - 1
              return (
                <React.Fragment key={`${crumb.label}-${String(index)}`}>
                  {/* На телефоні — лише поточна сторінка. */}
                  <BreadcrumbItem
                    className={cn("min-w-0", !last && "hidden md:inline-flex")}
                  >
                    <CrumbLabel
                      crumb={crumb}
                      last={last}
                      renderLink={renderLink}
                    />
                  </BreadcrumbItem>
                  {last ? null : (
                    <BreadcrumbSeparator className="hidden md:inline-flex" />
                  )}
                </React.Fragment>
              )
            })}
          </BreadcrumbList>
        </Breadcrumb>
      ) : (
        <div className="flex-1" />
      )}
      <div className="flex shrink-0 items-center gap-1">{actions}</div>
    </header>
  )
}

export function AppShell({
  nav,
  activeId,
  header,
  footer,
  breadcrumbs,
  actions,
  banner,
  renderLink = defaultRenderLink,
  children,
}: AppShellProps) {
  const t = useErpUiT()
  return (
    <SidebarProvider data-slot="app-shell">
      <a
        href={`#${MAIN_ID}`}
        className="sr-only z-50 rounded-md bg-background px-3 py-2 font-medium focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:ring-2 focus:ring-ring"
        onClick={(event) => {
          // Хеш-роутер не має перехоплювати це посилання: лише переносимо фокус.
          event.preventDefault()
          document.getElementById(MAIN_ID)?.focus()
        }}
      >
        {t("shell.skipToContent")}
      </a>
      <Sidebar collapsible="icon">
        {header ? <SidebarHeader>{header}</SidebarHeader> : null}
        <SidebarContent>
          <nav aria-label={t("shell.mainNav")}>
            <NavMenu nav={nav} activeId={activeId} renderLink={renderLink} />
          </nav>
        </SidebarContent>
        {footer ? <SidebarFooter>{footer}</SidebarFooter> : null}
        <SidebarRail />
      </Sidebar>
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Смуга й топбар липнуть разом: «Увійти як…» видно на будь-якій прокрутці. Не друкуються. */}
        <div className="sticky top-0 z-20 print:hidden">
          {banner}
          <Topbar
            breadcrumbs={breadcrumbs}
            actions={actions}
            renderLink={renderLink}
          />
        </div>
        <main
          id={MAIN_ID}
          tabIndex={-1}
          className="@container flex-1 px-4 py-6 pb-24 outline-none md:px-6 md:pb-6 print:p-0"
        >
          {children}
        </main>
      </div>
      <BottomNav nav={nav} activeId={activeId} renderLink={renderLink} />
    </SidebarProvider>
  )
}
