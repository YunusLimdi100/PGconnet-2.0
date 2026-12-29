import { useRef } from "react";
import { MOTION_MEDIA, useGsapMatchMedia } from "./motion/gsapSetup";

const STEPS = [
  {
    index: "01",
    title: "Narrow by neighborhood and budget",
    body: "Filter residences around your campus or office using monthly rent, sharing type, dietary policy, and gender preference.",
  },
  {
    index: "02",
    title: "Read the complete move-in ledger",
    body: "Every listing separates monthly rent, maintenance charges, refundable deposit, and minimum stay so total cost is clear before a visit.",
  },
  {
    index: "03",
    title: "Shortlist and compare side by side",
    body: "Save realistic options while you weigh commute distance, meal availability, and house rules, then proceed when you are ready.",
  },
];

/**
 * Full-bleed Cobalt (#1848d8) process chapter.
 * - Desktop (>=1024px, motion enabled): pinned horizontal storytelling sequence
 *   scrubbed via GSAP ScrollTrigger with a crisp progress bar.
 * - Tablet, mobile, and reduced-motion: clean vertically stacked chapters with
 *   zero scroll hijacking.
 */
export function HowItWorksSection() {
  const sectionRef = useRef<HTMLElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);

  useGsapMatchMedia(sectionRef, (mm, gsap) => {
    mm.add(MOTION_MEDIA.desktopMotion, () => {
      const track = trackRef.current;
      const section = sectionRef.current;
      if (!track || !section) return;

      const getTravelDistance = () =>
        Math.max(0, track.scrollWidth - section.clientWidth);

      const tl = gsap.timeline({
        scrollTrigger: {
          trigger: section,
          start: "top top",
          end: () => `+=${Math.max(getTravelDistance(), 900)}`,
          pin: true,
          scrub: 0.7,
          anticipatePin: 1,
          invalidateOnRefresh: true,
        },
      });

      tl.to(track, {
        x: () => -getTravelDistance(),
        ease: "none",
      });

      if (progressRef.current) {
        tl.to(
          progressRef.current,
          {
            scaleX: 1,
            ease: "none",
          },
          0
        );
      }
    });

    mm.add(MOTION_MEDIA.mobileMotion, () => {
      gsap.from(".process-step-card", {
        opacity: 0,
        y: 24,
        stagger: 0.12,
        duration: 0.6,
        ease: "power3.out",
        scrollTrigger: {
          trigger: sectionRef.current,
          start: "top 80%",
          once: true,
        },
      });
    });
  }, []);

  return (
    <section
      ref={sectionRef}
      id="how-it-works"
      aria-labelledby="how-it-works-heading"
      className="relative overflow-hidden bg-accent py-20 text-card lg:flex lg:min-h-[100svh] lg:flex-col lg:justify-between lg:py-16"
    >
      {/* Top editorial header */}
      <div className="mx-auto w-full max-w-[1440px] px-4 sm:px-6 lg:px-10 xl:px-14">
        <div className="flex flex-col gap-4 border-b border-white/20 pb-8 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="font-mono text-[12px] tracking-[0.08em] text-white/75 uppercase tabular-nums">
              04 — How it works
            </p>
            <h2
              id="how-it-works-heading"
              className="mt-3 font-serif text-[clamp(2.25rem,4.6vw,3.75rem)] leading-[1.04] font-normal tracking-[-0.03em] text-card"
            >
              Three quiet steps to your stay
            </h2>
          </div>
          <p className="max-w-[26rem] text-[15px] leading-[22px] text-white/80">
            Built for students relocating to a new city and professionals
            looking for a quiet, predictable stay.
          </p>
        </div>
      </div>

      {/* Horizontal pinned track on desktop / vertical stack on mobile */}
      <div
        ref={trackRef}
        className="mt-12 grid grid-cols-1 gap-8 px-4 sm:px-6 lg:mt-0 lg:flex lg:w-max lg:flex-nowrap lg:gap-0 lg:px-0"
      >
        {STEPS.map((step, idx) => (
          <article
            key={step.index}
            className={`process-step-card border-t border-white/25 pt-6 lg:flex lg:w-[78vw] lg:max-w-[960px] lg:shrink-0 lg:flex-col lg:justify-center lg:border-t-0 lg:border-r lg:border-white/20 lg:px-14 lg:py-10 ${
              idx === 0 ? "xl:pl-20" : ""
            } ${idx === STEPS.length - 1 ? "lg:border-r-0 lg:pr-24" : ""}`}
          >
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-end">
              <div className="lg:col-span-5">
                <span className="block font-serif text-[clamp(4.5rem,11vw,9.5rem)] leading-[0.86] font-normal tracking-[-0.04em] text-white/25 tabular-nums select-none">
                  {step.index}
                </span>
              </div>
              <div className="lg:col-span-7">
                <h3 className="font-serif text-[clamp(1.75rem,3vw,2.75rem)] leading-[1.08] font-normal tracking-[-0.025em] text-card">
                  {step.title}
                </h3>
                <p className="mt-4 max-w-[30rem] text-[15px] leading-[24px] text-white/85 sm:text-[16px]">
                  {step.body}
                </p>
              </div>
            </div>
          </article>
        ))}
      </div>

      {/* Desktop scroll progress bar */}
      <div className="mx-auto hidden w-full max-w-[1440px] px-10 lg:block xl:px-14">
        <div className="flex items-center justify-between font-mono text-[11px] tracking-[0.08em] text-white/70 uppercase tabular-nums">
          <span>Scroll to step through</span>
          <span>01 — 03</span>
        </div>
        <div className="mt-3 h-[2px] w-full bg-white/20">
          <div
            ref={progressRef}
            className="h-full origin-left scale-x-0 bg-card"
          />
        </div>
      </div>
    </section>
  );
}
