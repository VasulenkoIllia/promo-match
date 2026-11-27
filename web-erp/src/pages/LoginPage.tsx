import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useLocation } from "react-router";
import { AuthCard } from "@/components/erp/auth-card";
import { type AuthFormFailure, LoginForm } from "@/components/erp/login-form";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { STATUS_ICONS } from "@/lib/icons";
import { useErpUiT } from "@/lib/i18n";
import { ukSignIn } from "@/lib/i18n-uk-sign-in";
import { ApiError } from "@/core/api";
import { signIn, signInFailure } from "@/app/api";
import { CheckingSession } from "@/app/CheckingSession";
import { historyText, returnPathOf } from "@/app/return-path";
import { useSession } from "@/app/session";

export function LoginPage() {
  const { t } = useTranslation();
  const tKit = useErpUiT(ukSignIn);
  const { state, signedIn } = useSession();
  const location = useLocation();
  const area = useRef<HTMLDivElement>(null);
  const passedLogin = historyText(location.state, "login");
  const hasForm = state.kind === "signed-out" || state.kind === "check-failed";

  // The kit's form keeps its fields to itself: the login a link's page made goes in, the focus to what is left to type
  useEffect(() => {
    if (!hasForm) return;
    const field = (name: string) => area.current?.querySelector<HTMLInputElement>(`input[name="${name}"]`);
    const login = field("username");
    if (passedLogin && login && !login.value) login.value = passedLogin;
    // Run twice (StrictMode) it gives the same focus: the passed login is in by then
    (passedLogin && login?.value === passedLogin ? field("password") : login)?.focus();
  }, [hasForm, passedLogin]);

  if (state.kind === "checking") return <CheckingSession />;
  if (state.kind === "signed-in") return <Navigate to={returnPathOf(location.state)} replace />;

  const submit = async ({ identifier, password }: { identifier: string; password: string }):
    Promise<AuthFormFailure | undefined> => {
    try {
      signedIn(await signIn(identifier, password));
      return undefined;
    } catch (error) {
      if (error instanceof ApiError) return signInFailure(error.failure, t("login.busy"), t("login.timeout"));
      throw error;
    }
  };

  const Info = STATUS_ICONS.info;
  return (
    <AuthCard
      title={tKit("auth.title")}
      description={t("app.title")}
      footer={<p className="text-center text-sm text-muted-foreground">{t("login.forgot")}</p>}
    >
      <div ref={area} className="space-y-4">
        {state.kind === "signed-out" && state.reason === "expired" ? (
          <Alert variant="info">
            <Info aria-hidden />
            <AlertDescription>{t("login.expired")}</AlertDescription>
          </Alert>
        ) : null}
        <LoginForm onSubmit={submit} />
      </div>
    </AuthCard>
  );
}
