import type { ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";

const PAGE_ENTER_EASE = [0.16, 1, 0.3, 1] as const;
const PAGE_EXIT_EASE = [0.4, 0, 1, 1] as const;

interface PageTransitionProps {
  /** Key identifying the active route (typically `location.pathname`). */
  routeKey: string;
  children: ReactNode;
  onExitComplete?: () => void;
}

/**
 * Smooth editorial route transition using Motion `AnimatePresence mode="wait"`.
 * Keyed by pathname so URL filter/sort/page changes on `/browse` never trigger
 * a full-page unmount or flash. Respects `<MotionConfig reducedMotion="user">`.
 */
export function PageTransition({
  routeKey,
  children,
  onExitComplete,
}: PageTransitionProps) {
  return (
    <AnimatePresence
      mode="wait"
      initial={false}
      onExitComplete={onExitComplete}
    >
      <motion.div
        key={routeKey}
        initial={{ opacity: 0, y: 12 }}
        animate={{
          opacity: 1,
          y: 0,
          transition: { duration: 0.28, ease: PAGE_ENTER_EASE },
        }}
        exit={{
          opacity: 0,
          y: -8,
          transition: { duration: 0.16, ease: PAGE_EXIT_EASE },
        }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

