import { type SubmitEvent, useId, useRef, useState } from "react";
import { PageHeader } from "@/components/erp/page-header";
import { LoadingFallback } from "@/components/erp/page-state";
import { PhotoInput } from "@/components/erp/photo-input";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { usePhotoChoice } from "@/hooks/use-photo-choice";
import { encodeChosenPhoto } from "@/lib/photo-choice";
import { blobToDataUrl } from "@/lib/photo-frame";
import { MAX_PROFILE_NAME_CHARS, type Profile, profileErrorOf } from "@/core/profile-api";
import type { ErrorText } from "@/core/text";
import { type Message, useWords } from "@/core/words";
import { removeProfilePhoto, saveProfileName, saveProfilePhoto } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { usePageHeading } from "@/app/page-heading";
import { useProfile } from "@/app/profile";
import { useSignedInUser } from "@/app/session";
import { TextField } from "@/app/TextField";

// One save at a time of a card, with what it said
function useSave(onSaved: (profile: Profile) => void) {
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<ErrorText | null>(null);
  const [said, setSaid] = useState<Message | null>(null);
  const run = async (work: () => Promise<Profile>, done: Message): Promise<boolean> => {
    if (isPending) return false;
    setIsPending(true);
    setError(null);
    setSaid(null);
    try {
      onSaved(await work());
      setSaid(() => done);
      return true;
    } catch (caught) {
      setError(profileErrorOf(caught));
      return false;
    } finally {
      setIsPending(false);
    }
  };
  return { isPending, error, said, run, unsay: () => setSaid(null) };
}

interface ProfileCardProps {
  profile: Profile;
  onSaved: (profile: Profile) => void;
}

function NameCard({ profile, onSaved }: ProfileCardProps) {
  const words = useWords();
  const { t } = words;
  const id = useId();
  const [name, setName] = useState(profile.name ?? "");
  const { isPending, error, said, run, unsay } = useSave(onSaved);
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(async () => {
      const saved = await saveProfileName(name);
      // As the server tidied it, unless the person has typed on meanwhile
      setName((now) => (now === name ? saved.name ?? "" : now));
      return saved;
    }, (shown) => shown.t("account.nameSaved"));
  };
  return (
    <Card>
      <CardHeader><CardTitle><h2>{t("account.nameTitle")}</h2></CardTitle></CardHeader>
      <CardContent>
        <form className="space-y-4" noValidate onSubmit={submit}>
          <TextField id={id} label={t("account.name")} hint={t("account.nameHint")} value={name} maxLength={MAX_PROFILE_NAME_CHARS}
            autoComplete="name" onChange={(value) => {
              setName(value);
              unsay();
            }} />
          {error ? <ErrorNote error={error} /> : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={isPending} focusableWhenDisabled>{t(isPending ? "account.saving" : "account.save")}</Button>
            <span role="status" className="text-sm text-muted-foreground">{said?.(words) ?? ""}</span>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function PhotoCard({ profile, onSaved }: ProfileCardProps) {
  const words = useWords();
  const { t } = words;
  const photos = usePhotoChoice({ max: 1 });
  const { isPending, error, said, run } = useSave(onSaved);
  const [chosen] = photos.value.photos;
  const title = useRef<HTMLHeadingElement>(null);

  const save = async () => {
    if (!chosen) return;
    const isSaved = await run(async () => saveProfilePhoto(await blobToDataUrl(await encodeChosenPhoto(chosen))),
      (shown) => shown.t("account.photoSaved"));
    if (isSaved) photos.clear();
  };
  // Its button goes with the photo
  const remove = async () => {
    if (await run(removeProfilePhoto, (shown) => shown.t("account.photoRemoved"))) title.current?.focus();
  };
  return (
    <Card>
      <CardHeader><CardTitle><h2 ref={title} tabIndex={-1} className="outline-none">{t("account.photoTitle")}</h2></CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {profile.photoUrl
          ? <img src={profile.photoUrl} alt={t("account.photoAlt")} width={128} height={128} className="size-32 rounded-lg border object-cover" />
          : <p className="text-muted-foreground">{t("account.noPhoto")}</p>}
        <PhotoInput photos={photos} label={t(profile.photoUrl ? "account.newPhoto" : "account.photo")} hint={t("account.photoHint")} disabled={isPending} />
        {error ? <ErrorNote error={error} /> : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={isPending || !chosen} focusableWhenDisabled onClick={() => void save()}>
            {t(isPending ? "account.saving" : "account.savePhoto")}
          </Button>
          {profile.photoUrl ? (
            <Button variant="outline" disabled={isPending} focusableWhenDisabled onClick={() => void remove()}>
              {t("account.removePhoto")}
            </Button>
          ) : null}
          <span role="status" className="text-sm text-muted-foreground">{said?.(words) ?? ""}</span>
        </div>
      </CardContent>
    </Card>
  );
}

// «Мій акаунт» (owner's decision 2026-12-31): the name and the photo that go into the documents, each user's own
export function AccountPage() {
  const { t } = useWords();
  const { login } = useSignedInUser();
  const { state, reload, replace } = useProfile();
  const heading = usePageHeading(state.kind !== "loading");
  return (
    <div className="space-y-6">
      <PageHeader title={t("account.title")} headingRef={heading} description={t("account.intro", { login })} />
      {state.kind === "loading" ? <LoadingFallback className="py-12" /> : null}
      {state.kind === "error" ? (
        <ErrorNote error={profileErrorOf(state.error)}>
          <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
        </ErrorNote>
      ) : null}
      {state.kind === "ok" ? (
        <div className="max-w-3xl space-y-6">
          <NameCard profile={state.value} onSaved={replace} />
          <PhotoCard profile={state.value} onSaved={replace} />
        </div>
      ) : null}
    </div>
  );
}
