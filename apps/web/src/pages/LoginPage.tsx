import { useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, Lock } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import type { UserRole } from "../api/authApi";
import { ApiError } from "../api/client";
import { useAuth } from "../context/AuthContext";

function defaultDestinationForRole(role: UserRole): string {
  switch (role) {
    case "contractor":
      return "/provider";
    case "admin":
      return "/admin";
    default:
      return "/account";
  }
}

function resolvePostLoginPath(role: UserRole, fromPath?: string): string {
  if (
    !fromPath ||
    fromPath === "/login" ||
    fromPath === "/register"
  ) {
    return defaultDestinationForRole(role);
  }
  // Never send Property Providers or Admins into student-only `/account` routes.
  if (role === "contractor") {
    return fromPath.startsWith("/provider") ? fromPath : "/provider";
  }
  if (role === "admin") {
    return fromPath.startsWith("/admin") ? fromPath : "/admin";
  }
  if (
    fromPath.startsWith("/provider") ||
    fromPath.startsWith("/contractor") ||
    fromPath.startsWith("/admin")
  ) {
    return "/account";
  }
  return fromPath;
}

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const fromPath = (location.state as { from?: { pathname?: string } } | null)
    ?.from?.pathname;

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setError(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError("Enter both your email address and password.");
      return;
    }

    setSubmitting(true);
    try {
      const user = await login({ email: trimmedEmail, password });
      const target = resolvePostLoginPath(user.role, fromPath);
      navigate(target, { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError("Unable to sign in right now. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="mx-auto max-w-[1120px] px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
      <div className="grid grid-cols-1 items-start gap-12 lg:grid-cols-12">
        <div className="lg:col-span-6 lg:pt-8">
          <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-ink-muted">
            PGConnect Account
          </p>
          <h1 className="mt-4 font-serif text-[44px] leading-[1.06] font-normal tracking-[-0.025em] text-ink sm:text-[54px]">
            Sign in to your
            <br />
            workspace.
          </h1>
          <p className="mt-5 max-w-[440px] text-[15px] leading-[1.65] text-ink-secondary">
            Both Students and Property Providers sign in here using the same
            secure login. Students manage shortlisted rooms and inquiries;
            Property Providers publish listings and respond directly to student
            inquiries from the Provider Workspace.
          </p>
          <div className="mt-8 border-t border-line pt-6 text-[13px] leading-[1.6] text-ink-muted">
            <p className="inline-flex items-center gap-2 font-medium text-ink-secondary">
              <Lock size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>Short-lived session tokens stay in memory only.</span>
            </p>
            <p className="mt-2">
              Internal administrator accounts are provisioned separately and do
              not use public registration.
            </p>
          </div>
        </div>

        <div className="lg:col-span-6">
          <form
            onSubmit={handleSubmit}
            noValidate
            className="rounded-[12px] border border-line bg-card p-6 sm:p-8"
          >
            <h2 className="font-serif text-[26px] leading-[1.2] tracking-[-0.02em] text-ink">
              Sign in
            </h2>
            <p className="mt-1 text-[14px] text-ink-secondary">
              For Students and Property Providers.
            </p>

            {error && (
              <div
                role="alert"
                className="mt-5 rounded-[8px] border border-danger/30 bg-danger/5 px-4 py-3 text-[13px] leading-[1.5] text-danger-text"
              >
                {error}
              </div>
            )}

            <div className="mt-6 space-y-4">
              <div>
                <label
                  htmlFor="login-email"
                  className="block font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted"
                >
                  Email
                </label>
                <input
                  id="login-email"
                  type="email"
                  name="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="mt-1.5 h-11 w-full rounded-[8px] border border-line bg-raised px-3.5 text-[15px] text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="block font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted"
                >
                  Password
                </label>
                <div className="relative mt-1.5">
                  <input
                    id="login-password"
                    type={showPassword ? "text" : "password"}
                    name="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="h-11 w-full rounded-[8px] border border-line bg-raised pr-11 pl-3.5 text-[15px] text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute top-1/2 right-2.5 inline-flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-[6px] text-ink-muted transition-colors hover:bg-card hover:text-ink"
                  >
                    {showPassword ? (
                      <EyeOff size={16} strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <Eye size={16} strokeWidth={1.75} aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="mt-6 inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-[8px] bg-accent px-5 text-[14px] font-medium text-card transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              <span>{submitting ? "Signing in..." : "Sign in"}</span>
              {!submitting && (
                <ArrowRight size={15} strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>

            <p className="mt-5 border-t border-line pt-4 text-center text-[13px] text-ink-secondary">
              New to PGConnect?{" "}
              <Link
                to="/register"
                className="font-medium text-accent hover:text-accent-hover hover:underline"
              >
                Create an account
              </Link>
            </p>
          </form>
        </div>
      </div>
    </section>
  );
}
