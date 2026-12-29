import { LogOut } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

interface PortalPlaceholderPageProps {
  label: string;
  title: string;
  description: string;
}

/**
 * Minimal guarded placeholder shell for verifying Phase 7.1 role-based routing.
 * Full user, contractor, and admin dashboards are deferred to later phases.
 */
export function PortalPlaceholderPage({
  label,
  title,
  description,
}: PortalPlaceholderPageProps) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleSignOut = async () => {
    await logout();
    navigate("/login", { replace: true });
  };

  return (
    <section className="mx-auto max-w-[760px] px-4 py-16 sm:px-6">
      <div className="rounded-[12px] border border-line bg-card p-8 sm:p-10">
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-ink-muted">
          {label}
        </p>
        <h1 className="mt-2 font-serif text-[34px] leading-[1.12] tracking-[-0.02em] text-ink">
          {title}
        </h1>
        <p className="mt-3 text-[15px] leading-[1.6] text-ink-secondary">
          {description}
        </p>

        {user && (
          <dl className="mt-6 grid grid-cols-1 gap-4 border-t border-line pt-6 sm:grid-cols-3">
            <div>
              <dt className="font-mono text-[11px] uppercase tracking-[0.1em] text-ink-muted">
                Name
              </dt>
              <dd className="mt-1 text-[14px] font-medium text-ink">
                {user.full_name}
              </dd>
            </div>
            <div>
              <dt className="font-mono text-[11px] uppercase tracking-[0.1em] text-ink-muted">
                Email
              </dt>
              <dd className="mt-1 truncate font-mono text-[13px] text-ink">
                {user.email}
              </dd>
            </div>
            <div>
              <dt className="font-mono text-[11px] uppercase tracking-[0.1em] text-ink-muted">
                Role
              </dt>
              <dd className="mt-1 font-mono text-[13px] uppercase text-accent">
                {user.role}
              </dd>
            </div>
          </dl>
        )}

        <button
          type="button"
          onClick={handleSignOut}
          className="mt-8 inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-[8px] border border-line bg-card px-4 text-[14px] font-medium text-danger-text transition-colors hover:bg-raised"
        >
          <LogOut size={15} strokeWidth={1.75} aria-hidden="true" />
          <span>Sign out</span>
        </button>
      </div>
    </section>
  );
}

