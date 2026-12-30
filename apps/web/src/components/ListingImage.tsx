import { useState } from "react";

interface ListingImageProps {
  src: string | null | undefined;
  alt: string;
  className: string;
  fallbackClassName: string;
  fallbackText?: string;
  width?: number;
  height?: number;
  loading?: "lazy" | "eager";
  decoding?: "async" | "sync" | "auto";
  fetchPriority?: "high" | "low" | "auto";
}

/**
 * Renders a listing photo with a safe placeholder fallback when the URL is
 * empty or fails to load. Error state is keyed by `src` so it resets
 * automatically when the image source changes and never loops.
 */
export function ListingImage({
  src,
  alt,
  className,
  fallbackClassName,
  fallbackText = "No photo available",
  width,
  height,
  loading,
  decoding,
  fetchPriority,
}: ListingImageProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const cleanSrc = src?.trim() ?? "";

  if (!cleanSrc || failedSrc === cleanSrc) {
    return (
      <div className={fallbackClassName} role="img" aria-label={alt || fallbackText}>
        {fallbackText}
      </div>
    );
  }

  return (
    <img
      src={cleanSrc}
      alt={alt}
      width={width}
      height={height}
      loading={loading}
      decoding={decoding}
      fetchPriority={fetchPriority}
      className={className}
      onError={() => setFailedSrc(cleanSrc)}
    />
  );
}

