interface BrandSymbolProps {
  size?: number;
  variant?: "default" | "white";
  className?: string;
}

/**
 * PGConnect symbol-only mark ("Connected Portal P"):
 * - Architectural pillar + rounded arch forming "P" (PG accommodation)
 * - Open lower return evoking "C" / doorway connectivity
 * - Centered living node representing the student / room inside
 */
export function BrandSymbol({
  size = 28,
  variant = "default",
  className = "",
}: BrandSymbolProps) {
  const stroke = variant === "white" ? "#ffffff" : "#1848d8";
  const nodeFill = variant === "white" ? "#ffffff" : "#172033";

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <path
        d="M8.5 25.75V6.25h8.25a6.75 6.75 0 0 1 0 13.5"
        stroke={stroke}
        strokeWidth="4.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="16.75" cy="13" r="2.55" fill={nodeFill} />
    </svg>
  );
}

interface BrandLogoProps {
  size?: "sm" | "md";
  className?: string;
}

/**
 * Primary horizontal PGConnect lockup (symbol + Instrument Sans wordmark).
 */
export function BrandLogo({ size = "md", className = "" }: BrandLogoProps) {
  const symbolSize = size === "sm" ? 26 : 30;
  const wordmarkClass =
    size === "sm"
      ? "text-[16px] leading-none font-semibold tracking-[-0.02em] text-ink"
      : "text-[18px] leading-none font-semibold tracking-[-0.025em] text-ink";

  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <BrandSymbol size={symbolSize} />
      <span className={wordmarkClass}>PGConnect</span>
    </span>
  );
}

// Backward-compatible export for any existing BrandMark imports.
export function BrandMark() {
  return <BrandSymbol size={28} />;
}
