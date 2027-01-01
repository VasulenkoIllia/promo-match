import type { TFunction } from "i18next";
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Outlet, useLocation } from "react-router";
import { AppShell, type NavGroup } from "@/components/erp/app-shell";
import { ErrorBoundary } from "@/components/erp/error-boundary";
import { PageSkeleton } from "@/components/erp/page-state";
import { UserMenu } from "@/components/erp/user-menu";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { ACTION_ICONS, MODULE_ICONS, SHELL_ICONS, STATUS_ICONS } from "@/lib/icons";
import { lazyWithPreload } from "@/lib/lazy";
import type { Role } from "@/core/api";
import { CreatedLinkProvider } from "./created-link";
import { OwnProductsProvider, useOwnProducts } from "./own-products";
import { ProfileProvider, useProfile } from "./profile";
import { useSession, useSignedInUser } from "./session";

const SearchPage = lazyWithPreload(() => import("@/pages/SearchPage").then((m) => m.SearchPage));

// The pages of the shell, by the first part of their path (src/app/App.tsx)
export const PATHS = {
  search: "/",
  catalog: "/catalog",
  ownProducts: "/own-products",
  comparisons: "/comparisons",
  suppliers: "/suppliers",
  users: "/users",
  searchSettings: "/search-settings",
  costs: "/costs",
  orders: "/orders",
  clients: "/clients",
  account: "/account",
  documentSettings: "/document-settings",
} as const;

export const comparisonPath = (id: number): string => `${PATHS.comparisons}/${id}`;
export const orderPath = (id: number): string => `${PATHS.orders}/${id}`;
export const offerPath = (orderId: number): string => `${orderPath(orderId)}/offer`;
export const confirmationPath = (orderId: number): string => `${orderPath(orderId)}/confirmation`;
export const deliveryNotePath = (orderId: number): string => `${orderPath(orderId)}/delivery-note`;
export const prepaymentPath = (orderId: number): string => `${orderPath(orderId)}/prepayment`;
export const invoicePath = (orderId: number): string => `${orderPath(orderId)}/invoice`;

type PageId = keyof typeof PATHS;
type Translate = TFunction<"app">;

function activeOf(pathname: string): PageId | undefined {
  const first = `/${pathname.split("/")[1] ?? ""}`;
  return (Object.keys(PATHS) as PageId[]).find((id) => PATHS[id] === first);
}

// Only what the role may open: the server refuses the rest anyway (403), the item would just lead to an error
function navOf(role: Role, t: Translate, ownCount: number | undefined): NavGroup[] {
  const main: NavGroup = {
    id: "main",
    label: t("nav.main"),
    items: [
      { id: "search", label: t("nav.search"), shortLabel: t("nav.searchShort"), href: PATHS.search, icon: ACTION_ICONS.search, mobile: true },
      { id: "catalog", label: t("nav.catalog"), shortLabel: t("nav.catalogShort"), href: PATHS.catalog, icon: MODULE_ICONS.F5, mobile: true },
      {
        id: "ownProducts", label: t("nav.ownProducts"), shortLabel: t("nav.ownProductsShort"), href: PATHS.ownProducts,
        icon: MODULE_ICONS.F1, badge: ownCount, mobile: true,
      },
      { id: "comparisons", label: t("nav.comparisons"), href: PATHS.comparisons, icon: MODULE_ICONS.LC12 },
      { id: "orders", label: t("nav.orders"), href: PATHS.orders, icon: MODULE_ICONS.B3 },
      { id: "clients", label: t("nav.clients"), href: PATHS.clients, icon: MODULE_ICONS.B1 },
      { id: "suppliers", label: t("nav.suppliers"), shortLabel: t("nav.suppliersShort"), href: PATHS.suppliers, icon: MODULE_ICONS.F4, mobile: true },
    ],
  };
  if (role !== "admin") return [main];
  return [main, {
    id: "admin",
    label: t("nav.admin"),
    items: [
      { id: "users", label: t("nav.users"), href: PATHS.users, icon: MODULE_ICONS.A2 },
      { id: "searchSettings", label: t("nav.searchSettings"), href: PATHS.searchSettings, icon: ACTION_ICONS.settings },
      { id: "documentSettings", label: t("nav.documentSettings"), href: PATHS.documentSettings, icon: MODULE_ICONS.LC03 },
      { id: "costs", label: t("nav.costs"), href: PATHS.costs, icon: MODULE_ICONS.E5 },
    ],
  }];
}

