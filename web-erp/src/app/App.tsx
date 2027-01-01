import { type ReactNode, Suspense } from "react";
import { useTranslation } from "react-i18next";
import { createBrowserRouter, Link, Navigate, Outlet, RouterProvider, useLocation } from "react-router";
import { ErrorBoundary } from "@/components/erp/error-boundary";
import { LoadingFallback, PageState, PageStateMain } from "@/components/erp/page-state";
import { buttonVariants } from "@/components/ui/button";
import { IconProvider } from "@/lib/icons";
import { lazyWithPreload } from "@/lib/lazy";
import { ApiError } from "@/core/api";
import { isNetworkFailure } from "./api";
import { CheckingSession } from "./CheckingSession";
import { SessionProvider, useSession, useSignedInUser } from "./session";
import { PATHS, Shell } from "./Shell";

const LoginPage = lazyWithPreload(() => import("@/pages/LoginPage").then((m) => m.LoginPage));
const LinkPage = lazyWithPreload(() => import("@/pages/LinkPage").then((m) => m.LinkPage));
const OwnProductsPage = lazyWithPreload(() => import("@/pages/OwnProductsPage").then((m) => m.OwnProductsPage));
const SuppliersPage = lazyWithPreload(() => import("@/pages/SuppliersPage").then((m) => m.SuppliersPage));
const SupplierPage = lazyWithPreload(() => import("@/pages/SupplierPage").then((m) => m.SupplierPage));
const CatalogPage = lazyWithPreload(() => import("@/pages/CatalogPage").then((m) => m.CatalogPage));
const ComparisonsPage = lazyWithPreload(() => import("@/pages/ComparisonsPage").then((m) => m.ComparisonsPage));
const ComparisonPage = lazyWithPreload(() => import("@/pages/ComparisonPage").then((m) => m.ComparisonPage));
const OrdersPage = lazyWithPreload(() => import("@/pages/OrdersPage").then((m) => m.OrdersPage));
const ConfirmationPage = lazyWithPreload(() => import("@/pages/ConfirmationPage").then((m) => m.ConfirmationPage));
const DeliveryNotePage = lazyWithPreload(() => import("@/pages/DeliveryNotePage").then((m) => m.DeliveryNotePage));
const PrepaymentPage = lazyWithPreload(() => import("@/pages/PrepaymentPage").then((m) => m.PrepaymentPage));
const InvoicePage = lazyWithPreload(() => import("@/pages/InvoicePage").then((m) => m.InvoicePage));
const OfferPage = lazyWithPreload(() => import("@/pages/OfferPage").then((m) => m.OfferPage));
const OrderPage = lazyWithPreload(() => import("@/pages/OrderPage").then((m) => m.OrderPage));
const ClientsPage = lazyWithPreload(() => import("@/pages/ClientsPage").then((m) => m.ClientsPage));
const AccountPage = lazyWithPreload(() => import("@/pages/AccountPage").then((m) => m.AccountPage));
const DocumentSettingsPage = lazyWithPreload(() => import("@/pages/DocumentSettingsPage").then((m) => m.DocumentSettingsPage));
const UsersPage = lazyWithPreload(() => import("@/pages/UsersPage").then((m) => m.UsersPage));
const SearchSettingsPage = lazyWithPreload(() => import("@/pages/SearchSettingsPage").then((m) => m.SearchSettingsPage));
const CostsPage = lazyWithPreload(() => import("@/pages/CostsPage").then((m) => m.CostsPage));

// The check of the session in its own words: a status names itself, the rest gets the kit's own text of its state
function CheckFailed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation();
  const status = error instanceof ApiError && error.failure.kind === "status" ? error.failure.status : null;
  return (
    <PageStateMain>
      <PageState
        kind={isNetworkFailure(error) ? "offline" : "error"}
        headingLevel={1}
        title={t("session.checkFailed")}
        description={status === null ? undefined : t("session.checkStatus", { status })}
        onRetry={onRetry}
      />
    </PageStateMain>
  );
}

// The pages behind the sign-in; the way back after it is the page asked for
function SignedInGate() {
  const { state, retryCheck } = useSession();
  const { pathname } = useLocation();
  switch (state.kind) {
    case "checking":
      return <CheckingSession />;
    case "check-failed":
      return <CheckFailed error={state.error} onRetry={retryCheck} />;
    case "signed-out":
      return <Navigate to="/login" replace state={state.reason === "signed-out" ? undefined : { from: pathname }} />;
    case "signed-in":
      return <Outlet />;
  }
}

