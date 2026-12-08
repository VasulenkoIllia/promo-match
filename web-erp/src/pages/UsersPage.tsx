import { type SubmitEvent, useCallback, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { CopyButton } from "@/components/erp/copy-button";
import { DataTable } from "@/components/erp/data-table";
import { FormSelect } from "@/components/erp/form-select";
import { PageHeader } from "@/components/erp/page-header";
import { StatusBadge } from "@/components/erp/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { announce } from "@/lib/announce";
import type { DataTableColumn } from "@/lib/data-table-core";
import { useFormat } from "@/lib/format";
import { ACTION_ICONS, STATUS_ICONS } from "@/lib/icons";
import type { ApiFailure, Role } from "@/core/api";
import { type ErrorText, errorTextFor } from "@/core/text";
import type { UserEntry } from "@/core/users-api";
import { roleName, usersErrorText } from "@/core/users-text";
import { type Message, useWords } from "@/core/words";
import { createInvite, createReset, fetchUsers, setUserActive } from "@/app/api";
import { type ShownLink, shownLink, useCreatedLink } from "@/app/created-link";
import { ErrorNote } from "@/app/ErrorNote";
import { usePageHeading } from "@/app/page-heading";
import { useSignedInUser } from "@/app/session";
import { useLoad } from "@/app/use-load";

const ROLES: Role[] = ["manager", "admin"];

// A reset's 409 (UsersPage, onReset)
const RESET_DISABLED: Message = ({ t }) => t("users.resetDisabled");

// A failed action of a row, with whose row it was
function actionErrorText({ login, error }: { login: string; error: ErrorText }): ErrorText {
  return { ...error, message: (words) => words.t("users.actionFailed", { login, message: error.message(words) }) };
}

function InviteCard({ onCreated }: { onCreated: (link: ShownLink) => void }) {
  const { t } = useTranslation();
  const words = useWords();
  const [role, setRole] = useState<Role>("manager");
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<ErrorText | null>(null);
  const id = useId();

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending) return;
    setIsPending(true);
    setError(null);
    try {
      const created = await createInvite(role);
      onCreated(shownLink(created, (shown) => shown.t("users.inviteTitle", {
        role: roleName(shown, role).toLocaleLowerCase(shown.format.locale),
      })));
    } catch (caught) {
      setError(errorTextFor(caught, usersErrorText));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle><h2>{t("users.newTitle")}</h2></CardTitle>
      </CardHeader>
      <CardContent>
        <form className="space-y-4" onSubmit={(event) => void submit(event)}>
          <Field>
            <FieldLabel htmlFor={id}>{t("users.role")}</FieldLabel>
            <FormSelect<Role>
              id={id}
              items={ROLES.map((each) => ({ value: each, label: roleName(words, each) }))}
              value={role}
              aria-describedby={`${id}-hint`}
              onValueChange={setRole}
            />
            <FieldDescription id={`${id}-hint`}>{t("users.roleHint")}</FieldDescription>
          </Field>
          {error ? <ErrorNote error={error} /> : null}
          <Button type="submit" disabled={isPending} focusableWhenDisabled>{t("users.createInvite")}</Button>
        </form>
      </CardContent>
    </Card>
  );
}

// The link just made. It stays while the admin looks at another page (src/app/created-link.tsx). Made just now, it takes
// the focus: it is shown once, and a screen reader reads its label and the link
function LinkCard({ link, isJustMade }: { link: ShownLink; isJustMade: boolean }) {
  const words = useWords();
  const { t, format } = words;
  const id = useId();
  return (
    <Card>
      <CardHeader>
        <CardTitle><h2>{link.title(words)}</h2></CardTitle>
      </CardHeader>
      <CardContent>
        <Field>
          <FieldLabel htmlFor={id}>{t("users.linkLabel")}</FieldLabel>
          <div className="flex flex-wrap gap-2">
            <Input
              id={id}
              readOnly
              autoFocus={isJustMade}
              value={link.url}
              className="min-w-0 flex-1"
              onFocus={(event) => event.currentTarget.select()}
            />
            <CopyButton value={link.url} label={t("users.copy")} showLabel variant="outline" />
          </div>
          <FieldDescription>{t("users.linkHint", { until: format.date(link.expiresAt, "dateTime") })}</FieldDescription>
        </Field>
      </CardContent>
    </Card>
  );
}

interface RowActions {
  pending: ReadonlySet<number>;
  onToggle: (user: UserEntry) => void;
  onReset: (user: UserEntry) => void;
}

