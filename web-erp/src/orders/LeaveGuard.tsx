import { useEffect, useRef, useState } from "react";
import { useBlocker } from "react-router";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { hasUnsavedChanges, isPageReloading } from "@/lib/page-reload";
import { useWords } from "@/core/words";

interface LeaveGuardProps {
  // Once nothing is being sent; false: some of it failed
  settled: () => Promise<boolean>;
}

// The fields of an order save themselves, so whoever leaves it takes them for saved: another page waits for what is on
// its way, stays when that failed, and asks about what is typed and cannot be saved. Closing the tab asks too
export function LeaveGuard({ settled }: LeaveGuardProps) {
  const { t } = useWords();
  const blocker = useBlocker(({ currentLocation, nextLocation }) => currentLocation.pathname !== nextLocation.pathname && hasUnsavedChanges());
  const [isAsking, setIsAsking] = useState(false);
  // The field left by the browser's «Назад»: the person who stays is back in it
  const field = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (blocker.state !== "blocked") return;
    let isOver = false;
    const leave = async () => {
      // The browser's own «Назад» gives the field no blur, its signal to save
      const active = document.activeElement;
      field.current = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? active : null;
      field.current?.blur();
      const isSaved = await settled();
      if (isOver) return;
      if (hasUnsavedChanges()) setIsAsking(true);
      else if (isSaved) blocker.proceed();
      else {
        blocker.reset();
        field.current?.focus();
      }
    };
    void leave();
    return () => {
      isOver = true;
    };
  }, [blocker, settled]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (hasUnsavedChanges() && !isPageReloading()) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  const stay = () => {
    setIsAsking(false);
    blocker.reset?.();
  };
  return (
    <Dialog open={isAsking} onOpenChange={(isNowOpen) => { if (!isNowOpen) stay(); }}>
      <DialogContent finalFocus={() => field.current ?? true}>
        <DialogHeader>
          <DialogTitle>{t("orders.leave.title")}</DialogTitle>
          <DialogDescription>{t("orders.leave.text")}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={stay}>{t("orders.leave.stay")}</Button>
          <Button variant="destructive" onClick={() => blocker.proceed?.()}>{t("orders.leave.go")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
