import { useRef, type PointerEvent, type ReactNode } from "react";

interface TiltPlateProps {
  children: ReactNode;
  className?: string;
  maxDeg?: number;
}

function canTilt(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return (
    window.matchMedia("(hover: hover) and (pointer: fine)").matches &&
    window.matchMedia("(prefers-reduced-motion: no-preference)").matches
  );
}

/**
 * Subtle 3D perspective tilt strictly for fine desktop pointers when reduced
 * motion is not requested. Manipulates the DOM transform directly to avoid
 * React re-renders and never intercepts clicks on inner links or buttons.
 */
export function TiltPlate({
  children,
  className = "",
  maxDeg = 2.6,
}: TiltPlateProps) {
  const plateRef = useRef<HTMLDivElement>(null);

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!canTilt()) return;
    const node = plateRef.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const px = (event.clientX - rect.left) / rect.width - 0.5;
    const py = (event.clientY - rect.top) / rect.height - 0.5;
    const rotateY = px * maxDeg * 2;
    const rotateX = -py * maxDeg * 2;

    node.style.transition = "transform 120ms cubic-bezier(0.22, 1, 0.36, 1)";
    node.style.transform = `perspective(1200px) rotateX(${rotateX.toFixed(2)}deg) rotateY(${rotateY.toFixed(2)}deg)`;
  };

  const handlePointerLeave = () => {
    const node = plateRef.current;
    if (!node) return;
    node.style.transition = "transform 420ms cubic-bezier(0.16, 1, 0.3, 1)";
    node.style.transform = "perspective(1200px) rotateX(0deg) rotateY(0deg)";
  };

  return (
    <div
      ref={plateRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className={`h-full will-change-transform motion-reduce:transform-none ${className}`}
    >
      {children}
    </div>
  );
}

