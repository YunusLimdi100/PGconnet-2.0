import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUpRight, Menu, X } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { lockBodyScroll } from "../hooks/useDialogA11y";
import { BrandLogo, BrandSymbol } from "./BrandMark";

interface NavbarProps {
  shortlistCount: number;
  onOpenShortlist: () => void;
}

const EASE_SPRING = [0.16, 1, 0.3, 1] as const;
const EASE_EXIT = [0.4, 0, 1, 1] as const;

const mobileItemVariants = {
  hidden: { opacity: 0, y: 22 },
  visible: (index: number) => ({
    opacity: 1,
    y: 0,
    transition: {
      delay: 0.08 + index * 0.055,
      duration: 0.42,
      ease: EASE_SPRING,
    },
  }),
  exit: (index: number) => ({
    opacity: 0,
    y: 12,
    transition: {
      delay: index * 0.02,
      duration: 0.16,
      ease: EASE_EXIT,
    },
  }),
};

export function Navbar({ shortlistCount, onOpenShortlist }: NavbarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const toggleBtnRef = useRef<HTMLButtonElement>(null);
  const closeOverlayBtnRef = useRef<HTMLButtonElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const { user, isAuthenticated, logout } = useAuth();

  const isProvider = isAuthenticated && user?.role === "contractor";
  const workspacePath =
    user?.role === "contractor"
      ? "/provider"
      : user?.role === "admin"
        ? "/admin"
        : "/account";
  const workspaceLabel = isProvider ? "Provider Workspace" : user?.full_name ?? "Workspace";

  const handleSignOut = async () => {
    closeMenu();
    await logout();
    navigate("/login", { replace: true });
  };

  const isLanding = location.pathname === "/";
  const isListingsActive =
    location.pathname === "/browse" || location.pathname.startsWith("/pg/");

  // Track scroll position for transparent -> frosted surface morph.
  useEffect(() => {
    const updateScroll = () => {
      setIsScrolled(window.scrollY > 24);
    };
    updateScroll();
    window.addEventListener("scroll", updateScroll, { passive: true });
    return () => window.removeEventListener("scroll", updateScroll);
  }, []);

  // Close mobile menu when route or query changes.
  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname, location.search]);

  // Escape, outside-click, resize, and scroll-lock lifecycle for mobile menu.
  useEffect(() => {
    if (!menuOpen) return;

    const releaseScroll = lockBodyScroll();
    const focusTimer = window.requestAnimationFrame(() => {
      closeOverlayBtnRef.current?.focus();
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMenuOpen(false);
        toggleBtnRef.current?.focus();
      }
    };

    const desktopMedia = window.matchMedia("(min-width: 768px)");
    const handleBreakpointChange = (event: MediaQueryListEvent) => {
      if (event.matches) setMenuOpen(false);
    };

    document.addEventListener("keydown", handleKeyDown);
    desktopMedia.addEventListener("change", handleBreakpointChange);

    return () => {
      window.cancelAnimationFrame(focusTimer);
      releaseScroll();
      document.removeEventListener("keydown", handleKeyDown);
      desktopMedia.removeEventListener("change", handleBreakpointChange);
    };
  }, [menuOpen]);

  const closeMenu = () => setMenuOpen(false);

  const countBadgeClass =
    shortlistCount > 0
      ? "inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 font-mono text-[11px] leading-none font-medium text-card tabular-nums"
      : "inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-raised px-1.5 font-mono text-[11px] leading-none text-ink-muted tabular-nums";

  const showFrosted = !isLanding || isScrolled;

  return (
    <>
      <header
        ref={headerRef}
        className={`sticky top-0 z-30 border-b transition-[background-color,border-color,box-shadow,backdrop-filter] duration-300 ease-[var(--ease-editorial)] ${showFrosted
            ? "border-line bg-canvas/85 shadow-[0_10px_30px_-20px_rgba(23,32,51,0.22)] backdrop-blur-md"
            : "border-transparent bg-transparent"
          }`}
      >
        <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link
            to="/"
            onClick={closeMenu}
            aria-label="PGConnect home"
            className="inline-flex items-center transition-opacity duration-150 hover:opacity-80"
          >
            <BrandLogo size="md" />
          </Link>

          {/* Desktop navigation */}
          <nav
            aria-label="Primary"
            className="hidden items-center gap-7 md:flex"
          >
            <Link
              to="/browse"
              className={`relative inline-flex h-16 items-center text-[14px] leading-[20px] transition-colors duration-150 ${isListingsActive
                  ? "font-medium text-ink"
                  : "font-normal text-ink-secondary hover:text-ink"
                }`}
            >
              <span>Listings</span>
              {isListingsActive && (
                <motion.span
                  layoutId="nav-active-indicator"
                  transition={{ duration: 0.32, ease: EASE_SPRING }}
                  aria-hidden="true"
                  className="absolute right-0 bottom-0 left-0 h-[2px] bg-accent"
                />
              )}
            </Link>

            {!isProvider && (
              <a
                href="/#how-it-works"
                className="inline-flex h-16 items-center text-[14px] leading-[20px] font-normal text-ink-secondary transition-colors duration-150 hover:text-ink"
              >
                How it works
              </a>
            )}

            {isProvider ? (
              <Link
                to="/provider"
                className="inline-flex h-16 items-center text-[14px] leading-[20px] font-normal text-ink-secondary transition-colors duration-150 hover:text-ink"
              >
                Provider Workspace
              </Link>
            ) : (
              <button
                type="button"
                onClick={onOpenShortlist}
                className="inline-flex cursor-pointer items-center gap-2 text-[14px] leading-[20px] font-normal text-ink-secondary transition-colors duration-150 hover:text-ink active:scale-[0.97]"
              >
                <span>Shortlist</span>
                <span className={countBadgeClass}>{shortlistCount}</span>
              </button>
            )}
          </nav>

          <div className="hidden items-center gap-4 md:flex">
            {isAuthenticated && user ? (
              <div className="flex items-center gap-3">
                {!isProvider && (
                  <Link
                    to={workspacePath}
                    className="text-[13px] font-medium text-ink-secondary transition-colors hover:text-ink"
                  >
                    {workspaceLabel}
                  </Link>
                )}
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="inline-flex h-9 cursor-pointer items-center justify-center rounded-[8px] border border-line bg-card px-3.5 text-[13px] font-medium text-ink-secondary transition-colors hover:bg-raised hover:text-ink"
                >
                  Sign out
                </button>
              </div>
            ) : (
              <Link
                to="/login"
                className="text-[13px] font-medium text-ink-secondary transition-colors hover:text-ink"
              >
                Sign in
              </Link>
            )}
            {isProvider ? (
              <Link
                to="/provider/listings/new"
                className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-[8px] bg-ink px-4 text-[13px] font-medium text-card transition-[background-color,transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:bg-accent hover:shadow-[0_8px_18px_-6px_rgba(24,72,216,0.45)] active:translate-y-0 active:scale-[0.97] motion-reduce:transform-none motion-reduce:transition-none"
              >
                <span>Add listing</span>
                <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden="true" />
              </Link>
            ) : (
              <Link
                to="/browse"
                className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-[8px] bg-ink px-4 text-[13px] font-medium text-card transition-[background-color,transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:bg-accent hover:shadow-[0_8px_18px_-6px_rgba(24,72,216,0.45)] active:translate-y-0 active:scale-[0.97] motion-reduce:transform-none motion-reduce:transition-none"
              >
                <span>Find a room</span>
                <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden="true" />
              </Link>
            )}
          </div>

          {/* Mobile controls */}
          <div className="flex items-center gap-2 md:hidden">
            {isProvider ? (
              <Link
                to="/provider"
                onClick={closeMenu}
                className="inline-flex min-h-[40px] items-center rounded-[8px] border border-line bg-card/75 px-3 text-[13px] font-medium text-ink transition-colors duration-150 hover:bg-raised"
              >
                Workspace
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => {
                  closeMenu();
                  onOpenShortlist();
                }}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[8px] border border-line bg-card/75 px-3 text-[13px] text-ink-secondary transition-colors duration-150 hover:bg-raised hover:text-ink active:scale-[0.97]"
              >
                <span>Shortlist</span>
                <span className={countBadgeClass}>{shortlistCount}</span>
              </button>
            )}
            <button
              ref={toggleBtnRef}
              type="button"
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              aria-expanded={menuOpen}
              aria-controls="mobile-nav-overlay"
              onClick={() => setMenuOpen((prev) => !prev)}
              className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[8px] border border-line bg-card/75 text-ink transition-colors duration-150 hover:bg-raised active:scale-95"
            >
              {menuOpen ? (
                <X size={18} strokeWidth={1.5} />
              ) : (
                <Menu size={18} strokeWidth={1.5} />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Full-height Architectural Monograph Mobile Menu Overlay */}
      <AnimatePresence>
        {menuOpen && (
          <div
            className="fixed inset-0 z-50 md:hidden"
            role="dialog"
            aria-modal="true"
            aria-label="Mobile navigation"
          >
            {/* Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: { duration: 0.24 } }}
              exit={{
                opacity: 0,
                pointerEvents: "none",
                transition: { duration: 0.2, ease: EASE_EXIT },
              }}
              onClick={closeMenu}
              aria-hidden="true"
              className="fixed inset-0 bg-ink/45 backdrop-blur-[4px]"
            />

            {/* Full-height deep navy sheet */}
            <motion.div
              id="mobile-nav-overlay"
              initial={{ x: "100%" }}
              animate={{
                x: 0,
                transition: { duration: 0.34, ease: EASE_SPRING },
              }}
              exit={{
                x: "100%",
                pointerEvents: "none",
                transition: { duration: 0.24, ease: EASE_EXIT },
              }}
              className="relative z-10 ml-auto flex h-full w-full max-w-[420px] flex-col bg-ink text-card shadow-[0_24px_60px_rgba(0,0,0,0.35)]"
            >
              {/* Overlay header */}
              <div className="flex h-16 shrink-0 items-center justify-between border-b border-white/10 px-6">
                <Link
                  to="/"
                  onClick={closeMenu}
                  aria-label="PGConnect home"
                  className="inline-flex items-center gap-2 text-card"
                >
                  <BrandSymbol variant="white" size={28} />
                  <span className="text-[18px] leading-none font-semibold tracking-[-0.025em]">
                    PGConnect
                  </span>
                </Link>
                <button
                  ref={closeOverlayBtnRef}
                  type="button"
                  onClick={closeMenu}
                  aria-label="Close menu"
                  className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[8px] border border-white/15 text-card transition-colors hover:bg-white/10 active:scale-95"
                >
                  <X size={18} strokeWidth={1.5} />
                </button>
              </div>

              {/* Oversized serif navigation links */}
              <nav
                aria-label="Mobile"
                className="flex flex-1 flex-col justify-center px-6 py-8"
              >
                <motion.div
                  custom={0}
                  variants={mobileItemVariants}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  className="border-b border-white/10 py-4"
                >
                  <Link
                    to="/browse"
                    onClick={closeMenu}
                    className="group flex items-baseline justify-between gap-4"
                  >
                    <span className="font-serif text-[38px] leading-[1.1] font-normal tracking-[-0.025em] text-card transition-colors group-hover:text-raised sm:text-[42px]">
                      Listings
                    </span>
                    <span className="font-mono text-[12px] text-white/65 tabular-nums">
                      01
                    </span>
                  </Link>
                </motion.div>

                <motion.div
                  custom={1}
                  variants={mobileItemVariants}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  className="border-b border-white/10 py-4"
                >
                  <a
                    href="/#how-it-works"
                    onClick={closeMenu}
                    className="group flex items-baseline justify-between gap-4"
                  >
                    <span className="font-serif text-[38px] leading-[1.1] font-normal tracking-[-0.025em] text-card transition-colors group-hover:text-raised sm:text-[42px]">
                      How it works
                    </span>
                    <span className="font-mono text-[12px] text-white/65 tabular-nums">
                      02
                    </span>
                  </a>
                </motion.div>

                {!isProvider && (
                  <motion.div
                    custom={2}
                    variants={mobileItemVariants}
                    initial="hidden"
                    animate="visible"
                    exit="exit"
                    className="border-b border-white/10 py-4"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        closeMenu();
                        onOpenShortlist();
                      }}
                      className="group flex w-full cursor-pointer items-baseline justify-between gap-4 text-left"
                    >
                      <span className="inline-flex items-center gap-3 font-serif text-[38px] leading-[1.1] font-normal tracking-[-0.025em] text-card transition-colors group-hover:text-raised sm:text-[42px]">
                        <span>Shortlist</span>
                        <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-accent px-2 font-mono text-[12px] leading-none font-medium text-card tabular-nums">
                          {shortlistCount}
                        </span>
                      </span>
                      <span className="font-mono text-[12px] text-white/65 tabular-nums">
                        03
                      </span>
                    </button>
                  </motion.div>
                )}
              </nav>

              {/* Overlay footer CTA */}
              <motion.div
                custom={3}
                variants={mobileItemVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                className="shrink-0 space-y-3 border-t border-white/10 px-6 py-6"
              >
                {isAuthenticated && user ? (
                  <div className="flex gap-2">
                    <Link
                      to={workspacePath}
                      onClick={closeMenu}
                      className="flex h-11 flex-1 items-center justify-center rounded-[8px] border border-white/20 text-[14px] font-medium text-card transition-colors hover:bg-white/10"
                    >
                      {isProvider ? "Provider Workspace" : "Workspace"}
                    </Link>
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="flex h-11 flex-1 cursor-pointer items-center justify-center rounded-[8px] border border-white/20 text-[14px] font-medium text-card transition-colors hover:bg-white/10"
                    >
                      Sign out
                    </button>
                  </div>
                ) : (
                  <Link
                    to="/login"
                    onClick={closeMenu}
                    className="flex h-11 w-full items-center justify-center rounded-[8px] border border-white/20 text-[14px] font-medium text-card transition-colors hover:bg-white/10"
                  >
                    Sign in
                  </Link>
                )}
                <Link
                  to={isProvider ? "/provider/listings/new" : "/browse"}
                  onClick={closeMenu}
                  className="flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-[8px] bg-accent text-[15px] font-medium text-card transition-colors hover:bg-accent-hover active:scale-[0.98]"
                >
                  <span>{isProvider ? "Add listing" : "Find a room"}</span>
                  <ArrowUpRight size={16} strokeWidth={1.75} aria-hidden="true" />
                </Link>
              </motion.div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
