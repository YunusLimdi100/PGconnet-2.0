import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChevronLeft, ChevronRight, Expand, X } from "lucide-react";
import type { PgGalleryImage } from "../../data/listings";
import { useDialogA11y } from "../../hooks/useDialogA11y";
import { ListingImage } from "../ListingImage";

interface DetailGalleryProps {
  primaryImage: string;
  primaryAlt: string;
  gallery?: PgGalleryImage[];
  title: string;
}

/**
 * Editorial photo plate and immersive full-viewport deep-navy lightbox.
 * Never duplicates a single image to fabricate multi-image thumbnails.
 */
export function DetailGallery({
  primaryImage,
  primaryAlt,
  gallery,
  title,
}: DetailGalleryProps) {
  const images: PgGalleryImage[] =
    gallery && gallery.length > 0
      ? gallery
      : primaryImage
        ? [{ src: primaryImage, alt: primaryAlt }]
        : [];

  const [selectedIndex, setSelectedIndex] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const lightboxRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useDialogA11y(
    lightboxOpen,
    () => setLightboxOpen(false),
    lightboxRef,
    closeBtnRef
  );

  const safeIndex = selectedIndex < images.length ? selectedIndex : 0;
  const active = images[safeIndex];
  const hasMultiple = images.length > 1;

  const goPrev = () => {
    setSelectedIndex((prev) => (prev - 1 + images.length) % images.length);
  };

  const goNext = () => {
    setSelectedIndex((prev) => (prev + 1) % images.length);
  };

  useEffect(() => {
    if (!lightboxOpen || !hasMultiple) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setSelectedIndex((prev) => (prev - 1 + images.length) % images.length);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % images.length);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [lightboxOpen, hasMultiple, images.length]);

  if (images.length === 0) {
    return (
      <div className="border border-line bg-card p-2">
        <div className="flex aspect-[4/3] w-full items-center justify-center bg-raised text-[14px] text-ink-muted">
          No photos available for this residence
        </div>
      </div>
    );
  }

  const formatCounter = (idx: number, total: number) =>
    `${String(idx + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}`;

  return (
    <div className="space-y-4">
      <div className="border border-line-strong bg-card p-2">
        <div className="relative overflow-hidden bg-raised">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={active.src}
              initial={{ opacity: 0.25, scale: 1.02 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0.25 }}
              transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            >
              <ListingImage
                src={active.src}
                alt={active.alt}
                loading="eager"
                decoding="async"
                className="aspect-[4/3] w-full object-cover object-center lg:aspect-[16/10]"
                fallbackClassName="flex aspect-[4/3] w-full items-center justify-center text-[14px] text-ink-muted lg:aspect-[16/10]"
              />
            </motion.div>
          </AnimatePresence>

          <button
            type="button"
            onClick={() => setLightboxOpen(true)}
            aria-label={`View larger photo of ${title}`}
            className="absolute right-4 bottom-4 inline-flex h-10 cursor-pointer items-center gap-2 border border-white/25 bg-ink/80 px-3.5 font-mono text-[11px] tracking-[0.06em] text-card uppercase backdrop-blur-sm transition-[background-color,transform] duration-150 hover:bg-ink active:scale-[0.97]"
          >
            <Expand size={13} strokeWidth={1.6} aria-hidden="true" />
            <span>
              Expand{hasMultiple ? ` · ${formatCounter(safeIndex, images.length)}` : ""}
            </span>
          </button>
        </div>

        {active.caption && (
          <p className="px-2 pt-3 pb-1 text-[13px] text-ink-secondary">
            {active.caption}
          </p>
        )}
      </div>

      {/* Thumbnails render ONLY for multiple genuine photos */}
      {hasMultiple && (
        <div
          className="grid grid-cols-4 gap-3 sm:grid-cols-5"
          role="group"
          aria-label="Property photos"
        >
          {images.map((img, idx) => {
            const isActive = idx === safeIndex;
            return (
              <button
                key={`${img.src}-${idx}`}
                type="button"
                aria-pressed={isActive}
                aria-label={`Show photo ${idx + 1} of ${images.length}`}
                onClick={() => setSelectedIndex(idx)}
                className={`cursor-pointer overflow-hidden border p-1 transition-colors duration-150 ${
                  isActive
                    ? "border-accent bg-raised"
                    : "border-line bg-card hover:border-line-strong"
                }`}
              >
                <ListingImage
                  src={img.src}
                  alt={img.alt}
                  loading="lazy"
                  decoding="async"
                  className="aspect-[4/3] w-full object-cover"
                  fallbackClassName="flex aspect-[4/3] w-full items-center justify-center bg-raised text-[11px] text-ink-muted"
                  fallbackText="No photo"
                />
              </button>
            );
          })}
        </div>
      )}

      {/* Full-viewport Deep-Navy Immersive Lightbox */}
      <AnimatePresence>
        {lightboxOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: 0.24 } }}
            exit={{
              opacity: 0,
              pointerEvents: "none",
              transition: { duration: 0.18 },
            }}
            onClick={() => setLightboxOpen(false)}
            className="fixed inset-0 z-50 flex flex-col bg-ink/95 p-4 text-card backdrop-blur-md sm:p-6 lg:p-8"
          >
            <div
              ref={lightboxRef}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-label={`${title} photo preview`}
              onClick={(e) => e.stopPropagation()}
              className="mx-auto flex h-full w-full max-w-[1280px] flex-col outline-none"
            >
              {/* Top toolbar */}
              <div className="flex shrink-0 items-center justify-between gap-4 border-b border-white/15 pb-4">
                <div className="min-w-0">
                  <p className="truncate font-serif text-[20px] leading-tight text-card sm:text-[24px]">
                    {title}
                  </p>
                  {hasMultiple && (
                    <p className="mt-1 font-mono text-[12px] tracking-[0.08em] text-white/65 tabular-nums">
                      {formatCounter(safeIndex, images.length)}
                    </p>
                  )}
                </div>
                <button
                  ref={closeBtnRef}
                  type="button"
                  onClick={() => setLightboxOpen(false)}
                  aria-label="Close photo preview"
                  className="inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center border border-white/25 text-card transition-colors hover:bg-white/10 active:scale-95"
                >
                  <X size={20} strokeWidth={1.5} />
                </button>
              </div>

              {/* Main image stage */}
              <div className="relative flex min-h-0 flex-1 items-center justify-center py-4 sm:py-6">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={`lb-${active.src}`}
                    initial={{ opacity: 0, scale: 0.96 }}
                    animate={{
                      opacity: 1,
                      scale: 1,
                      transition: { duration: 0.28, ease: [0.16, 1, 0.3, 1] },
                    }}
                    exit={{
                      opacity: 0,
                      scale: 0.98,
                      transition: { duration: 0.16 },
                    }}
                    className="flex h-full w-full items-center justify-center"
                  >
                    <ListingImage
                      src={active.src}
                      alt={active.alt}
                      loading="eager"
                      decoding="async"
                      className="max-h-full max-w-full object-contain"
                      fallbackClassName="flex aspect-[4/3] w-full max-w-[640px] items-center justify-center border border-white/15 bg-white/5 text-[14px] text-white/70"
                    />
                  </motion.div>
                </AnimatePresence>

                {hasMultiple && (
                  <>
                    <button
                      type="button"
                      onClick={goPrev}
                      aria-label="Previous photo"
                      className="absolute top-1/2 left-0 inline-flex h-12 w-12 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-white/30 bg-ink/75 text-card backdrop-blur-sm transition-[background-color,transform] hover:bg-accent active:scale-90 sm:left-2"
                    >
                      <ChevronLeft size={22} strokeWidth={1.5} />
                    </button>
                    <button
                      type="button"
                      onClick={goNext}
                      aria-label="Next photo"
                      className="absolute top-1/2 right-0 inline-flex h-12 w-12 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-white/30 bg-ink/75 text-card backdrop-blur-sm transition-[background-color,transform] hover:bg-accent active:scale-90 sm:right-2"
                    >
                      <ChevronRight size={22} strokeWidth={1.5} />
                    </button>
                  </>
                )}
              </div>

              {active.caption && (
                <p className="shrink-0 border-t border-white/15 pt-3 text-center text-[13px] text-white/75">
                  {active.caption}
                </p>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
