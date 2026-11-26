import { type RefObject, useRef } from "react";
import { useLocation } from "react-router";
import { useFocusHeadingOnNavigation } from "@/hooks/use-focus-heading";

// The h1 of a shell page (PageHeader's headingRef): after a move in the menu the focus goes to it once the page is
// ready, so a screen reader says where the person is (WCAG 2.4.3)
export function usePageHeading(isReady = true): RefObject<HTMLHeadingElement | null> {
  const heading = useRef<HTMLHeadingElement>(null);
  const { pathname } = useLocation();
  useFocusHeadingOnNavigation(heading, pathname, isReady);
  return heading;
}