// The page's scroll is shared and a short page cuts it: coming back to the search finds the place in its results, any
// other page starts at its top. A scroll the browser makes as the search hides is not the search's. The page the shell
// opens on is no move: its scroll is the one the browser gives back on a reload.
function usePageScroll(isSearch: boolean, pathname: string) {
  const searchScroll = useRef(0);
  const isSearchShown = useRef(isSearch);
  const shownPath = useRef(pathname);
  useEffect(() => {
    const save = () => {
      if (isSearchShown.current) searchScroll.current = window.scrollY;
    };
    window.addEventListener("scroll", save, { passive: true });
    return () => window.removeEventListener("scroll", save);
  }, []);
  useLayoutEffect(() => {
    isSearchShown.current = isSearch;
    if (shownPath.current === pathname) return;
    shownPath.current = pathname;
    window.scrollTo(0, isSearch ? searchScroll.current : 0);
  }, [isSearch, pathname]);
}

function SignOutFailed() {
  const { t } = useTranslation();
  const Icon = STATUS_ICONS.destructive;
  return (
    <Alert variant="destructive" className="rounded-none">
      <Icon aria-hidden />
      <AlertDescription>{t("session.signOutFailed")}</AlertDescription>
    </Alert>
  );
}

function Frame() {
  const { t } = useTranslation();
  const user = useSignedInUser();
  const { signOut } = useSession();
  const { pathname } = useLocation();
  const own = useOwnProducts();
  const profile = useProfile();
  const [hasSignOutFailed, setHasSignOutFailed] = useState(false);
  // A slow sign-out is not sent again by a second click
  const isSigningOut = useRef(false);

  const endSession = async () => {
    if (isSigningOut.current) return;
    isSigningOut.current = true;
    setHasSignOutFailed(false);
    try {
      await signOut();
    } catch (error) {
      console.error(error);
      setHasSignOutFailed(true);
    } finally {
      isSigningOut.current = false;
    }
  };

  // The tab names the page: the sign-in card set its own title, and it would stay after the way in
  const active = activeOf(pathname);
  const isSearch = active === "search";
  // The search mounts when first opened and then stays, hidden under the other pages: its form and paid results outlive
  // a move in the menu, as on the old screen's tabs
  const [hasOpenedSearch, setHasOpenedSearch] = useState(isSearch);
  if (isSearch && !hasOpenedSearch) setHasOpenedSearch(true);
  usePageScroll(isSearch, pathname);
  useEffect(() => {
    document.title = active ? `${t(`nav.${active}`)} · ${t("app.title")}` : t("app.title");
  }, [active, t]);

  const photoUrl = profile.state.kind === "ok" ? profile.state.value.photoUrl : null;
  const ownCount = own.state.kind === "ok" ? own.state.value.products.length : undefined;
  return (
    <AppShell
      nav={navOf(user.role, t, ownCount)}
      activeId={active}
      header={<span className="truncate px-2 text-sm font-semibold">{t("app.title")}</span>}
      renderLink={(href) => <Link to={href} />}
      banner={hasSignOutFailed ? <SignOutFailed /> : undefined}
      actions={
        <UserMenu
          user={{ name: user.login, avatarUrl: photoUrl ?? undefined }}
          showPalette={false}
          showDensity={false}
          onSignOut={() => void endSession()}
        >
          <DropdownMenuItem render={<Link to={PATHS.account} />}>
            <SHELL_ICONS.user aria-hidden />
            {t("nav.account")}
          </DropdownMenuItem>
        </UserMenu>
      }
    >
      <ErrorBoundary key={pathname}>
        <Suspense fallback={<PageSkeleton />}>
          <Outlet />
        </Suspense>
      </ErrorBoundary>
      {hasOpenedSearch ? (
        <div hidden={!isSearch}>
          <ErrorBoundary>
            <Suspense fallback={<PageSkeleton />}>
              <SearchPage isActive={isSearch} />
            </Suspense>
          </ErrorBoundary>
        </div>
      ) : null}
    </AppShell>
  );
}

// The signed-in part of the screen. Its state (own products, the link just made) lives as long as the session: the gate
// takes it away with the shell when the session ends.
export function Shell() {
  return (
    <OwnProductsProvider>
      <CreatedLinkProvider>
        <ProfileProvider>
          <Frame />
        </ProfileProvider>
      </CreatedLinkProvider>
    </OwnProductsProvider>
  );
}