// The server refuses a manager anyway (403): the page says so instead of failing on its first call
function AdminOnly({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const user = useSignedInUser();
  if (user.role === "admin") return children;
  return <PageState kind="forbidden" headingLevel={1} title={t("forbidden.title")} />;
}

function NotFound() {
  const { t } = useTranslation();
  return (
    <PageState
      kind="not-found"
      headingLevel={1}
      title={t("notFound.title")}
      action={<Link to={PATHS.search} className={buttonVariants()}>{t("notFound.toStart")}</Link>}
    />
  );
}

// A fault in what the pages' own boundaries do not hold (the gate, the shell's frame): the kit's page with a reload, not
// the router's own one with the stack
function RouteFault() {
  return (
    <PageStateMain>
      <PageState kind="error" headingLevel={1} onRetry={() => window.location.reload()} />
    </PageStateMain>
  );
}

// A page outside the shell: its own boundary for a chunk that did not load
function Standalone({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary headingLevel={1}>
      <Suspense fallback={<LoadingFallback className="min-h-dvh" />}>{children}</Suspense>
    </ErrorBoundary>
  );
}

const router = createBrowserRouter(
  [
    { path: "/login", element: <Standalone><LoginPage /></Standalone>, errorElement: <RouteFault /> },
    { path: "/invite", element: <Standalone><LinkPage kind="invite" /></Standalone>, errorElement: <RouteFault /> },
    { path: "/reset", element: <Standalone><LinkPage kind="reset" /></Standalone>, errorElement: <RouteFault /> },
    {
      element: <SignedInGate />,
      errorElement: <RouteFault />,
      children: [{
        element: <Shell />,
        children: [
          // The search is the shell's own: it stays mounted while another page is open (Shell.tsx)
          { index: true, element: null },
          { path: PATHS.ownProducts, element: <OwnProductsPage /> },
          { path: PATHS.catalog, element: <CatalogPage /> },
          // For every signed-in role (decision of the owner 2026-12-29)
          { path: PATHS.comparisons, element: <ComparisonsPage /> },
          { path: `${PATHS.comparisons}/:comparisonId`, element: <ComparisonPage /> },
          // For every signed-in role, as «Наш склад»
          { path: PATHS.orders, element: <OrdersPage /> },
          { path: `${PATHS.orders}/:orderId`, element: <OrderPage /> },
          { path: `${PATHS.orders}/:orderId/offer`, element: <OfferPage /> },
          { path: `${PATHS.orders}/:orderId/confirmation`, element: <ConfirmationPage /> },
          { path: `${PATHS.orders}/:orderId/delivery-note`, element: <DeliveryNotePage /> },
          { path: `${PATHS.orders}/:orderId/prepayment`, element: <PrepaymentPage /> },
          { path: `${PATHS.orders}/:orderId/invoice`, element: <InvoicePage /> },
          { path: PATHS.clients, element: <ClientsPage /> },
          { path: PATHS.account, element: <AccountPage /> },
          { path: PATHS.suppliers, element: <SuppliersPage /> },
          // A manager sees the card too, its settings without the save (decision 2026-11-29)
          { path: `${PATHS.suppliers}/:code`, element: <SupplierPage /> },
          { path: PATHS.users, element: <AdminOnly><UsersPage /></AdminOnly> },
          { path: PATHS.searchSettings, element: <AdminOnly><SearchSettingsPage /></AdminOnly> },
          { path: PATHS.documentSettings, element: <AdminOnly><DocumentSettingsPage /></AdminOnly> },
          // The admin's alone, and without the owner's margin (decision of the owner 2026-12-01)
          { path: PATHS.costs, element: <AdminOnly><CostsPage /></AdminOnly> },
          { path: "*", element: <NotFound /> },
        ],
      }],
    },
  ],
  // The screen's base path (vite.config.ts, base), none for /: the routes above are written without it
  { basename: import.meta.env.BASE_URL.replace(/\/$/, "") },
);

export function App() {
  return (
    <IconProvider>
      <SessionProvider>
        <RouterProvider router={router} />
      </SessionProvider>
    </IconProvider>
  );
}
