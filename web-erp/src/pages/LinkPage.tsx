import { type Ref, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { AuthCard } from "@/components/erp/auth-card";
import { type AuthFormFailure, SetPasswordForm } from "@/components/erp/login-form";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { STATUS_ICONS } from "@/lib/icons";
import { ApiError } from "@web/api";
import { acceptInvite, acceptReset, type LinkKind } from "@web/users-api";
import { linkFailure } from "@/app/api";
import { forgetStartLink, startLinkFor, type TakenLink, takenOf } from "@/app/start-link";

// The server's bound (src/auth/request.ts): a short password is refused here, so it costs none of the link's attempts
const MIN_PASSWORD_CHARS = 12;

function LoginField({ ref, value, onChange, isMissing }:
  { ref: Ref<HTMLInputElement>; value: string; onChange: (value: string) => void; isMissing: boolean }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <Field data-invalid={isMissing || undefined}>
      <FieldLabel htmlFor={id}>{t("link.login")}</FieldLabel>
      <Input
        ref={ref}
        id={id}
        name="username"
        autoComplete="username"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        autoFocus
        value={value}
        aria-invalid={isMissing || undefined}
        aria-describedby={`${id}-hint${isMissing ? ` ${id}-error` : ""}`}
        onChange={(event) => onChange(event.target.value)}
      />
      <FieldDescription id={`${id}-hint`}>{t("link.loginHint")}</FieldDescription>
      {isMissing ? <FieldError id={`${id}-error`}>{t("link.loginMissing")}</FieldError> : null}
    </Field>
  );
}

// One link's form; a new # in the address gives a new one (LinkPage's key)
function LinkForm({ kind, token }: { kind: LinkKind; token: string | null }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [login, setLogin] = useState("");
  const [isLoginMissing, setIsLoginMissing] = useState(false);
  const [doneLogin, setDoneLogin] = useState<string | null>(null);
  const loginField = useRef<HTMLInputElement>(null);
  const toLogin = () => void navigate("/login", { state: doneLogin ? { login: doneLogin } : undefined });

  if (!token || doneLogin) {
    const Icon = doneLogin ? STATUS_ICONS.success : STATUS_ICONS.destructive;
    return (
      // A card of its own: the form's button the focus was on is gone, the heading takes the focus
      <AuthCard key={doneLogin ? "done" : "no-token"} title={t(`link.${kind}.title`)}>
        <div className="space-y-4">
          <Alert variant={doneLogin ? "success" : "destructive"}>
            <Icon aria-hidden />
            <AlertDescription>{doneLogin ? t(`link.${kind}.done`, { login: doneLogin }) : t("link.noToken")}</AlertDescription>
          </Alert>
          <Button className="w-full" onClick={toLogin}>{t("link.toLogin")}</Button>
        </div>
      </AuthCard>
    );
  }

  const submit = async ({ password }: { password: string }): Promise<AuthFormFailure | undefined> => {
    const newLogin = login.trim();
    if (kind === "invite" && !newLogin) {
      setIsLoginMissing(true);
      return { kind: "message", message: t("link.loginMissing") };
    }
    try {
      const accepted = kind === "invite" ? await acceptInvite(token, newLogin, password) : await acceptReset(token, password);
      // The login the server made or reset goes on screen and into the sign-in form
      if (typeof accepted.login !== "string" || !accepted.login) throw new ApiError({ kind: "bad-answer" });
      setDoneLogin(accepted.login);
      return undefined;
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      return linkFailure(error.failure, {
        refused: t("link.refused"), otherPage: t("link.otherPage"), loginTaken: t("link.loginTaken"), timeout: t("login.timeout"),
      });
    }
  };

  return (
    <AuthCard key="form" title={t(`link.${kind}.title`)}>
      {/* The login is the form's first field: checked before the kit's form checks the password and sends anything, the
          error next to the field and the focus in it */}
      <div
        onSubmitCapture={(event) => {
          if (kind !== "invite" || login.trim()) return;
          event.preventDefault();
          event.stopPropagation();
          setIsLoginMissing(true);
          loginField.current?.focus();
        }}
      >
        <SetPasswordForm
          minLength={MIN_PASSWORD_CHARS}
          context={kind === "invite" && login ? [login] : undefined}
          submitLabel={t(`link.${kind}.submit`)}
          onSubmit={submit}
        >
          {kind === "invite" ? (
            <LoginField
              ref={loginField}
              value={login}
              isMissing={isLoginMissing}
              onChange={(value) => {
                setLogin(value);
                setIsLoginMissing(false);
              }}
            />
          ) : null}
        </SetPasswordForm>
      </div>
    </AuthCard>
  );
}

// The page of an admin's one-time link (/new/invite#<token>, /new/reset#<token>). The token leaves the address before
// the first render (main.tsx, src/app/start-link.ts): it stays out of the history's later entries, a bookmark and a
// screenshot, and lives in the page's memory only. A new link opened in the same tab (another #) gives a new form,
// without a reload, and leaves the address here.
export function LinkPage({ kind }: { kind: LinkKind }) {
  const { pathname, hash } = useLocation();
  const navigate = useNavigate();
  const [taken, setTaken] = useState<TakenLink>(() => (hash ? null : startLinkFor(kind)) ?? takenOf(pathname, hash));
  if (hash && hash !== taken.hash) setTaken(takenOf(pathname, hash));

  useEffect(() => forgetStartLink(), []);
  useEffect(() => {
    if (hash) void navigate(pathname, { replace: true });
  }, [hash, pathname, navigate]);

  return <LinkForm key={taken.hash} kind={kind} token={taken.token} />;
}
