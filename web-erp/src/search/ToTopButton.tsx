import { useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

function subscribeToScroll(onChange: () => void): () => void {
  window.addEventListener("scroll", onChange, { passive: true });
  window.addEventListener("resize", onChange);
  return () => {
    window.removeEventListener("scroll", onChange);
    window.removeEventListener("resize", onChange);
  };
}

const isPastFirstScreen = () => window.scrollY > window.innerHeight;

// «Нагору» at the bottom right of the window once the page is scrolled past its first screen (client's request
// 2026-12-22). Last on the page and sticky, as the kit's save bar, not fixed: the shell's main is a size container, which
// holds fixed elements in some browsers. At the end of the page it so stands under the last cards, not over them.
export function ToTopButton({ onTop }: { onTop: () => void }) {
  const { t } = useTranslation();
  const isPast = useSyncExternalStore(subscribeToScroll, isPastFirstScreen);
  // Kept while it has the focus: scrolled to the top by keys, the focus would be lost with it
  const [isFocused, setIsFocused] = useState(false);
  if (!isPast && !isFocused) return null;
  // 4 px from the edge: on a wide screen it covers a card's margin and at most 3 px of what is in it; any closer, its
  // touch area of 44 px scrolls the page sideways. On a phone 44 px itself, above the bottom menu. The arrow is a
  // character of the kit's font: the kit's icons have none that points up.
  return (
    <Button
      type="button"
      variant="secondary"
      size="icon"
      data-print="hide"
      className="sticky bottom-[calc(var(--bottom-nav-height)+--spacing(4))] z-10 -mr-3 ml-auto flex rounded-full border-border text-lg shadow-md max-md:size-11 md:-mr-5"
      aria-label={t("results.toTop")}
      title={t("results.toTop")}
      onFocus={() => setIsFocused(true)}
      onBlur={() => setIsFocused(false)}
      onClick={onTop}
    >
      <span aria-hidden>↑</span>
    </Button>
  );
}
