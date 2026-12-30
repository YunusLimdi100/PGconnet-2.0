import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowRight, Building2, CheckCircle2, Eye, EyeOff, GraduationCap } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { useAuth } from "../context/AuthContext";
import {
  parseRegistrationAccountType,
  type RegistrationAccountType,
} from "../utils/providerState";

type AccountType = RegistrationAccountType;

const ACCOUNT_TYPES: readonly AccountType[] = ["student", "provider"];

function validateClientPassword(password: string, email: string): string | null {
  if (password.length < 8) {
    return "Password must be at least 8 characters long.";
  }
  if (password.length > 128) {
    return "Password must not exceed 128 characters.";
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return "Password must include at least one letter and one digit.";
  }
  const normalizedEmail = email.trim().toLowerCase();
  if (normalizedEmail && password.toLowerCase() === normalizedEmail) {
    return "Password must not match your email address.";
  }
  return null;
}

export function RegisterPage() {
  const { register, registerProvider } = useAuth();
  const [searchParams] = useSearchParams();
  const [accountType, setAccountType] = useState<AccountType>(() =>
    parseRegistrationAccountType(searchParams)
  );
  const studentRadioRef = useRef<HTMLButtonElement>(null);
  const providerRadioRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setAccountType(parseRegistrationAccountType(searchParams));
  }, [searchParams]);

  const handleAccountTypeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    let next: AccountType | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      const idx = ACCOUNT_TYPES.indexOf(accountType);
      next = ACCOUNT_TYPES[(idx + 1) % ACCOUNT_TYPES.length];
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      const idx = ACCOUNT_TYPES.indexOf(accountType);
      next = ACCOUNT_TYPES[(idx - 1 + ACCOUNT_TYPES.length) % ACCOUNT_TYPES.length];
    } else if (event.key === "Home") {
      next = ACCOUNT_TYPES[0];
    } else if (event.key === "End") {
      next = ACCOUNT_TYPES[ACCOUNT_TYPES.length - 1];
    }

    if (next) {
      event.preventDefault();
      setAccountType(next);
      setError(null);
      if (next === "student") {
        studentRadioRef.current?.focus();
      } else {
        providerRadioRef.current?.focus();
      }
    }
  };
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<{
    email: string;
    accountType: AccountType;
  } | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setError(null);

    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();
    if (!trimmedName) {
      setError("Please enter your full name.");
      return;
    }
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setError("Please enter a valid email address.");
      return;
    }
    const passwordError = validateClientPassword(password, trimmedEmail);
    if (passwordError) {
      setError(passwordError);
      return;
    }

    setSubmitting(true);
    try {
      // Never pass a role field from the client — the chosen endpoint enforces role server-side.
      const created =
        accountType === "provider"
          ? await registerProvider({
              full_name: trimmedName,
              email: trimmedEmail,
              password,
            })
          : await register({
              full_name: trimmedName,
              email: trimmedEmail,
              password,
            });
      setCreatedResult({ email: created.email, accountType });
      setPassword("");
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Unable to create account right now. Please try again.");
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
            {accountType === "provider"
              ? "Property Provider Registration"
              : "Student Registration"}
          </p>
          <h1 className="mt-4 font-serif text-[44px] leading-[1.06] font-normal tracking-[-0.025em] text-ink sm:text-[54px]">
            Create your
            <br />
            PGConnect account.
          </h1>
          <p className="mt-5 max-w-[460px] text-[15px] leading-[1.65] text-ink-secondary">
            {accountType === "provider"
              ? "Register as a Property Provider to publish your PG listings and receive inquiries directly from interested students. No manual approval step is required."
              : "Register as a Student to shortlist residences, share your contact details with consent, and track your PG inquiries in one place."}
          </p>
        </div>

        <div className="lg:col-span-6">
          <div className="rounded-[12px] border border-line bg-card p-6 sm:p-8">
            {createdResult ? (
              <div>
                <div className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-full bg-raised text-success-text">
                  <CheckCircle2 size={20} strokeWidth={1.75} aria-hidden="true" />
                </div>
                <h2 className="font-serif text-[26px] leading-[1.2] tracking-[-0.02em] text-ink">
                  {createdResult.accountType === "provider"
                    ? "Property Provider account created"
                    : "Student account created"}
                </h2>
                <p className="mt-2 text-[14px] leading-[1.6] text-ink-secondary">
                  Your account for{" "}
                  <span className="font-mono text-[13px] text-ink">
                    {createdResult.email}
                  </span>{" "}
                  is ready. Sign in to continue.
                </p>
                <Link
                  to="/login"
                  className="mt-6 inline-flex h-11 w-full items-center justify-center gap-2 rounded-[8px] bg-accent px-5 text-[14px] font-medium text-card transition-colors hover:bg-accent-hover"
                >
                  <span>Go to sign in</span>
                  <ArrowRight size={15} strokeWidth={1.75} aria-hidden="true" />
                </Link>
              </div>
            ) : (
              <form onSubmit={handleSubmit} noValidate>
                <h2 className="font-serif text-[26px] leading-[1.2] tracking-[-0.02em] text-ink">
                  Register
                </h2>
                <p className="mt-1 text-[14px] text-ink-secondary">
                  Choose the account type you need.
                </p>

                {/* Account type segmented control */}
                <div
                  role="radiogroup"
                  aria-label="Account type"
                  onKeyDown={handleAccountTypeKeyDown}
                  className="mt-5 grid grid-cols-2 gap-1.5 rounded-[10px] border border-line bg-raised p-1"
                >
                  <button
                    ref={studentRadioRef}
                    type="button"
                    role="radio"
                    aria-checked={accountType === "student"}
                    tabIndex={accountType === "student" ? 0 : -1}
                    onClick={() => {
                      setAccountType("student");
                      setError(null);
                    }}
                    className={`inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-[7px] px-3 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 sm:min-h-[40px] ${
                      accountType === "student"
                        ? "bg-card text-ink shadow-[0_1px_2px_rgba(23,32,51,0.08)] ring-1 ring-line-strong"
                        : "text-ink-secondary hover:text-ink"
                    }`}
                  >
                    <GraduationCap size={15} strokeWidth={1.75} aria-hidden="true" />
                    <span>Student</span>
                  </button>
                  <button
                    ref={providerRadioRef}
                    type="button"
                    role="radio"
                    aria-checked={accountType === "provider"}
                    tabIndex={accountType === "provider" ? 0 : -1}
                    onClick={() => {
                      setAccountType("provider");
                      setError(null);
                    }}
                    className={`inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-[7px] px-3 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 sm:min-h-[40px] ${
                      accountType === "provider"
                        ? "bg-card text-ink shadow-[0_1px_2px_rgba(23,32,51,0.08)] ring-1 ring-line-strong"
                        : "text-ink-secondary hover:text-ink"
                    }`}
                  >
                    <Building2 size={15} strokeWidth={1.75} aria-hidden="true" />
                    <span>Property Provider</span>
                  </button>
                </div>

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
                      htmlFor="register-name"
                      className="block font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted"
                    >
                      Full name
                    </label>
                    <input
                      id="register-name"
                      type="text"
                      name="full_name"
                      autoComplete="name"
                      maxLength={120}
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder={
                        accountType === "provider" ? "Rohan Verma" : "Aarav Sharma"
                      }
                      className="mt-1.5 h-11 w-full rounded-[8px] border border-line bg-raised px-3.5 text-[15px] text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="register-email"
                      className="block font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted"
                    >
                      Email
                    </label>
                    <input
                      id="register-email"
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
                      htmlFor="register-password"
                      className="block font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted"
                    >
                      Password
                    </label>
                    <div className="relative mt-1.5">
                      <input
                        id="register-password"
                        type={showPassword ? "text" : "password"}
                        name="password"
                        autoComplete="new-password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="At least 8 characters with a letter and digit"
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
                    <p className="mt-1.5 text-[12px] text-ink-muted">
                      8–128 characters, including at least one letter and one digit.
                    </p>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="mt-6 inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-[8px] bg-accent px-5 text-[14px] font-medium text-card transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <span>
                    {submitting
                      ? "Creating account..."
                      : accountType === "provider"
                        ? "Create provider account"
                        : "Create student account"}
                  </span>
                  {!submitting && (
                    <ArrowRight size={15} strokeWidth={1.75} aria-hidden="true" />
                  )}
                </button>

                <p className="mt-5 border-t border-line pt-4 text-center text-[13px] text-ink-secondary">
                  Already have an account?{" "}
                  <Link
                    to="/login"
                    className="font-medium text-accent hover:text-accent-hover hover:underline"
                  >
                    Sign in
                  </Link>
                </p>
              </form>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
