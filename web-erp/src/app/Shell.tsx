import { Suspense, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Outlet, useLocation } from "react-router";
import { AppShell, type NavGroup } from "@/components/erp/app-shell";
import { ErrorBoundary } from "@/components/erp/error-boundary";
import { PageSkeleton } from "@/components/erp/page-state";
import { UserMenu } from "@/components/erp/user-menu";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ACTION_ICONS, MODULE_ICONS, STATUS_ICONS } from "@/lib/icons";
import type { Role } from "@web/api";
import { CreatedLinkProvider } from "./created-link";
import { OwnProductsProvider, useOwnProducts } from "./own-products";
import { useSession, useSignedInUser } from "./session";

// The pages of the shell, by the first part of their path (src/app/App.tsx)
export const PATHS = {
  search: "/",
  ownProducts: "/own-products",
  suppliers: "/suppliers",
  users: "/users",
  searchSettings: "/search-settings",
} as const;

type PageId = keyof typeof PATHS;
type Translate = ReturnType<typeof useTranslation>["t"];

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
      {
        id: "ownProducts", label: t("nav.ownProducts"), shortLabel: t("nav.ownProductsShort"), href: PATHS.ownProducts,
        icon: MODULE_ICONS.F1, badge: ownCount, mobile: true,
      },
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
    ],
  }];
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
  useEffect(() => {
    document.title = active ? `${t(`nav.${active}`)} · ${t("app.title")}` : t("app.title");
  }, [active, t]);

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
          user={{ name: user.login }}
          showPalette={false}
          showDensity={false}
          onSignOut={() => void endSession()}
        />
      }
    >
      <ErrorBoundary key={pathname}>
        <Suspense fallback={<PageSkeleton />}>
          <Outlet />
        </Suspense>
      </ErrorBoundary>
    </AppShell>
  );
}

// The signed-in part of the screen. Its state (own products, the link just made) lives as long as the session: the gate
// takes it away with the shell when the session ends.
export function Shell() {
  return (
    <OwnProductsProvider>
      <CreatedLinkProvider>
        <Frame />
      </CreatedLinkProvider>
    </OwnProductsProvider>
  );
}