// One menu per row: on a phone the table's card puts its actions next to the login, two buttons would squeeze it
function RowMenu({ user, isSelf, isPending, onToggle, onReset }:
  { user: UserEntry; isSelf: boolean; isPending: boolean } & Omit<RowActions, "pending">) {
  const { t } = useTranslation();
  // The server refuses a reset of a disabled user (409): enable them first. Nobody disables themselves
  if (!user.isActive && isSelf) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="outline" size="sm" className="relative touch-target" disabled={isPending} focusableWhenDisabled
            aria-label={t("users.actionsFor", { login: user.login })} />
        }
      >
        <ACTION_ICONS.more aria-hidden />
        {t("users.columns.actions")}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {user.isActive ? <DropdownMenuItem onClick={() => onReset(user)}>{t("users.reset")}</DropdownMenuItem> : null}
        {isSelf ? null : (
          <DropdownMenuItem variant={user.isActive ? "destructive" : "default"} onClick={() => onToggle(user)}>
            {t(user.isActive ? "users.disable" : "users.enable")}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function useColumns(selfLogin: string, { pending, onToggle, onReset }: RowActions): DataTableColumn<UserEntry>[] {
  const { t } = useTranslation();
  const words = useWords();
  const format = useFormat();
  return useMemo(() => [
    {
      id: "login",
      header: t("users.columns.login"),
      card: "title",
      cell: (user) => (
        <span className="break-all">
          {user.login}
          {user.login === selfLogin ? <span className="text-muted-foreground"> ({t("users.you")})</span> : null}
        </span>
      ),
    },
    { id: "role", header: t("users.columns.role"), cell: (user) => roleName(words, user.role) },
    {
      id: "state",
      header: t("users.columns.state"),
      card: "badge",
      cell: (user) => (
        <StatusBadge
          status={user.isActive
            ? { id: "active", label: t("users.active"), tone: "success" }
            : { id: "disabled", label: t("users.disabled"), tone: "neutral" }}
        />
      ),
    },
    { id: "created", header: t("users.columns.created"), cell: (user) => format.date(user.createdAt, "date") },
    {
      id: "actions",
      header: t("users.columns.actions"),
      card: "actions",
      minWidth: 14,
      cell: (user) => (
        <RowMenu user={user} isSelf={user.login === selfLogin} isPending={pending.has(user.id)} onToggle={onToggle} onReset={onReset} />
      ),
    },
  ], [t, words, format, selfLogin, pending, onToggle, onReset]);
}

// The admin's page (the gate shows it to an admin only; the server answers a manager 403 on its API). Read fresh on each
// opening.
export function UsersPage() {
  const { t } = useTranslation();
  const self = useSignedInUser();
  const { state, reload, refresh } = useLoad(fetchUsers);
  const { link, show } = useCreatedLink();
  const [pending, setPending] = useState<ReadonlySet<number>>(new Set());
  const [actionError, setActionError] = useState<{ login: string; error: ErrorText } | null>(null);
  const [isLinkJustMade, setIsLinkJustMade] = useState(false);
  const heading = usePageHeading(state.kind !== "loading");

  const showMade = useCallback((made: ShownLink) => {
    setIsLinkJustMade(true);
    show(made);
  }, [show]);

  const act = useCallback(async (user: UserEntry, work: () => Promise<void>, words: (failure: ApiFailure) => ErrorText) => {
    setPending((current) => new Set(current).add(user.id));
    setActionError(null);
    try {
      await work();
    } catch (error) {
      setActionError({ login: user.login, error: errorTextFor(error, words) });
    } finally {
      setPending((current) => new Set([...current].filter((id) => id !== user.id)));
    }
  }, []);

  const onToggle = useCallback((user: UserEntry) => void act(user, async () => {
    await setUserActive(user.id, !user.isActive);
    announce(t(user.isActive ? "users.disabledDone" : "users.enabledDone", { login: user.login }));
    await refresh();
  }, usersErrorText), [act, refresh, t]);
  // 409 here is a user another admin has just disabled, not the admin's own account
  const onReset = useCallback((user: UserEntry) => void act(user, async () => {
    showMade(shownLink(await createReset(user.id), (shown) => shown.t("users.resetTitle", { login: user.login })));
  }, (failure) => (failure.kind === "status" && failure.status === 409
    ? { message: RESET_DISABLED, detail: failure.detail }
    : usersErrorText(failure))), [act, showMade]);

  const columns = useColumns(self.login, { pending, onToggle, onReset });
  const Warn = STATUS_ICONS.warning;
  return (
    <div className="space-y-6">
      <PageHeader title={t("users.title")} description={t("users.description")} headingRef={heading} />
      <div className="grid gap-4 @container lg:grid-cols-2">
        <InviteCard onCreated={showMade} />
        {link ? <LinkCard key={link.url} link={link} isJustMade={isLinkJustMade} /> : null}
      </div>
      {actionError ? <ErrorNote error={actionErrorText(actionError)} /> : null}
      {state.kind === "error" ? (
        <ErrorNote error={errorTextFor(state.error, usersErrorText)}>
          <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
        </ErrorNote>
      ) : (
        <>
          {state.kind === "ok" && !state.value.isComplete ? (
            <Alert variant="warning">
              <Warn aria-hidden />
              <AlertDescription>{t("users.incomplete")}</AlertDescription>
            </Alert>
          ) : null}
          <DataTable
            label={t("users.tableLabel")}
            columns={columns}
            rows={state.kind === "ok" ? state.value.users : undefined}
            isPending={state.kind === "loading"}
            getRowId={(user) => String(user.id)}
            countLabel={(count, formatted) => t("users.count", { count, formatted })}
          />
        </>
      )}
      <p className="max-w-prose text-sm text-muted-foreground">{t("users.resetHint")}</p>
    </div>
  );
}
