import { useEffect, useState } from "react";

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Keeps an overlay or menu mounted briefly after `isOpen` becomes false so
 * CSS exit animations finish before unmounting. Immediately unmounts when
 * `prefers-reduced-motion: reduce` is active.
 */
export function usePresence(
  isOpen: boolean,
  exitDurationMs: number = 200
): { shouldRender: boolean; isClosing: boolean } {
  const [mounted, setMounted] = useState(isOpen);

  useEffect(() => {
    if (isOpen) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    if (prefersReducedMotion()) {
      setMounted(false);
      return;
    }

    const timer = window.setTimeout(() => {
      setMounted(false);
    }, exitDurationMs);

    return () => window.clearTimeout(timer);
  }, [isOpen, mounted, exitDurationMs]);

  return {
    shouldRender: isOpen || mounted,
    isClosing: !isOpen && mounted,
  };
}

