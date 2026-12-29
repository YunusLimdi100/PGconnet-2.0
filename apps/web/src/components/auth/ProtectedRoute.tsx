import type { ReactNode } from "react";
import { ShieldAlert } from "lucide-react";
import { Link, Navigate, useLocation } from "react-router-dom";
import type { UserRole } from "../../api/authApi";
import { useAuth } from "../../context/AuthContext";
import { RouteFallback } from "../motion/RouteFallback";

export interface ProtectedRouteProps {
  allowedRoles?: readonly UserRole[];
  redirectTo?: string;
  children: ReactNode;
}

export function ProtectedRoute({
  allowedRoles,
  redirectTo = "/login",
  children,
}: ProtectedRouteProps) {
  const { user, isAuthenticated, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <RouteFallback />;
  }

  if (!isAuthenticated || !user || user.status !== "active") {
    return <Navigate to={redirectTo} state={{ from: location }} replace />;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return (
      <section className="mx-auto max-w-[640px] px-4 py-20 sm:px-6">
        <div className="rounded-[12px] border border-line bg-card p-8 sm:p-10">
          <div className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-full bg-raised text-danger-text">
            <ShieldAlert size={20} strokeWidth={1.75} aria-hidden="true" />
          </div>
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-ink-muted">
            Access restricted
          </p>
          <h1 className="mt-2 font-serif text-[32px] leading-[1.15] tracking-[-0.02em] text-ink">
            You do not have permission to view this page.
          </h1>
          <p className="mt-3 text-[15px] leading-[1.6] text-ink-secondary">
            Your current account role does not allow access to this workspace.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              to="/"
              className="inline-flex h-10 items-center justify-center rounded-[8px] bg-accent px-5 text-[14px] font-medium text-card transition-colors hover:bg-accent-hover"
            >
              Return home
            </Link>
            <Link
              to="/browse"
              className="inline-flex h-10 items-center justify-center rounded-[8px] border border-line bg-card px-5 text-[14px] font-medium text-ink transition-colors hover:bg-raised"
            >
              Browse listings
            </Link>
          </div>
        </div>
      </section>
    );
  }

  return <>{children}</>;
}

