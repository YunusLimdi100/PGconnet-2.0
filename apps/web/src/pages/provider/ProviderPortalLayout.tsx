import type { ReactNode } from "react";
import {
  Building2,
  LayoutDashboard,
  LogOut,
  MessageSquareText,
  PlusCircle,
  UserCircle,
} from "lucide-react";
import { NavLink, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";

const PROVIDER_TABS = [
  { to: "/provider", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/provider/listings", label: "My Listings", icon: Building2, end: true },
  { to: "/provider/listings/new", label: "Add Listing", icon: PlusCircle, end: true },
  { to: "/provider/inquiries", label: "Inquiries", icon: MessageSquareText, end: false },
  { to: "/provider/profile", label: "Profile", icon: UserCircle, end: false },
] as const;

export function ProviderPortalLayout({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleSignOut = async () => {
    await logout();
    navigate("/login", { replace: true });
  };

  return (
    <div className="mx-auto max-w-[1280px] px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
      <header className="flex flex-col gap-5 border-b border-line-strong pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-ink-muted">
            Provider Workspace
            {user ? (
              <>
                {" · "}
                <span className="normal-case tracking-normal text-ink-secondary">
                  {user.email}
                </span>
              </>
            ) : null}
          </p>
          <h1 className="mt-2 font-serif text-[36px] leading-[1.08] font-normal tracking-[-0.025em] text-ink sm:text-[42px]">
            {title}
          </h1>
          {subtitle && (
            <p className="mt-2 max-w-[640px] text-[15px] leading-[1.6] text-ink-secondary">
              {subtitle}
            </p>
          )}
        </div>

        {/* Single desktop Sign out lives in the global Navbar; keep quick mobile access here. */}
        <button
          type="button"
          onClick={handleSignOut}
          className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center gap-2 self-start rounded-[8px] border border-line-strong bg-card px-4 text-[13px] font-medium text-danger-text transition-colors hover:bg-raised md:hidden"
        >
          <LogOut size={15} strokeWidth={1.75} aria-hidden="true" />
          <span>Sign out</span>
        </button>
      </header>

      <nav
        aria-label="Provider Workspace"
        className="mt-6 flex flex-wrap gap-2 border-b border-line pb-4"
      >
        {PROVIDER_TABS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              `inline-flex min-h-[44px] items-center gap-2 rounded-[8px] px-3.5 text-[13px] font-medium transition-colors sm:min-h-[36px] ${
                isActive
                  ? "bg-ink text-card"
                  : "border border-line bg-card text-ink-secondary hover:bg-raised hover:text-ink"
              }`
            }
          >
            <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>

      <div className="mt-8">{children}</div>
    </div>
  );
}

