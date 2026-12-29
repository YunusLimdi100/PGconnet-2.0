import { useEffect, useLayoutEffect, type DependencyList, type RefObject } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

/** Shared editorial easing curves aligned with `src/index.css`. */
export const EDITORIAL_EASE = [0.22, 1, 0.36, 1] as const;
export const SPRING_EASE = [0.16, 1, 0.3, 1] as const;
export const EXIT_EASE = [0.4, 0, 1, 1] as const;

/** Shared `gsap.matchMedia()` conditions for responsive & reduced-motion gates. */
export const MOTION_MEDIA = {
  anyMotion: "(prefers-reduced-motion: no-preference)",
  desktopMotion: "(min-width: 1024px) and (prefers-reduced-motion: no-preference)",
  mobileMotion: "(max-width: 1023px) and (prefers-reduced-motion: no-preference)",
  reduced: "(prefers-reduced-motion: reduce)",
} as const;

let scrollTriggerRegistered = false;

/**
 * Registers GSAP ScrollTrigger exactly once in browser environments.
 * Safe to import from SSR/test environments.
 */
export function ensureScrollTrigger(): boolean {
  if (typeof window === "undefined") return false;
  if (!scrollTriggerRegistered) {
    gsap.registerPlugin(ScrollTrigger);
    scrollTriggerRegistered = true;
  }
  return true;
}

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

/**
 * Scoped GSAP context hook with automatic revert cleanup on unmount and
 * React 19 StrictMode double-invocation safety.
 */
export function useGsapContext(
  scopeRef: RefObject<HTMLElement | null>,
  setup: (instance: typeof gsap, scrollTrigger: typeof ScrollTrigger) => void,
  deps: DependencyList = []
): void {
  useIsomorphicLayoutEffect(() => {
    if (!ensureScrollTrigger()) return;
    const scope = scopeRef.current;
    if (!scope) return;

    const ctx = gsap.context(() => {
      setup(gsap, ScrollTrigger);
    }, scope);

    return () => {
      ctx.revert();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/**
 * Responsive and reduced-motion-safe wrapper around `gsap.matchMedia()`.
 * Automatically reverts all matched timelines on breakpoint change or unmount.
 */
export function useGsapMatchMedia(
  scopeRef: RefObject<HTMLElement | null>,
  setup: (
    mm: gsap.MatchMedia,
    instance: typeof gsap,
    scrollTrigger: typeof ScrollTrigger
  ) => void,
  deps: DependencyList = []
): void {
  useIsomorphicLayoutEffect(() => {
    if (!ensureScrollTrigger()) return;
    const scope = scopeRef.current;
    if (!scope) return;

    const mm = gsap.matchMedia(scope);
    setup(mm, gsap, ScrollTrigger);

    return () => {
      mm.revert();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export { gsap, ScrollTrigger };

